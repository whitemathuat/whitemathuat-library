// Ghi chú từ EPUB -> thư viện (DECISIONS 29 bước 3), phần tính toán không đụng tới trang web (DOM).
// Dùng chung cho trang đọc (js/library-sync.js), trang Thêm sách (js/add-book.js),
// máy chủ (functions/api/save-book.js) và lệnh kiểm tra (tools/check.js, tools/check_epub_library.js).
//
// notes.json của truyện có ghi chú từ EPUB có cùng dạng với truyện Kindle (trang truyện đọc như nhau):
//   { title, author, source: "epub", sections: [{ title: "Chương 5 · Chiếc ô", entries: [...] }] }
// Mỗi mục: { type: "pair", highlight, note, color, para, epub } hoặc { type: "highlight", text, color, para, epub }
//   para = số đoạn đếm từ 1 (trang truyện ghi "đoạn N" thay cho "Loc N" của Kindle),
//   epub = vị trí gốc trên trang đọc { id, chapter, para, start, endPara, end, at } (đếm từ 0),
//   để biết câu nào đã chép (nút "Cập nhật thư viện (n mới)") và để hiện lại câu cũ khi tải EPUB lên lần nữa.
import { cleanHighlight, sortHighlights, groupByChapter, groupLabel } from "./highlight-helpers.js";

export const MAX_NOTES_BYTES = 5 * 1024 * 1024; // giống giới hạn file Kindle
const MAX_LINE = 200; // tên truyện, tác giả, tên chương

// Một highlight của trang đọc -> một mục của notes.json
function toEntry(h) {
  const epub = { id: h.id, chapter: h.chapter, para: h.para, start: h.start, endPara: h.endPara, end: h.end, at: h.at };
  return h.note
    ? { type: "pair", highlight: h.text, note: h.note, color: "yellow", para: h.para + 1, epub }
    : { type: "highlight", text: h.text, color: "yellow", para: h.para + 1, epub };
}

// Danh sách highlight + tên các chương -> notes.json (chỉ các chương có highlight, theo thứ tự trong sách).
// chapterTitle(i) = tên chương i trong EPUB (không có thì chỉ ghi "Chương i+1").
export function buildEpubNotes({ title, author, items, chapterTitle = () => "" }) {
  return {
    title: String(title ?? "").trim(),
    author: String(author ?? "").trim(),
    source: "epub",
    sections: groupByChapter(items).map((g) => ({
      title: groupLabel(g.chapter, chapterTitle(g.chapter)),
      entries: g.items.map(toEntry),
    })),
  };
}

// Một mục notes.json -> highlight của trang đọc (để so, và để hiện lại). Sai dạng -> null.
export function entryToHighlight(entry) {
  if (!entry || typeof entry !== "object" || !entry.epub) return null;
  const text = entry.type === "pair" ? entry.highlight : entry.text;
  const note = entry.type === "pair" ? entry.note : "";
  return cleanHighlight({ ...entry.epub, text, note }, Number.MAX_SAFE_INTEGER);
}

// Mọi highlight đã chép trong notes.json (EPUB) của thư viện.
export function libraryHighlights(data) {
  if (data?.source !== "epub") return [];
  return (data.sections ?? []).flatMap((s) => (s.entries ?? []).map(entryToHighlight)).filter(Boolean);
}

// Kiểm tra + làm sạch notes.json gửi lên (từ trình duyệt) hoặc đọc từ đĩa. Sai -> null.
// Chỉ giữ những gì trang truyện cần, nên trang không thể nhận chữ lạ.
export function cleanEpubNotes(raw) {
  if (!raw || typeof raw !== "object" || raw.source !== "epub" || !Array.isArray(raw.sections)) return null;
  const line = (v) => (typeof v === "string" && v.trim().length <= MAX_LINE && !/[\r\n]/.test(v) ? v.trim() : null);
  const title = line(raw.title);
  const author = line(raw.author ?? "");
  if (!title || author === null) return null;
  const sections = [];
  for (const s of raw.sections) {
    const name = line(s?.title);
    if (!name || !Array.isArray(s.entries) || !s.entries.length) return null;
    const entries = [];
    for (const e of s.entries) {
      const h = entryToHighlight(e);
      if (!h || (e.type !== "pair" && e.type !== "highlight")) return null;
      if ((e.type === "pair") !== Boolean(h.note)) return null; // "pair" = có ghi chú
      entries.push(toEntry(h));
    }
    sections.push({ title: name, entries });
  }
  return { title, author, source: "epub", sections };
}

// So danh sách trên trang đọc với bản đã chép vào thư viện: bao nhiêu thay đổi chưa chép
// (câu mới tô, câu đổi ghi chú, câu đã bỏ tô). 0 = đã khớp.
export function unsyncedCount(items, synced) {
  const sign = (h) => `${h.text}\u0001${h.note ?? ""}`;
  const old = new Map(synced.map((h) => [h.id, sign(h)]));
  let changes = 0;
  for (const h of items) {
    if (old.get(h.id) !== sign(h)) changes++;
    old.delete(h.id);
  }
  return changes + old.size; // old còn lại = câu đã bỏ tô trên trang đọc
}

// Hiện lại câu cũ: EPUB tải lên kệ lần nữa mà kho highlight trống -> lấy từ thư viện.
export const restoreItems = (data) => sortHighlights(libraryHighlights(data));
