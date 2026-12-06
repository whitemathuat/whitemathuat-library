// Giọng VieNeu "đọc sẵn" trên trang đọc (DECISIONS 41): biết cuốn này có giọng nào, chương nào đã có MP3.
// Không đụng tới trang web (DOM), nên tools/check_vieneu.js chạy thử được bằng fetch giả.
//
// Lúc mở sách: hỏi /api/giong?sach=<slug> (các giọng đã có), rồi manifest.json của từng giọng.
// Mỗi chương: có trong manifest VÀ dấu vân tay chữ (chapterHash) tính lại trên trang trùng với manifest
// -> trả địa chỉ MP3 + giây bắt đầu từng đoạn; không thì null (= "chưa có", trình phát đọc bằng giọng khác).
// Sách đang được làm MP3 dần trên máy tính: chương chưa có thì hỏi lại manifest, nhiều nhất 5 phút một lần.
import { chapterHash, cleanManifest, MANIFEST_FILE } from "./vieneu-helpers.js";
import { VIENEU_PREFIX, vieneuLabel } from "./voice-helpers.js";

const RELOAD_MS = 5 * 60_000;

export function createVieneuSource(slug, { fetchFn = (...a) => fetch(...a), hash = chapterHash, now = () => Date.now() } = {}) {
  const base = `../api/giong?sach=${encodeURIComponent(slug)}`;
  const fileUrl = (id, file) => `${base}&giong=${id}&tep=${file}`;
  const books = new Map(); // "vieneu:<giọng>" -> { id, manifest, at }
  const hashes = new Map(); // "<giọng>|<chương>" -> Promise<dấu vân tay tính trên trang>

  async function readManifest(id) {
    try {
      const res = await fetchFn(fileUrl(id, MANIFEST_FILE), { cache: "no-store" });
      if (!res.ok) return null;
      return cleanManifest(await res.json());
    } catch {
      return null;
    }
  }

  return {
    // Các giọng VieNeu của cuốn này: [{ id: "vieneu:ngoc-huyen", label, name, bytes }] (bytes = cỡ các MP3). Lỗi / chưa có / mở từ máy -> [].
    async load() {
      let ids = [];
      try {
        const res = await fetchFn(base, { cache: "no-store" });
        const reply = await res.json();
        if (res.ok && reply.ok && Array.isArray(reply.voices)) ids = reply.voices.filter((v) => typeof v === "string");
      } catch {
        return [];
      }
      const found = await Promise.all(ids.map(async (id) => ({ id, manifest: await readManifest(id) })));
      const list = [];
      for (const { id, manifest } of found) {
        if (!manifest || !manifest.chapters.length) continue;
        books.set(VIENEU_PREFIX + id, { id, manifest, at: now() });
        const bytes = manifest.chapters.reduce((sum, c) => sum + (Number(c.bytes) || 0), 0);
        list.push({ id: VIENEU_PREFIX + id, label: vieneuLabel(manifest.voice.name || id), name: manifest.voice.name || id, bytes });
      }
      return list;
    },

    // Giọng đọc vừa bị xóa trên máy chủ: quên hết, mọi chương coi như "chưa có".
    forget() {
      books.clear();
      hashes.clear();
    },

    // Chương n (đếm từ 0) của giọng `voice` đã sẵn sàng chưa. title + paragraphs = đúng như trang hiện.
    // Sẵn sàng -> { url, starts, duration }; chưa có / chữ đã đổi -> null.
    async chapter(voice, n, title, paragraphs) {
      const book = books.get(voice);
      if (!book) return null;
      let entry = book.manifest.chapters.find((c) => c.n === n);
      if (!entry && now() - book.at >= RELOAD_MS) {
        book.at = now(); // hỏi lại manifest (có thể vừa làm xong thêm chương)
        const fresh = await readManifest(book.id);
        if (fresh) book.manifest = fresh;
        entry = book.manifest.chapters.find((c) => c.n === n);
      }
      if (!entry) return null;
      const key = `${voice}|${n}`;
      if (!hashes.has(key)) hashes.set(key, Promise.resolve(hash(title, paragraphs)).catch(() => ""));
      if ((await hashes.get(key)) !== entry.hash) return null;
      // &v=<hash>: MP3 được giữ 1 tuần trong máy; chữ đổi -> MP3 làm lại -> địa chỉ mới, không nghe nhầm file cũ
      return { url: `${fileUrl(book.id, entry.file)}&v=${entry.hash}`, starts: entry.starts, duration: entry.duration };
    },
  };
}
