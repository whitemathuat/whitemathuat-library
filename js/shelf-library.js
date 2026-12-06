// Kệ Đang đọc <-> Thư viện (DECISIONS 29 bước 3), phần chữ và luật, không đụng tới trang web (DOM):
// thẻ "Sổ ghi chú" (nút nào, chữ gì), hộp hỏi "Xóa khỏi kệ" (3 kiểu), gói dữ liệu trang đọc gửi sang
// trang Thêm sách (cất tạm trong localStorage). Dùng ở js/library-sync.js, js/add-book.js; thử ở tools/check_epub_library.js.
import { formatBytes, removeQuestion } from "./storage-helpers.js";

// Thư viện có cuốn cùng tên thư mục không, và ghi chú của nó từ đâu (tools/books.js notesSource):
// null = chưa có trong thư viện; "none" = có, chưa có highlight; "epub" = ghi chú từ EPUB; "kindle" = từ file Kindle.
export const LIBRARY_SOURCES = [null, "none", "epub", "kindle"];

// Ngày hôm nay dạng dd/mm/yyyy (giờ của máy người dùng)
export function todayText(now = new Date()) {
  const two = (n) => String(n).padStart(2, "0");
  return `${two(now.getDate())}/${two(now.getMonth() + 1)}/${now.getFullYear()}`;
}

// "dd/mm" của một lúc (mili giây), cho dòng "Đã khớp với thư viện · 05/12"
const dayMonth = (ms) => todayText(new Date(ms)).slice(0, 5);

// Thẻ "Sổ ghi chú": dòng trạng thái thư viện + nút chính + các link nhỏ.
// library = nguồn ghi chú (xem LIBRARY_SOURCES), unsynced = số thay đổi chưa chép, syncedAt = lúc chép gần nhất (nếu biết).
// Trả về { kind: ""|"new"|"ok", state, main: { action, label } | null, done, links: ["page", "drop"] }.
export function notebookCard({ library, total, unsynced, syncedAt }) {
  if (library == null) {
    return { kind: "", state: "Chưa có trong thư viện", main: { action: "add", label: "Thêm vào thư viện" }, links: ["drop"] };
  }
  if (library === "kindle") {
    return { kind: "", state: "Truyện này trong thư viện dùng ghi chú Kindle (mỗi truyện một nguồn), nên highlight ở đây không chép sang.", main: null, links: ["page", "drop"] };
  }
  if (unsynced > 0) {
    return { kind: "new", state: `${unsynced} highlight mới chưa vào thư viện`, main: { action: "sync", label: `Cập nhật thư viện (${unsynced} mới)` }, links: ["page", "drop"] };
  }
  const state = total || library === "epub" ? `Đã khớp với thư viện${syncedAt ? ` · ${dayMonth(syncedAt)}` : ""}` : "Đã có trong thư viện, chưa có highlight";
  return { kind: "ok", state, main: { action: null, label: "Không có gì mới" }, done: true, links: ["page", "drop"] };
}

// Hộp hỏi lại khi bấm "Xóa khỏi kệ": 3 kiểu (DECISIONS 29). Xóa EPUB không bao giờ đụng tới thư viện.
// book = sách trên kệ { title, size, storage }; library như trên; total = số highlight trên trang đọc;
// libraryCount = số highlight trong thư viện; unsynced = số thay đổi chưa chép.
// Trả về { text, hint, yes, sync }: sync = có nút "Cập nhật rồi xóa".
export function removeDialog({ book, library, total, libraryCount = 0, unsynced = 0 }) {
  const size = book.size > 0 ? ` (${formatBytes(book.size)})` : "";
  const github = book.storage === "r2" ? "" : " Sách này cất trên GitHub nên kho không nhẹ đi.";
  if (library == null || library === "kindle") {
    // Chưa vào thư viện (hoặc thư viện dùng ghi chú Kindle): highlight trên trang đọc mất theo
    if (!total) return { text: removeQuestion(book), hint: "", yes: "Xóa hẳn", sync: false }; // như trước bước 3
    const hint = library == null ? "Muốn giữ highlight: bấm “Thêm vào thư viện” trước." : "Truyện trong thư viện (ghi chú Kindle) vẫn giữ nguyên.";
    return { text: `Xóa hẳn “${book.title}”${size} khỏi kệ? ${total} highlight cũng mất theo.`, hint: `${hint}${github}`, yes: "Xóa hẳn", sync: false };
  }
  if (unsynced > 0) {
    return {
      text: `Còn ${unsynced} highlight mới chưa vào thư viện.`,
      hint: `“Cập nhật rồi xóa” chép ${unsynced} thay đổi đó sang trước, rồi mới xóa EPUB.${github}`,
      yes: "Xóa luôn",
      sync: true,
    };
  }
  const kept = libraryCount ? `Truyện và ${libraryCount} highlight trong thư viện vẫn giữ nguyên.` : "Truyện trong thư viện vẫn giữ nguyên.";
  return { text: `Xóa “${book.title}”${size} khỏi kệ?`, hint: `${kept}${github}`, yes: "Xóa khỏi kệ", sync: false };
}

