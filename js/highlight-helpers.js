// Highlight + ghi chú trên trang đọc EPUB (DECISIONS 29 bước 2), phần tính toán không đụng tới trang web (DOM):
// dùng chung cho trình duyệt (js/highlight-store.js, js/highlight-ui.js), máy chủ (functions/api/highlights.js)
// và tools/check_highlight.js.
//
// Một highlight = { id, chapter, para, start, endPara, end, text, note, at, noteAt? }
//   chapter, para, endPara: số chương / đoạn đếm từ 0 (như trang đọc); một highlight chỉ nằm trong MỘT chương,
//   có thể qua vài đoạn liền nhau (para -> endPara).
//   start = vị trí chữ bắt đầu trong đoạn `para`, end = vị trí chữ kết thúc (không tính) trong đoạn `endPara`.
//   text = câu đã tô (chép lại để hiện ở danh sách), note = ghi chú ("" = chưa có),
//   at = lúc tô, noteAt = lúc sửa ghi chú (mili giây, giờ máy chủ).
// Một sách có một danh sách highlight, lưu cả danh sách trong một dòng KV "hl:<slug>".
import { SLUG_RE, MAX_CHAPTER, MAX_PARA } from "./position-helpers.js";

export { SLUG_RE };
export const MAX_ITEMS = 3000; // một cuốn tô nhiều nhất chừng này câu
export const MAX_TEXT = 3000; // câu tô dài nhất (ký tự)
export const MAX_NOTE = 2000; // ghi chú dài nhất (ký tự)
export const MAX_SPAN = 30; // một highlight qua nhiều nhất chừng này đoạn
const MAX_OFFSET = 200_000;
const ID_RE = /^[a-z0-9]{4,32}$/;
const FUTURE_SLACK_MS = 10 * 60_000;

const isIndex = (n, max) => Number.isInteger(n) && n >= 0 && n <= max;

// Mã riêng cho một highlight mới (chữ thường + số), tạo trên máy người dùng.
export function newId(now = Date.now(), random = Math.random) {
  return now.toString(36) + Math.floor(random() * 36 ** 6).toString(36).padStart(6, "0");
}

// Kiểm tra + làm sạch một highlight; sai -> null.
export function cleanHighlight(raw, now = Date.now()) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const { id, chapter, para, start, endPara, end, text, note = "", at, noteAt } = raw;
  if (typeof id !== "string" || !ID_RE.test(id)) return null;
  if (!isIndex(chapter, MAX_CHAPTER) || !isIndex(para, MAX_PARA) || !isIndex(endPara, MAX_PARA)) return null;
  if (!isIndex(start, MAX_OFFSET) || !isIndex(end, MAX_OFFSET)) return null;
  if (endPara < para || endPara - para > MAX_SPAN) return null;
  if (endPara === para && end <= start) return null;
  if (typeof text !== "string" || typeof note !== "string") return null;
  const cleanText = text.trim();
  if (!cleanText || cleanText.length > MAX_TEXT || note.length > MAX_NOTE) return null;
  if (!Number.isInteger(at) || at <= 0 || at > now + FUTURE_SLACK_MS) return null;
  const item = { id, chapter, para, start, endPara, end, text: cleanText, note: note.trim(), at };
  if (Number.isInteger(noteAt) && noteAt > 0 && noteAt <= now + FUTURE_SLACK_MS) item.noteAt = noteAt;
  return item;
}

// Danh sách đã lưu (từ KV hoặc localStorage) -> danh sách sạch, xếp theo thứ tự trong sách.
export function cleanList(raw, now = Number.MAX_SAFE_INTEGER) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const list = [];
  for (const r of raw) {
    const item = cleanHighlight(r, now);
    if (item && !seen.has(item.id)) {
      seen.add(item.id);
      list.push(item);
    }
  }
  return sortHighlights(list).slice(0, MAX_ITEMS);
}

// Xếp theo chương -> đoạn -> chữ.
export function sortHighlights(list) {
  return [...list].sort((a, b) => a.chapter - b.chapter || a.para - b.para || a.start - b.start);
}

// Hai khoảng chữ (trong cùng chương) có chồng lên nhau không?
function before(p1, o1, p2, o2) {
  return p1 < p2 || (p1 === p2 && o1 <= o2);
}
export function overlaps(a, b) {
  if (a.chapter !== b.chapter) return false;
  // a kết thúc trước khi b bắt đầu, hoặc ngược lại -> không chồng
  return !(before(a.endPara, a.end, b.para, b.start) || before(b.endPara, b.end, a.para, a.start));
}

// Thay đổi gửi lên máy chủ (một lần tô / sửa / bỏ), áp vào danh sách -> danh sách mới.
//   { type: "add", item }            tô câu mới (bỏ các câu cũ chồng lên nó: câu mới đã gộp chúng lại)
//   { type: "note", id, note }       sửa ghi chú ("" = xóa ghi chú, vẫn giữ tô)
//   { type: "remove", id }           bỏ tô
//   { type: "restore", items }       hiện lại câu cũ từ thư viện (chỉ khi danh sách đang trống)
// now = giờ máy chủ (ghi vào at / noteAt). Thay đổi sai -> null.
export function applyChange(list, change, now = Date.now()) {
  if (!change || typeof change !== "object") return null;
  if (change.type === "add") {
    const item = cleanHighlight({ ...change.item, at: now, noteAt: change.item?.note ? now : undefined }, now);
    if (!item) return null;
    const rest = list.filter((h) => h.id !== item.id && !overlaps(h, item));
    if (rest.length >= MAX_ITEMS) return null;
    return sortHighlights([...rest, item]);
  }
  if (change.type === "note") {
    if (typeof change.note !== "string" || change.note.length > MAX_NOTE) return null;
    const note = change.note.trim();
    return list.map((h) => {
      if (h.id !== change.id) return h;
      const next = { ...h, note };
      if (note) next.noteAt = now;
      else delete next.noteAt;
      return next;
    });
  }
  if (change.type === "remove") return list.filter((h) => h.id !== change.id);
  // { type: "restore", items }: hiện lại các câu đã chép vào thư viện khi EPUB được tải lên kệ lần nữa
  // (DECISIONS 29 bước 3). Chỉ khi kho đang trống, để không bao giờ đè lên câu mới tô.
  if (change.type === "restore") {
    if (!Array.isArray(change.items)) return null;
    return list.length ? list : cleanList(change.items, now);
  }
  return null;
}

