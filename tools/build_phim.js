// Tạo trang từng phim: templates/phim.html -> novels/<phim>/index.html (DECISIONS 22, 26).
// Đầu trang dùng chung với trang truyện (tools/detail_head.js): poster viền vàng, tên, đạo diễn,
// dòng "xem … – …", điểm (+ nhãn DROP / Đang xem), 3 ô số năm · tập hoặc phút · thể loại, nút "Sửa".
// Bên dưới là lá thư "Đôi lời muốn lói" (bài review). Phim drop: lá thư "Vì sao drop" (file drop.md)
// đứng trước, lá thư review chỉ hiện khi đã viết.
import path from "node:path";
import { ROOT_DIR, NOVELS_DIR, readText, writeText, fillTemplate, escape } from "./utils.js";
import { readBooks, parseReview } from "./books.js";
import { renderNav, renderFooter } from "./layout.js";
import { renderDetailHead, paragraphs, dropWhen } from "./detail_head.js";
import { phimStats } from "../js/add-book-helpers.js";

// Một lá thư: tiêu đề, dòng ngày nhỏ, các đoạn chữ (hoặc lời nhắc khi trống), chữ ký.
function renderLetter(cls, heading, small, parts, emptyText) {
  const lines = [`<article class="letter ${cls}">`, `  <h2>${heading}</h2>`];
  if (small) lines.push(`  <p class="letter-date">${escape(small)}</p>`);
  if (parts.length) lines.push(...parts, '  <p class="sign">— white</p>');
  else lines.push(`  <p class="muted">${emptyText}</p>`);
  lines.push("</article>");
  return lines.join("\n");
}

// Các lá thư dưới đầu trang
function renderLetters(item, review) {
  const reviewParts = paragraphs(review?.text ?? "");
  const updated = review?.meta.date ? `viết ngày ${review.meta.date}` : "";
  const letters = [];
  if (item.status === "drop") {
    letters.push(renderLetter("drop", "Vì sao drop", dropWhen(item), paragraphs(item.dropReason), "Chưa ghi lý do."));
    if (reviewParts.length) letters.push(renderLetter("review", "Đôi lời muốn lói", updated, reviewParts, ""));
  } else {
    letters.push(renderLetter("review", "Đôi lời muốn lói", updated, reviewParts, "Chưa viết gì cả."));
  }
  return letters.join("\n");
}

// Cả trang của một phim (bài kiểm tra cũng gọi hàm này với thư mục mẫu).
// item: một mục phim của readBooks(); review: parseReview() của thư mục phim.
export function renderPhimPage(item, review) {
  const slug = escape(encodeURIComponent(item.slug)); // tên thư mục, cho link nút "Sửa"
  const head = renderDetailHead(item, {
    kicker: "nhật ký xem phim",
    cover: `<img src="cover.jpg" alt="Poster ${escape(item.title)}">`,
    stats: phimStats(item),
    actions: `<div class="head-actions"><a class="edit-book" href="../../books/add.html?sua=${slug}">Sửa</a></div>`,
  });
  const template = readText(path.join(ROOT_DIR, "templates", "phim.html"));
  return fillTemplate(template, {
    nav: renderNav("library", "../../"),
    footer: renderFooter("../../"),
    title: escape(item.title),
    head,
    letters: renderLetters(item, review),
  });
}

export function buildPhim() {
  for (const item of readBooks().filter((b) => b.type === "phim")) {
    const dir = path.join(NOVELS_DIR, item.slug);
    writeText(path.join(dir, "index.html"), renderPhimPage(item, parseReview(dir)));
    console.log(`Đã tạo novels/${item.slug}/index.html (phim)`);
  }
}