// Sách có giọng đọc VieNeu đọc sẵn (DECISIONS 42): thêm một câu nhẹ vào hộp hỏi "Xóa khỏi kệ".
// audioBytes = cỡ các MP3 (0 = không có giọng đọc sẵn -> hộp hỏi giữ nguyên).
export function withAudioNote(dialog, audioBytes) {
  if (!(audioBytes > 0)) return dialog;
  const note = `Giọng đọc VieNeu đọc sẵn (${formatBytes(audioBytes)}) cũng xóa theo.`;
  return { ...dialog, hint: dialog.hint ? `${dialog.hint} ${note}` : note };
}

// Hộp hỏi "Xóa giọng đọc" (giữ sách). voices = [{ name, bytes }] các giọng VieNeu của cuốn này.
export function removeVoiceDialog(title, voices) {
  const bytes = voices.reduce((sum, v) => sum + (Number(v.bytes) || 0), 0);
  const names = voices.map((v) => v.name).join(", ");
  return {
    text: `Xóa giọng đọc VieNeu ${names} (${formatBytes(bytes)}) của “${title}”?`,
    hint: "Sách, highlight và chỗ đang nghe vẫn giữ nguyên; trang đọc sẽ đọc bằng giọng thường. Muốn có lại thì làm lại MP3 trên máy tính.",
    yes: "Xóa giọng đọc",
    sync: false,
  };
}

// ---------- Gói dữ liệu trang đọc -> trang Thêm sách ----------
// Trang đọc cất gói này rồi mở books/add.html?tu-ke=<slug> (hoặc ?sua=<slug>&tu-ke=<slug> khi đã có trong thư viện).
// Trang Thêm sách không có file EPUB, nên tên chương + highlight đã dựng sẵn thành notes.json ở đây.
export const stashKey = (slug) => `dang-doc:to-library:${slug}`;
const STASH_MAX_AGE = 24 * 60 * 60_000; // gói cũ hơn 1 ngày thì bỏ

// Gói: { slug, title, author, cover (đường dẫn từ gốc trang, hoặc null), added (ngày tải EPUB lên),
//        stoppedAt ("chương 12"), drop (true = bấm "Drop"), notes (notes.json, null nếu chưa tô câu nào), at }
export function makeStash({ info, chapter, drop, notes, now = Date.now() }) {
  return {
    slug: info.slug,
    title: info.title,
    author: info.author ?? "",
    cover: info.cover ? `dang-doc/${info.slug}/${info.cover}` : null,
    added: info.added ?? "",
    stoppedAt: `chương ${chapter + 1}`,
    drop: Boolean(drop),
    notes: notes?.sections?.length ? notes : null,
    at: now,
  };
}

// Đọc gói đã cất (chữ JSON). Sai dạng, khác sách hoặc quá cũ -> null.
export function readStash(text, slug, now = Date.now()) {
  let s;
  try {
    s = JSON.parse(text);
  } catch {
    return null;
  }
  if (!s || s.slug !== slug || typeof s.title !== "string" || !Number.isFinite(s.at)) return null;
  if (now - s.at > STASH_MAX_AGE || s.at > now + 60_000) return null;
  return s;
}

// Các ô của trang Thêm sách điền sẵn từ gói: thêm mới -> đã xong (từ ngày tải lên tới hôm nay);
// bấm "Drop" -> drop (dừng ở chương đang đọc, ngày drop hôm nay).
export function stashForm(stash, today) {
  const form = { title: stash.title, author: stash.author, from: stash.added, status: stash.drop ? "drop" : "xong", to: stash.drop ? "" : today };
  if (stash.drop) Object.assign(form, { stopped_at: stash.stoppedAt, drop_date: today });
  return form;
}

// Dòng "12 highlight · 5 ghi chú · 3 chương" của notes.json EPUB (bước "Từ kệ Đang đọc")
export function notesSummary(notes) {
  const entries = (notes?.sections ?? []).flatMap((s) => s.entries ?? []);
  return {
    highlights: entries.length,
    notes: entries.filter((e) => e.type === "pair").length,
    chapters: notes?.sections?.length ?? 0,
  };
}

// Cập nhật thư viện xong: nhớ trong máy những gì vừa chép, để thẻ báo "đã khớp" ngay,
// không phải chờ GitHub dựng lại trang (1–2 phút). Bản thư viện trên mạng giống bản này rồi thì quên đi.
export const syncedKey = (slug) => `dang-doc:hl-synced:${slug}`;