// Các đoạn chữ của một khoảng (para..endPara), cắt đúng vị trí; paras = [{ text }] của chương.
export function rangeText(paras, range) {
  const parts = [];
  for (let p = range.para; p <= range.endPara; p++) {
    const text = paras[p]?.text ?? "";
    const from = p === range.para ? range.start : 0;
    const to = p === range.endPara ? range.end : text.length;
    parts.push(text.slice(from, to));
  }
  return parts.join("\n").trim();
}

// Bỏ khoảng trắng ở hai đầu chữ vừa bôi đen (bôi đen thường dính dấu cách); hết chữ -> null.
export function trimRange(paras, range) {
  let { para, start, endPara, end } = range;
  const textOf = (p) => paras[p]?.text ?? "";
  // Đầu: bỏ dấu cách, hết đoạn thì sang đầu đoạn sau
  while (before(para, start, endPara, end)) {
    if (start >= textOf(para).length) {
      if (para === endPara) return null;
      para++;
      start = 0;
    } else if (/\s/.test(textOf(para)[start])) start++;
    else break;
  }
  // Cuối: bỏ dấu cách, về đầu đoạn thì lùi về cuối đoạn trước
  while (before(para, start, endPara, end)) {
    if (end <= 0) {
      if (endPara === para) return null;
      endPara--;
      end = textOf(endPara).length;
    } else if (/\s/.test(textOf(endPara)[end - 1])) end--;
    else break;
  }
  if (para === endPara && end <= start) return null;
  if (endPara < para) return null;
  return { ...range, para, start, endPara, end };
}

// Khoảng mới chồng lên câu đã tô: gộp lại thành một khoảng lớn (ghi chú các câu cũ nối vào nhau).
export function mergeRange(list, range) {
  let merged = { ...range };
  const notes = [];
  for (const h of sortHighlights(list)) {
    if (!overlaps(h, merged)) continue;
    if (before(h.para, h.start, merged.para, merged.start)) Object.assign(merged, { para: h.para, start: h.start });
    if (before(merged.endPara, merged.end, h.endPara, h.end)) Object.assign(merged, { endPara: h.endPara, end: h.end });
    if (h.note) notes.push(h.note);
  }
  return { range: merged, note: notes.join("\n") };
}

// Phần tô trong đoạn `para` của chương: [{ start, end, id, noted, last }] (last = mẩu cuối của highlight, chỗ đặt chấm hồng).
export function marksInPara(list, chapter, para, length) {
  const marks = [];
  for (const h of list) {
    if (h.chapter !== chapter || para < h.para || para > h.endPara) continue;
    const start = para === h.para ? h.start : 0;
    const end = Math.min(para === h.endPara ? h.end : length, length);
    if (end > start) marks.push({ start, end, id: h.id, noted: Boolean(h.note), last: para === h.endPara });
  }
  return marks.sort((a, b) => a.start - b.start);
}

// Cắt chữ của một đoạn thành mẩu thường / mẩu tô: [{ text, mark | null }].
export function splitPara(text, marks) {
  const pieces = [];
  let at = 0;
  for (const m of marks) {
    const start = Math.max(m.start, at);
    if (m.end <= start) continue;
    if (start > at) pieces.push({ text: text.slice(at, start), mark: null });
    pieces.push({ text: text.slice(start, m.end), mark: m });
    at = m.end;
  }
  if (at < text.length) pieces.push({ text: text.slice(at), mark: null });
  return pieces;
}

// Đếm: số highlight, số ghi chú.
export function countHighlights(list) {
  return { highlights: list.length, notes: list.filter((h) => h.note).length };
}

// Nhóm theo chương cho danh sách ở cột trái: [{ chapter, items }].
export function groupByChapter(list) {
  const groups = [];
  for (const h of sortHighlights(list)) {
    if (groups.at(-1)?.chapter !== h.chapter) groups.push({ chapter: h.chapter, items: [] });
    groups.at(-1).items.push(h);
  }
  return groups;
}

// Tên nhóm trong danh sách: "Chương 4 · Mưa đầu mùa"; tên chương đã có chữ "Chương 4" thì không lặp lại.
export function groupLabel(chapter, title = "") {
  const head = `Chương ${chapter + 1}`;
  const name = String(title ?? "").trim();
  if (!name) return head;
  return name.toLowerCase().startsWith(head.toLowerCase()) ? name : `${head} · ${name}`;
}

// Dòng nhỏ "Chương 5 · đoạn 2" (đếm từ 1 cho người đọc).
export function whereLabel(h) {
  const paras = h.endPara > h.para ? `đoạn ${h.para + 1}–${h.endPara + 1}` : `đoạn ${h.para + 1}`;
  return `Chương ${h.chapter + 1} · ${paras}`;
}
