// Giọng VieNeu "đọc sẵn" (DECISIONS 39, 40): phần tính toán không đụng tới trang web (DOM).
// Dùng chung cho: máy tính làm MP3 (tools/vieneu/plan.js, gọi từ make_audio.py), máy chủ phát MP3
// (functions/api/giong.js), trang đọc (bước 3) và tools/check_vieneu.js.
//
// Mỗi chương = một file MP3 + danh sách "đoạn i bắt đầu ở giây thứ mấy" trong manifest.json.
// Đoạn i ở đây đúng là đoạn data-i trên trang đọc (cùng code chia đoạn: js/epub-book.js + chapterView).

export const MANIFEST_VERSION = 1;
export const MANIFEST_FILE = "manifest.json";
export const PAUSE_PARA = 0.4; // giây im lặng giữa hai đoạn
export const PAUSE_HEADING = 0.7; // sau tên chương / dòng tiêu đề nghỉ lâu hơn chút

// "Ngọc Huyền" -> "ngoc-huyen" (tên giọng dùng trong tên file, không dấu)
export function voiceId(name) {
  return String(name ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

// Chỗ để MP3 trong kho R2, cạnh file EPUB "<nhánh>/<slug>.epub":
//   "<nhánh>/giong/<slug>/<giọng>/ch001.mp3" (chương 1) ... + ".../manifest.json"
export const audioPrefix = (branch, slug, voice) => `${branch}/giong/${slug}/${voice}/`;
// Mọi giọng của một cuốn (xóa giọng đọc / xóa sách khỏi kệ, DECISIONS 42)
export const bookAudioPrefix = (branch, slug) => `${branch}/giong/${slug}/`;
export const chapterFile = (n) => `ch${String(n + 1).padStart(3, "0")}.mp3`; // n đếm từ 0
export const audioKey = (branch, slug, voice, file) => audioPrefix(branch, slug, voice) + file;

// Tên file được phép xin qua /api/giong (chặn mọi đường dẫn lạ)
export const isAudioFile = (file) => file === MANIFEST_FILE || /^ch\d{3,4}\.mp3$/.test(String(file));

// Đoạn có chữ để đọc không ("* * *" hay "—" thì không: để im)
const hasWords = (text) => /[\p{L}\p{N}]/u.test(text);
const clean = (text) => String(text ?? "").replace(/[\u0000-\u001f￾￿]/g, " ").replace(/\s+/g, " ").trim();

// Chữ đưa cho máy đọc: bỏ chữ Hán/Nhật/Hàn (giọng tiếng Việt không đọc được) và cặp ngoặc rỗng còn lại.
// "Mê Muội (着迷)" -> "Mê Muội". Chữ tiếng Anh giữ nguyên (máy đọc theo kiểu Việt, nghe hơi lạ nhưng không hỏng).
export function speakText(text) {
  return clean(String(text ?? "").replace(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+/gu, " "))
    .replace(/[(（\[【]\s*[)）\]】]/g, "")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

// Những câu máy sẽ đọc cho một chương: tên chương trước (i = -1), rồi từng đoạn có chữ (i = số đoạn).
// paragraphs = đúng danh sách đoạn trang đọc hiện ({ text, heading }).
// Chương không có đoạn nào để đọc (trang bìa, trang chỉ có hình) -> [] = không làm MP3.
export function speakItems(title, paragraphs) {
  const items = [];
  paragraphs.forEach((p, i) => {
    const text = speakText(p.text);
    if (hasWords(text)) items.push({ i, text, pause: p.heading ? PAUSE_HEADING : PAUSE_PARA });
  });
  const t = speakText(title);
  if (items.length && hasWords(t)) items.unshift({ i: -1, text: t, pause: PAUSE_HEADING });
  return items;
}

// Dấu vân tay chữ của một chương (16 ký tự): sách đổi chữ / cách chia đoạn đổi -> dấu khác -> biết MP3 đã cũ.
// Trang đọc (bước 3) tính lại được y hệt bằng crypto.subtle của trình duyệt.
export async function chapterHash(title, paragraphs) {
  const text = JSON.stringify([clean(title), paragraphs.map((p) => [p.heading ? 1 : 0, p.text])]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join("");
}

const round2 = (x) => Math.round(x * 100) / 100;

// Giây bắt đầu của MỌI đoạn trên trang (độ dài = số đoạn). spoken = [{ i, start }] máy đã đọc.
// Đoạn không đọc (không có chữ) lấy giây của đoạn đọc kế tiếp (hết chương thì = độ dài chương),
// nên bấm vào nó vẫn nhảy tới chỗ hợp lý.
export function paraStarts(count, spoken, duration) {
  const at = new Map(spoken.filter((s) => s.i >= 0).map((s) => [s.i, s.start]));
  const starts = new Array(count);
  let next = duration;
  for (let i = count - 1; i >= 0; i--) {
    if (at.has(i)) next = at.get(i);
    starts[i] = round2(next);
  }
  return starts;
}

// Đang ở giây t -> đang đọc đoạn nào (đoạn cuối cùng có giây bắt đầu ≤ t). Chưa tới đoạn 0 -> 0.
export function paraAtSecond(starts, t) {
  let lo = 0;
  let hi = starts.length - 1;
  let found = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (starts[mid] <= t) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

// Ghép manifest.json từ kế hoạch (plan.json) + kết quả từng chương máy đã làm xong (chNNN.json).
// plan = { slug, title, branch, chapters: [{ n, title, file, hash, count }] }
// done = [{ n, file, hash, duration, bytes, spoken: [{ i, start }] }]; chương có hash cũ thì bỏ qua.
export function buildManifest(plan, done, { voice, model, sampleRate, bitrate, updated }) {
  const byN = new Map(done.map((d) => [d.n, d]));
  const chapters = [];
  for (const ch of plan.chapters) {
    const d = byN.get(ch.n);
    if (!d || d.hash !== ch.hash || d.file !== ch.file) continue;
    chapters.push({ n: ch.n, file: ch.file, hash: ch.hash, duration: round2(d.duration), bytes: d.bytes, starts: paraStarts(ch.count, d.spoken, d.duration) });
  }
  return {
    version: MANIFEST_VERSION,
    slug: plan.slug,
    title: plan.title,
    voice,
    model,
    sampleRate,
    bitrate,
    chapterCount: plan.chapters.length,
    updated,
    chapters,
  };
}

// Kiểm tra một manifest đọc từ kho (bước 3 dùng); sai dạng -> null.
export function cleanManifest(raw) {
  if (!raw || raw.version !== MANIFEST_VERSION || !Array.isArray(raw.chapters)) return null;
  if (!raw.voice || typeof raw.voice.id !== "string") return null;
  const ok = raw.chapters.every(
    (c) => Number.isInteger(c.n) && c.n >= 0 && isAudioFile(c.file) && typeof c.hash === "string" && c.duration > 0 &&
      Array.isArray(c.starts) && c.starts.every((s, k) => typeof s === "number" && s >= 0 && s <= c.duration && (k === 0 || s >= c.starts[k - 1])),
  );
  return ok ? raw : null;
}

// Dòng "Range: bytes=a-b" trình duyệt gửi khi tua -> { offset, length } trong file `size` byte.
// Không có Range -> null (gửi cả file). Range sai / ngoài file -> "bad" (trả lỗi 416).
export function parseRange(header, size) {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header).trim());
  if (!m || (m[1] === "" && m[2] === "")) return "bad";
  let start;
  let end;
  if (m[1] === "") {
    const tail = Number(m[2]); // "bytes=-500" = 500 byte cuối
    if (tail === 0) return "bad";
    start = Math.max(0, size - tail);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (start >= size || end < start) return "bad";
  return { offset: start, length: end - start + 1 };
}
