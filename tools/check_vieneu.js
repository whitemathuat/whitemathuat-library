// Kiểm tra giọng VieNeu "đọc sẵn" (DECISIONS 40) mà KHÔNG cần Python hay mô hình giọng:
// - kế hoạch đọc (tools/vieneu/plan.js) chia đoạn ĐÚNG như trang đọc (js/epub-book.js + chapterView),
//   nên đoạn i trong MP3 = đoạn data-i trên trang; bỏ đoạn không có chữ, bỏ chữ Hán, chương trống không làm MP3;
// - giây bắt đầu từng đoạn, manifest.json (bỏ chương có chữ đã đổi), tìm đoạn theo giây;
// - máy chủ /api/giong với kho R2 giả: đúng chỗ file, chặn tên lạ, tua bằng Range (206 / 416).
// Chạy trong npm run check (tools/check.js).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { makeEpub } from "./make_test_epub.js";
import { makePlan, readDone } from "./vieneu/plan.js";
import { openEpub } from "../js/epub-book.js";
import { chapterView } from "../js/dang-doc-helpers.js";
import * as v from "../js/vieneu-helpers.js";
import { handleGiong } from "../functions/api/giong.js";
import { ROOT_DIR } from "./utils.js";

const DEV = "https://dev.whitemathuat-library.pages.dev/api/giong";
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const BOOK = makeEpub({
  title: "Sách thử",
  author: "Ai đó",
  chapters: [
    { title: "Bìa", body: '<img src="x.jpg"/>' }, // chương chỉ có hình
    { title: "Chương 1", body: "<h1>Chương 1</h1><p>Mở đầu (着迷) nhé.</p><p>* * *</p><p>Đoạn <b>hai</b>.</p><h2>Phần nhỏ</h2><p>Đoạn cuối.</p>" },
    { title: "Chương 2", body: "<p>Không có dòng tên lặp lại.</p><div>Một <br/>dòng</div>" },
  ],
});

async function checkPlan(errors) {
  const plan = await makePlan(new Uint8Array(BOOK), { slug: "sach-thu", branch: "dev" });
  const epub = await openEpub(new Uint8Array(BOOK));
  if (plan.chapters.length !== epub.chapters.length) errors.push("VieNeu: số chương trong kế hoạch khác trang đọc");
  for (const ch of plan.chapters) {
    // Đoạn trên trang đọc, tính y như js/dang-doc-reader.js
    const shown = chapterView(epub.chapters[ch.n].title, await epub.readChapter(ch.n));
    if (ch.count !== shown.length) errors.push(`VieNeu: chương ${ch.n + 1} có ${ch.count} đoạn, trang đọc có ${shown.length}`);
    for (const it of ch.items) {
      if (it.i >= 0 && !shown[it.i]) errors.push(`VieNeu: chương ${ch.n + 1} đọc đoạn ${it.i} không có trên trang`);
    }
    if (ch.hash !== (await v.chapterHash(epub.chapters[ch.n].title, shown))) errors.push("VieNeu: dấu vân tay chương khác cách trang đọc tính");
  }
  const [cover, c1, c2] = plan.chapters;
  if (cover.items.length) errors.push("VieNeu: chương chỉ có hình không được làm MP3");
  // Chương 1: dòng "Chương 1" lặp lại bị bỏ (như trang đọc) -> đoạn 0 = "Mở đầu", 1 = "* * *" (im), 2 = "Đoạn hai", 3 = "Phần nhỏ", 4 = "Đoạn cuối"
  const want = [
    { i: -1, text: "Chương 1", pause: v.PAUSE_HEADING },
    { i: 0, text: "Mở đầu nhé.", pause: v.PAUSE_PARA },
    { i: 2, text: "Đoạn hai.", pause: v.PAUSE_PARA },
    { i: 3, text: "Phần nhỏ", pause: v.PAUSE_HEADING },
    { i: 4, text: "Đoạn cuối.", pause: v.PAUSE_PARA },
  ];
  if (!same(c1.items, want)) errors.push(`VieNeu: câu đọc của chương 1 sai: ${JSON.stringify(c1.items)}`);
  if (c1.file !== "ch002.mp3" || c2.file !== "ch003.mp3") errors.push("VieNeu: tên file chương sai (chương n -> chNNN.mp3, đếm từ 1)");
  if (c2.count !== 2) errors.push("VieNeu: chương 2 phải có 2 đoạn");
  return plan;
}

