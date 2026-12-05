// Tạo 2 trang "Đang đọc" từ các thư mục dang-doc/<slug>/ (mỗi thư mục: info.json, cover.jpg nếu có;
// file EPUB nằm trong kho R2, hoặc book.epub ngay trong thư mục với sách tải lên trước khi có R2):
//   templates/dang-doc.html        -> dang-doc/index.html (kệ sách + khung "Tải EPUB")
//   templates/dang-doc-reader.html -> dang-doc/doc.html   (trang đọc: doc.html?sach=<slug>)
// Phần chạy trên trình duyệt: js/dang-doc-upload.js (tải lên) và js/dang-doc-reader.js (mở EPUB, hiện chương).
import fs from "node:fs";
import path from "node:path";
import { ROOT_DIR, readText, writeText, fillTemplate, escape, listDirs } from "./utils.js";
import { renderNav, renderFooter } from "./layout.js";
import { LANG_LABELS } from "../js/dang-doc-helpers.js";
import { notesSource } from "./books.js";

export const SHELF_DIR = path.join(ROOT_DIR, "dang-doc");
const COVER_COLORS = ["#1d3586", "#6b6f95", "#e389ad", "#26409a"]; // bìa tạm khi EPUB không có bìa

// "05/12/2026" -> 20261205 (để xếp theo ngày)
const dayNumber = (date) => {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(date ?? "");
  return m ? Number(m[3]) * 10000 + Number(m[2]) * 100 + Number(m[1]) : 0;
};

// Đọc mọi sách trên kệ, mới thêm trước (cùng ngày thì theo tên, thứ tự tiếng Việt).
// library = thư viện có truyện cùng tên thư mục không và ghi chú từ đâu (null / "none" / "epub" / "kindle", DECISIONS 29).
// novelsDir: thư mục thư viện (bài kiểm tra dùng thư mục tạm).
export function readShelf(novelsDir) {
  const collator = new Intl.Collator("vi");
  const books = [];
  for (const slug of listDirs(SHELF_DIR)) {
    const file = path.join(SHELF_DIR, slug, "info.json");
    if (!fs.existsSync(file)) continue;
    const info = JSON.parse(readText(file));
    // File EPUB ở đâu: R2 (DECISIONS 28) hoặc ngay trong thư mục (sách tải lên trước khi có R2)
    const local = path.join(SHELF_DIR, slug, "book.epub");
    const storage = info.storage === "r2" ? "r2" : "github";
    const size = storage === "r2" ? Number(info.size) || 0 : fs.existsSync(local) ? fs.statSync(local).size : 0;
    books.push({
      storage,
      size,
      slug,
      title: String(info.title ?? slug),
      author: String(info.author ?? ""),
      lang: String(info.lang ?? ""),
      added: String(info.added ?? ""),
      cover: info.cover ? String(info.cover) : null,
      library: notesSource(slug, novelsDir),
    });
  }
  return books.sort((a, b) => dayNumber(b.added) - dayNumber(a.added) || collator.compare(a.title, b.title));
}

// Bìa: ảnh thật, hoặc ô màu có tên sách (chữ cao, hẹp) nếu EPUB không có bìa.
function renderCover(book, i) {
  if (book.cover) return `<img src="${escape(book.slug)}/${escape(book.cover)}" alt="" loading="lazy">`;
  return `<span class="cover-ph" style="background:${COVER_COLORS[i % COVER_COLORS.length]}">${escape(book.title)}</span>`;
}

function renderCard(book, i) {
  const lang = LANG_LABELS[book.lang] ?? "";
  const meta = [lang.replace("Tiếng ", ""), book.author].filter(Boolean).join(" · ");
  return `  <a class="shelf-book" href="doc.html?sach=${escape(book.slug)}">
    <span class="shelf-cover">${renderCover(book, i)}</span>
    <span class="shelf-title">${escape(book.title)}</span>
    <span class="shelf-meta">${escape(meta)}</span>${book.library ? `
    <span class="shelf-lib">đã ở thư viện</span>` : ""}
  </a>`;
}

// Danh sách sách dạng JSON để nhúng vào trang ("<" đổi để tên sách không đóng thẻ <script> sớm).
const booksJson = (books) => JSON.stringify(books).replace(/</g, "\\u003c");

export function buildDangDoc() {
  const books = readShelf();
  const cards = books.length
    ? books.map(renderCard).join("\n")
    : `  <p class="paper empty">Kệ còn trống. Bấm “Tải EPUB” để thêm cuốn đầu tiên.</p>`;
  const common = { nav: renderNav("reading", "../"), footer: renderFooter("../"), books_json: booksJson(books) };

  fs.mkdirSync(SHELF_DIR, { recursive: true });
  const shelf = fillTemplate(readText(path.join(ROOT_DIR, "templates", "dang-doc.html")), {
    ...common,
    book_count: books.length,
    cards,
  });
  writeText(path.join(SHELF_DIR, "index.html"), shelf);
  const reader = fillTemplate(readText(path.join(ROOT_DIR, "templates", "dang-doc-reader.html")), common);
  writeText(path.join(SHELF_DIR, "doc.html"), reader);
  console.log(`Đã tạo dang-doc/index.html (${books.length} cuốn) và dang-doc/doc.html`);
}
