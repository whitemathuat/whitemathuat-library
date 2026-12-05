// Tạo trang từng cuốn sách: templates/detail.html -> novels/<sách>/index.html
// Trang có 2 tab: "Annotation" (ghi chú theo chương, từ notes.json) và "Thông tin" (từ review.md).
// Đầu trang (tên, ngày đọc, điểm, nhãn DROP, 3 ô số) dựng bởi tools/detail_head.js, dùng chung với trang phim.
import path from "node:path";
import { ROOT_DIR, NOVELS_DIR, readText, writeText, fillTemplate, escape } from "./utils.js";
import { readTruyen, parseReview } from "./books.js";
import { renderNav, renderFooter, renderRating } from "./layout.js";
import { renderDetailHead } from "./detail_head.js";

// Mã của chương i (dùng cho link "Theo chương" nhảy tới chương đó)
const chapterId = (i) => `chuong-${i + 1}`;

// Mã của chương con thứ k trong chương i, ví dụ "chuong-1-2"
const subchapterId = (i, k) => `${chapterId(i)}-${k + 1}`;

// Chia ghi chú của một chương cha theo chương con (các mục liền nhau cùng tên chương con).
// Sách không có chương con -> một nhóm duy nhất, name = null.
function groupBySubchapter(entries) {
  const groups = [];
  for (const entry of entries) {
    const name = entry.chapter ?? null;
    const last = groups[groups.length - 1];
    if (last && last.name === name) last.entries.push(entry);
    else groups.push({ name, entries: [entry] });
  }
  return groups;
}

// Cột "Theo chương": tên chương + số ghi chú; chương con (nếu có) thụt vào bên dưới
function renderChapterLinks(sections) {
  return sections
    .map((s, i) => {
      const entries = s.entries ?? [];
      const links = [`<a href="#${chapterId(i)}"><span>${escape(s.title)}</span><b>${entries.length}</b></a>`];
      groupBySubchapter(entries).forEach((g, k) => {
        if (g.name !== null) links.push(`<a class="sub" href="#${subchapterId(i, k)}"><span>${escape(g.name)}</span><b>${g.entries.length}</b></a>`);
      });
      return links.join("\n");
    })
    .join("\n");
}

// Một ghi chú: câu highlight (nếu có), lời ghi chú của mình (nếu có), vị trí trong sách
function renderEntry(entry) {
  const highlight = entry.type === "pair" ? entry.highlight : entry.type === "highlight" ? entry.text : "";
  const note = entry.type === "pair" ? entry.note : entry.type === "note" ? entry.text : "";
  const parts = ['<article class="note">'];
  if (highlight) parts.push(`  <blockquote class="hl">${escape(highlight)}</blockquote>`);
  if (note) parts.push(`  <p class="my-note">${escape(note)}</p>`);
  // Vị trí: "Loc 89", hoặc "Trang 7" khi file Kindle chỉ ghi số trang
  const loc = entry.location != null ? `Loc ${entry.location}` : entry.page != null ? `Trang ${entry.page}` : "Loc";
  parts.push(`  <span class="loc">${escape(loc)}</span>`);
  parts.push("</article>");
  return parts.join("\n");
}

// Các ghi chú của một chương cha: có chương con thì mỗi chương con có tên nhỏ (h3) ở trên
function renderChapterBody(entries, i) {
  return groupBySubchapter(entries)
    .map((g, k) => {
      const notes = g.entries.map(renderEntry).join("\n");
      if (g.name === null) return notes;
      return `<h3 class="subchapter" id="${subchapterId(i, k)}">${escape(g.name)}</h3>\n${notes}`;
    })
    .join("\n");
}

// Một chương: tên chương + các ghi chú
function renderChapters(sections) {
  return sections
    .map((s, i) => `<section class="chapter" id="${chapterId(i)}">
<h2>${escape(s.title)}</h2>
${renderChapterBody(s.entries ?? [], i)}
</section>`)
    .join("\n");
}