function checkMaths(errors, plan) {
  if (v.voiceId("Ngọc Huyền") !== "ngoc-huyen" || v.voiceId("Đức Trí") !== "duc-tri") errors.push("VieNeu: tên giọng không dấu sai");
  if (v.audioKey("dev", "me-muoi", "ngoc-huyen", "ch001.mp3") !== "dev/giong/me-muoi/ngoc-huyen/ch001.mp3") errors.push("VieNeu: chỗ để MP3 trong R2 sai");
  if (!v.isAudioFile("ch012.mp3") || !v.isAudioFile("manifest.json") || v.isAudioFile("../x.mp3") || v.isAudioFile("ch1.mp3")) errors.push("VieNeu: lọc tên file sai");
  if (v.speakText("Mê Muội (着迷), hay") !== "Mê Muội, hay") errors.push(`VieNeu: bỏ chữ Hán sai: ${v.speakText("Mê Muội (着迷), hay")}`);

  // 5 đoạn; đoạn 1 không đọc -> lấy giây của đoạn 2; đoạn cuối không đọc -> = độ dài
  const starts = v.paraStarts(5, [{ i: -1, start: 0 }, { i: 0, start: 1.234 }, { i: 2, start: 4 }, { i: 3, start: 6.5 }], 9);
  if (!same(starts, [1.23, 4, 4, 6.5, 9])) errors.push(`VieNeu: giây bắt đầu từng đoạn sai: ${starts}`);
  const at = [0, 1.3, 4, 6.4, 6.5, 100].map((t) => v.paraAtSecond(starts, t));
  if (!same(at, [0, 0, 2, 2, 3, 4])) errors.push(`VieNeu: tìm đoạn theo giây sai: ${at}`);

  // Manifest: chương 2 làm xong (đúng hash), chương 3 có hash cũ -> bỏ, chương 1 không có
  const [, c1, c2] = plan.chapters;
  const done = [
    { n: c1.n, file: c1.file, hash: c1.hash, duration: 12.345, bytes: 1000, spoken: [{ i: -1, start: 0 }, { i: 0, start: 1 }, { i: 2, start: 3 }, { i: 3, start: 6 }, { i: 4, start: 8 }] },
    { n: c2.n, file: c2.file, hash: "cu", duration: 5, bytes: 500, spoken: [] },
  ];
  const m = v.buildManifest(plan, done, { voice: { id: "ngoc-huyen", name: "Ngọc Huyền" }, model: "m", sampleRate: 24000, bitrate: 48, updated: "x" });
  if (m.chapterCount !== 3 || m.chapters.length !== 1) errors.push("VieNeu: manifest phải có đúng 1 chương (bỏ chương có chữ đã đổi)");
  else if (!same(m.chapters[0], { n: 1, file: "ch002.mp3", hash: c1.hash, duration: 12.35, bytes: 1000, starts: [1, 3, 3, 6, 8] })) errors.push(`VieNeu: chương trong manifest sai: ${JSON.stringify(m.chapters[0])}`);
  if (!v.cleanManifest(m)) errors.push("VieNeu: manifest đúng mà cleanManifest chê");
  if (v.cleanManifest({ ...m, chapters: [{ ...m.chapters[0], starts: [3, 1] }] })) errors.push("VieNeu: cleanManifest phải chê giây đi lùi");

  // readDone: chỉ lấy chNNN.json có file MP3 đi kèm
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vieneu-"));
  try {
    fs.writeFileSync(path.join(dir, "ch002.json"), JSON.stringify(done[0]));
    fs.writeFileSync(path.join(dir, "ch003.json"), JSON.stringify(done[1]));
    fs.writeFileSync(path.join(dir, "ch002.mp3"), "x");
    if (!same(readDone(dir).map((d) => d.file), ["ch002.mp3"])) errors.push("VieNeu: readDone phải bỏ chương chưa có MP3");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  const r = (h) => JSON.stringify(v.parseRange(h, 1000));
  const ranges = [r(null), r("bytes=0-"), r("bytes=100-199"), r("bytes=-100"), r("bytes=900-5000"), r("bytes=1000-"), r("bytes=5-1"), r("items=0-1")];
  const wantRanges = ["null", '{"offset":0,"length":1000}', '{"offset":100,"length":100}', '{"offset":900,"length":100}', '{"offset":900,"length":100}', '"bad"', '"bad"', '"bad"'];
  if (!same(ranges, wantRanges)) errors.push(`VieNeu: đọc Range sai: ${ranges}`);
}

// Kho R2 giả có hỗ trợ đọc một khúc (range)
function rangeR2(files) {
  const store = new Map(Object.entries(files));
  return {
    head: async (key) => (store.has(key) ? { size: store.get(key).length } : null),
    get: async (key, opts) => {
      if (!store.has(key)) return null;
      const data = store.get(key);
      const body = opts?.range ? data.subarray(opts.range.offset, opts.range.offset + opts.range.length) : data;
      return { body, size: data.length };
    },
  };
}

async function checkServer(errors) {
  const mp3 = new Uint8Array(1000).map((_, i) => i % 256);
  const env = { SACH_EPUB: rangeR2({ "dev/giong/me-muoi/ngoc-huyen/ch001.mp3": mp3, "dev/giong/me-muoi/ngoc-huyen/manifest.json": new TextEncoder().encode('{"version":1}') }) };
  const call = (query, { headers = {}, base = DEV, method = "GET", e = env } = {}) => handleGiong(new Request(`${base}?${query}`, { method, headers }), e);
  const q = "sach=me-muoi&giong=ngoc-huyen&tep=";

  let res = await call(q + "ch001.mp3");
  if (res.status !== 200 || res.headers.get("Content-Type") !== "audio/mpeg" || res.headers.get("Accept-Ranges") !== "bytes" || (await res.arrayBuffer()).byteLength !== 1000) errors.push("/api/giong: phải trả nguyên MP3 (200, audio/mpeg, Accept-Ranges)");
  res = await call(q + "ch001.mp3", { headers: { Range: "bytes=100-199" } });
  const part = new Uint8Array(await res.arrayBuffer());
  if (res.status !== 206 || res.headers.get("Content-Range") !== "bytes 100-199/1000" || part.length !== 100 || part[0] !== 100) errors.push("/api/giong: tua (Range) phải trả 206 đúng khúc");
  res = await call(q + "ch001.mp3", { headers: { Range: "bytes=2000-" } });
  if (res.status !== 416 || res.headers.get("Content-Range") !== "bytes */1000") errors.push("/api/giong: Range ngoài file phải trả 416");
  res = await call(q + "ch001.mp3", { method: "HEAD" });
  if (res.status !== 200 || res.headers.get("Content-Length") !== "1000") errors.push("/api/giong: HEAD phải báo cỡ file");
  res = await call(q + "manifest.json");
  if (res.status !== 200 || !res.headers.get("Content-Type").startsWith("application/json") || res.headers.get("Cache-Control") !== "no-cache") errors.push("/api/giong: manifest phải là JSON, không giữ cũ");
  res = await call(q + "ch002.mp3");
  if (res.status !== 404) errors.push("/api/giong: chương chưa làm phải trả 404");
  for (const bad of ["sach=me-muoi&giong=ngoc-huyen&tep=../x.mp3", "sach=me-muoi&giong=../../x&tep=ch001.mp3", "sach=../x&giong=ngoc-huyen&tep=ch001.mp3"]) {
    res = await call(bad);
    if (res.status !== 400) errors.push(`/api/giong: phải chặn ${bad} (được ${res.status})`);
  }
  res = await call(q + "ch001.mp3", { base: "https://whitemathuat-library.pages.dev/api/giong" });
  if (res.status !== 404) errors.push("/api/giong: trang chính phải tìm trong ngăn main/ (ở đây không có -> 404)");
  res = await call(q + "ch001.mp3", { base: "https://la.example.com/api/giong" });
  if (res.status !== 403) errors.push("/api/giong: địa chỉ lạ phải bị chặn");
  res = await call(q + "ch001.mp3", { method: "POST" });
  if (res.status !== 405) errors.push("/api/giong: POST phải bị chặn");
  res = await call(q + "ch001.mp3", { e: {} });
  if (res.status !== 503) errors.push("/api/giong: chưa gắn R2 phải báo 503");
}

// Các file chạy trên máy tính có mặt, nút bấm một lần trỏ đúng chỗ
function checkFiles(errors) {
  const dir = path.join(ROOT_DIR, "tools", "vieneu");
  for (const f of ["make_audio.py", "plan.js", "doc-ca-cuon.cmd", "README.md"]) {
    if (!fs.existsSync(path.join(dir, f))) errors.push(`VieNeu: thiếu tools/vieneu/${f}`);
  }
  const cmd = fs.existsSync(path.join(dir, "doc-ca-cuon.cmd")) ? fs.readFileSync(path.join(dir, "doc-ca-cuon.cmd"), "utf-8") : "";
  if (!cmd.includes("make_audio.py")) errors.push("VieNeu: doc-ca-cuon.cmd phải gọi make_audio.py");
}

export async function checkVieneu() {
  const errors = [];
  const plan = await checkPlan(errors);
  checkMaths(errors, plan);
  await checkServer(errors);
  checkFiles(errors);
  return errors;
}
