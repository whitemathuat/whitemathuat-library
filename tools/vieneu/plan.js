// Phần "tính toán" của việc làm MP3 VieNeu (DECISIONS 40), viết bằng JavaScript để dùng ĐÚNG code
// chia chương/đoạn của trang đọc (js/epub-book.js + chapterView): số đoạn trong MP3 = số data-i trên trang.
// make_audio.py (Python, lo phần đọc thành tiếng) gọi file này 2 kiểu:
//   node tools/vieneu/plan.js plan <file.epub> <plan.json> <slug> <nhánh>
//       -> plan.json: mỗi chương { n, title, file, hash, count, items: [{ i, text, pause }] }
//   node tools/vieneu/plan.js manifest <plan.json> <thư mục giọng> <tên giọng> <mô hình>
//       -> <thư mục giọng>/manifest.json từ các chNNN.json đã làm xong
// Không cần mạng, không cần Python; tools/check_vieneu.js thử các hàm ở đây.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { openEpub } from "../../js/epub-book.js";
import { chapterView } from "../../js/dang-doc-helpers.js";
import { speakItems, chapterHash, chapterFile, buildManifest, voiceId, MANIFEST_FILE } from "../../js/vieneu-helpers.js";

export const SAMPLE_RATE = 24000; // MP3 mono 24 kHz
export const BITRATE = 48; // kbps (~22 MB mỗi giờ)

// EPUB (bytes) -> kế hoạch đọc của cả cuốn
export async function makePlan(bytes, { slug, branch }) {
  const epub = await openEpub(bytes);
  const chapters = [];
  for (let n = 0; n < epub.chapters.length; n++) {
    const title = epub.chapters[n].title;
    const paragraphs = chapterView(title, await epub.readChapter(n)); // y như trang đọc hiện
    chapters.push({ n, title, file: chapterFile(n), hash: await chapterHash(title, paragraphs), count: paragraphs.length, items: speakItems(title, paragraphs) });
  }
  return { slug, branch, title: epub.title, chapters };
}

// Đọc các chNNN.json trong thư mục giọng (kết quả Python ghi sau mỗi chương)
export function readDone(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => /^ch\d{3,4}\.json$/.test(f))
    .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf-8")))
    .filter((d) => fs.existsSync(path.join(dir, d.file)));
}

async function main([command, ...args]) {
  if (command === "plan") {
    const [epubPath, outPath, slug, branch] = args;
    const plan = await makePlan(new Uint8Array(fs.readFileSync(epubPath)), { slug, branch });
    fs.writeFileSync(outPath, JSON.stringify(plan, null, 1));
    const chars = plan.chapters.reduce((a, c) => a + c.items.reduce((b, it) => b + it.text.length, 0), 0);
    console.log(`${plan.title}: ${plan.chapters.length} chương, ${chars} ký tự`);
  } else if (command === "manifest") {
    const [planPath, dir, voiceName, model] = args;
    const plan = JSON.parse(fs.readFileSync(planPath, "utf-8"));
    const manifest = buildManifest(plan, readDone(dir), {
      voice: { id: voiceId(voiceName), name: voiceName },
      model,
      sampleRate: SAMPLE_RATE,
      bitrate: BITRATE,
      updated: new Date().toISOString(),
    });
    fs.writeFileSync(path.join(dir, MANIFEST_FILE), JSON.stringify(manifest));
    console.log(`manifest: ${manifest.chapters.length} / ${manifest.chapterCount} chương`);
  } else {
    console.error("Cách dùng: node tools/vieneu/plan.js plan|manifest ...");
    process.exit(2);
  }
}

// Chỉ chạy khi gọi thẳng (không chạy khi check_vieneu.js nạp file này)
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