// Bài review: mỗi đoạn (cách nhau bằng dòng trống) là một <p>, xuống dòng đơn thành <br>
function renderReviewText(text) {
  const paragraphs = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  if (!paragraphs.length) return '<p class="muted">Chưa viết gì cả.</p>';
  return paragraphs.map((p) => `<p>${escape(p).replace(/\n/g, "<br>")}</p>`).join("\n");
}

// Thẻ "Vì sao drop" (chỉ khi drop): dòng nhỏ "dừng ở … · ngày drop" + lý do (file drop.md)
function renderDropCard(book) {
  const where = [book.stoppedAt && `dừng ở ${book.stoppedAt}`, book.dropDate].filter(Boolean).join(" · ");
  const paragraphs = book.dropReason.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const reason = paragraphs.length
    ? paragraphs.map((p) => `<p class="drop-reason">${escape(p).replace(/\n/g, "<br>")}</p>`).join("\n")
    : '<p class="muted">Chưa ghi lý do.</p>';
  const lines = ['<div class="info-card drop">', "  <h3>Vì sao drop</h3>"];
  if (where) lines.push(`  <p class="muted drop-when">${escape(where)}</p>`);
  lines.push(reason, "</div>");
  return lines.join("\n");
}

// Tab "Thông tin": thẻ link đọc truyện (+ thẻ "Vì sao drop" nếu drop) + thẻ review
function renderInfo(review, book) {
  const meta = review?.meta ?? { links: [] };
  const links = meta.links.length
    ? `<p class="links">${meta.links
        .map((l) => `<a class="btn" href="${escape(l.url)}" target="_blank" rel="noopener">${escape(l.text)} ↗</a>`)
        .join("")}</p>`
    : '<p class="muted">Chưa có link.</p>';
  const noteText = meta.note_text ? `<p class="muted">${escape(meta.note_text)}</p>` : "";
  const drop = book.status === "drop" ? `${renderDropCard(book)}\n` : "";
  return `<div class="info-card read">
  <h3>Đọc truyện</h3>
  ${links}
  ${noteText}
</div>
${drop}<div class="info-card review">
  <h3>Đôi lời muốn lói</h3>
  ${renderRating(meta.rating ?? "")}
  ${renderReviewText(review?.text ?? "")}
  <p class="muted">Cập nhật: ${escape(meta.date || "—")}</p>
</div>`;
}

// Đầu trang truyện: bìa, 3 ô số (highlight · ghi chú · chương), 2 nút tab + nút "Sửa"
function renderTruyenHead(book) {
  const slug = escape(encodeURIComponent(book.slug)); // tên thư mục, cho link nút "Sửa"
  return renderDetailHead(book, {
    kicker: "sổ tay đọc",
    cover: `<img src="cover.jpg" alt="Bìa ${escape(book.title)}">`,
    stats: [[book.highlights, "highlight"], [book.notes, "ghi chú"], [book.chapters, "chương"]],
    actions: `<div class="head-actions">
      <div class="tabs"><button data-tab="tab-notes" class="active">Annotation</button><button data-tab="tab-info">Thông tin</button></div>
      <a class="edit-book" href="../../books/add.html?sua=${slug}">Sửa</a>
    </div>`,
  });
}

// Cả trang của một truyện (bài kiểm tra cũng gọi hàm này với thư mục mẫu).
// book: một mục của readTruyen(); review: parseReview() của thư mục sách.
export function renderDetailPage(book, review) {
  const template = readText(path.join(ROOT_DIR, "templates", "detail.html"));
  const sections = book.data.sections ?? [];
  return fillTemplate(template, {
    nav: renderNav("library", "../../"),
    footer: renderFooter("../../"),
    title: escape(book.title),
    head: renderTruyenHead(book),
    chapter_links: renderChapterLinks(sections),
    chapters: renderChapters(sections),
    info: renderInfo(review, book),
  });
}

export function buildDetail() {
  for (const book of readTruyen()) {
    const bookDir = path.join(NOVELS_DIR, book.slug);
    writeText(path.join(bookDir, "index.html"), renderDetailPage(book, parseReview(bookDir)));
    console.log(`Đã tạo novels/${book.slug}/index.html`);
  }
}
