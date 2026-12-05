// Đọc dữ liệu sách trong novels/: notes.json (ghi chú) + review.md (nhận xét).
import fs from "node:fs";
import path from "node:path";
import { NOVELS_DIR, readText, listDirs, countStats } from "./utils.js";
import { parseReviewText } from "../js/review.js";

// Ngày dạng dd/mm/yyyy
function formatDate(date) {
  const dd = String(date.getDate()).padStart(2, "0");
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}/${date.getFullYear()}`;
}

// "dd/mm/yyyy" -> số để so sánh ngày nào mới hơn (yyyymmdd). Sai dạng thì 0.
function dateValue(text) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text ?? "");
  return m ? Number(m[3]) * 10000 + Number(m[2]) * 100 + Number(m[1]) : 0;
}

// Đọc review.md (cách đọc nằm ở js/review.js, dùng chung với trang "Sửa sách").
export function parseReview(bookDir) {
  const reviewFile = path.join(bookDir, "review.md");
  if (!fs.existsSync(reviewFile)) return null;

  const { meta, text } = parseReviewText(readText(reviewFile));

  // Ngày "Cập nhật": ưu tiên dòng "date: dd/mm/yyyy" trong review.md
  // (giữ nguyên khi chuyển máy). Không có thì lấy ngày sửa file.
  if (!("date" in meta)) meta.date = formatDate(fs.statSync(reviewFile).mtime);

  return { meta, text };
}

// Số chương của một cuốn: chương cha có chương con thì đếm từng chương con (khác tên),
// không có thì đếm là 1. Ví dụ "Chính văn" (38 chương con) + "Ngoại truyện" (3) = 41.
export function countChapters(data) {
  let total = 0;
  for (const section of data.sections ?? []) {
    const names = new Set((section.entries ?? []).map((e) => e.chapter).filter(Boolean));
    total += names.size || 1;
  }
  return total;
}

// So tên sách theo thứ tự chữ tiếng Việt (D trước Đ), không phân biệt hoa thường.
const viCollator = new Intl.Collator("vi", { sensitivity: "base", numeric: true });
const byTitle = (a, b) => viCollator.compare(a.title, b.title) || a.slug.localeCompare(b.slug);

// Hai kiểu xếp ở trang thư viện (nút "Mới thêm" / "A → Z"):
// - "Mới thêm": ngày thêm mới nhất trước; cùng ngày thì theo tên A → Z.
// - "A → Z": theo tên sách.
export const sortNewest = (books) => [...books].sort((a, b) => dateValue(b.added) - dateValue(a.added) || byTitle(a, b));
export const sortByTitle = (books) => [...books].sort(byTitle);

// Trạng thái đọc/xem (dòng "status:" trong review.md). Thiếu hoặc viết sai = "xong".
export const STATUSES = ["dang-doc", "xong", "drop"];

// Thư mục phim: có review.md ghi "type: phim" và KHÔNG có notes.json (phim không có file Kindle).
export function isPhimFolder(dir) {
  if (fs.existsSync(path.join(dir, "notes.json"))) return false;
  const review = parseReview(dir);
  return review?.meta.type === "phim";
}

// Thư mục truyện KHÔNG có file Kindle (DECISIONS 30): không có notebook.html và notes.json,
// review.md (không phải phim) có tên gõ tay "title:" (tác giả: "author:", không bắt buộc).
// Thư mục chỉ có review.md mà không có tên thì vẫn bị bỏ qua (npm run check báo thiếu file).
export function isPlainTruyenFolder(dir) {
  if (fs.existsSync(path.join(dir, "notes.json")) || fs.existsSync(path.join(dir, "notebook.html"))) return false;
  const review = parseReview(dir);
  return Boolean(review?.meta.title) && review.meta.type !== "phim";
}

// Truyện có ghi chú (highlight / ghi chú) không. Không có: thẻ "chưa có highlight", trang không có tab Annotation.
export const hasNotes = (book) => book.data != null;

// Ghi chú của truyện novels/<slug> từ đâu (mỗi truyện một nguồn, DECISIONS 29):
// "kindle" (notebook.html), "epub" (notes.json chép từ trang đọc, không có notebook.html),
// "none" (truyện chưa có highlight), null (không có truyện này trong thư viện, hoặc là phim).
export function notesSource(slug, dir = NOVELS_DIR) {
  const bookDir = path.join(dir, slug);
  if (!fs.existsSync(bookDir)) return null;
  if (fs.existsSync(path.join(bookDir, "notebook.html"))) return "kindle";
  if (fs.existsSync(path.join(bookDir, "notes.json"))) return "epub";
  return isPlainTruyenFolder(bookDir) ? "none" : null;
}

// Các khóa mới trong review.md (dùng chung cho truyện và phim; khóa nào thiếu thì để trống).
function itemMeta(meta, type, bookDir) {
  const dropFile = path.join(bookDir, "drop.md");
  return {
    type,
    status: STATUSES.includes(meta.status) ? meta.status : "xong",
    from: meta.from ?? "",
    to: meta.to ?? "",
    stoppedAt: meta.stopped_at ?? "", // chỗ dừng khi drop: "chương 12", "tập 5", "phút 45"
    dropDate: meta.drop_date ?? "",
    dropReason: fs.existsSync(dropFile) ? readText(dropFile).trim() : "", // lý do drop (file drop.md)
    director: meta.director ?? "",
    year: meta.year ?? "",
    episodes: meta.episodes ?? "",
    minutes: meta.minutes ?? "",
    genre: meta.genre ?? "",
  };
}

// Mọi truyện (có notes.json, hoặc không có file Kindle) và phim (review.md "type: phim"), mới cập nhật nhất đứng đầu.
// Mỗi mục: slug (tên thư mục), type ("truyen"/"phim"), title, author (phim: đạo diễn),
// highlights, notes, chapters, date, added, rating, status, from, to, stoppedAt, dropDate,
// dropReason, director, year, episodes, minutes, genre, data (cả notes.json; phim và truyện không Kindle thì null).
// dir: thư mục chứa các cuốn (mặc định novels/; bài kiểm tra dùng thư mục tạm).
export function readBooks(dir = NOVELS_DIR) {
  const books = [];
  for (const slug of listDirs(dir)) {
    const bookDir = path.join(dir, slug);
    const notesFile = path.join(bookDir, "notes.json");
    const review = parseReview(bookDir);
    const meta = review?.meta ?? {};
    const common = {
      slug,
      date: meta.date ?? "",
      // Ngày thêm sách ("added: dd/mm/yyyy", không đổi khi sửa). Thiếu thì lấy ngày cập nhật.
      added: meta.added || meta.date || "",
      rating: meta.rating ?? "",
    };

    // Không có notes.json: phim, hoặc truyện không có file Kindle (DECISIONS 30).
    // Cả hai chỉ có review.md (tên + tác giả/đạo diễn gõ tay) + cover.jpg.
    if (!fs.existsSync(notesFile)) {
      const phim = meta.type === "phim";
      if (!phim && !isPlainTruyenFolder(bookDir)) continue;
      books.push({
        ...common,
        title: meta.title || slug,
        author: (phim ? meta.director : meta.author) ?? "",
        highlights: 0,
        notes: 0,
        chapters: 0,
        ...itemMeta(meta, phim ? "phim" : "truyen", bookDir),
        data: null, // không có ghi chú: trang truyện không có tab Annotation
      });
      continue;
    }

    // Truyện: tên và tác giả lấy từ notes.json như cũ
    let data;
    try {
      data = JSON.parse(readText(notesFile));
    } catch (e) {
      console.log(`Lỗi đọc ${notesFile}: ${e.message}`);
      continue;
    }
    // Ghi chú từ EPUB: tên + tác giả sửa ở trang Sửa nằm trong review.md, nên ưu tiên review.md
    const epub = data.source === "epub";
    books.push({
      ...common,
      title: (epub && meta.title) || (data.title ?? "Unknown Title"),
      author: (epub && meta.author) || (data.author ?? "Unknown Author"),
      ...countStats(data),
      chapters: countChapters(data),
      ...itemMeta(meta, "truyen", bookDir),
      data,
    });
  }
  // Mới nhất trước; cùng ngày thì giữ thứ tự tên thư mục
  return books.sort((a, b) => dateValue(b.date) - dateValue(a.date));
}

// Chỉ truyện (có hoặc không có file Kindle): cho trang chủ, trang từng cuốn, trang Thêm sách.
export const readTruyen = (dir) => readBooks(dir).filter((b) => b.type === "truyen");

// Chữ trạng thái: "Đang đọc" (phim: "Đang xem") / "Đã xong" / "Drop".
export function statusLabel(item) {
  if (item.status === "dang-doc") return item.type === "phim" ? "Đang xem" : "Đang đọc";
  return item.status === "drop" ? "Drop" : "Đã xong";
}

// Dòng ngày: "đọc 12/10 – 30/10/2026" (phim: "xem …"). Cùng năm thì ngày đầu bỏ năm.
// Chỉ có "from" thì hiện một ngày; đang đọc/xem mà chưa có "to" thì "đọc từ 01/12/2026".
// Không có ngày nào thì trả về "".
export function dateLine(item) {
  const verb = item.type === "phim" ? "xem" : "đọc";
  const from = (item.from ?? "").trim();
  const to = (item.to ?? "").trim();
  if (!from && !to) return "";
  if (from && !to && item.status === "dang-doc") return `${verb} từ ${from}`;
  if (!from || !to) return `${verb} ${from || to}`;
  const year = /\/(\d{4})$/;
  const sameYear = year.test(from) && from.match(year)[1] === to.match(year)?.[1];
  return `${verb} ${sameYear ? from.replace(year, "") : from} – ${to}`;
}
