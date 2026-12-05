// Tạo trang thư viện: templates/library.html -> books/index.html
// Truyện và phim chung một trang (DECISIONS 22, 24):
// - truyện = thẻ mượn sách (giấy kem, dòng kẻ nhạt, lỗ tròn nhỏ),
// - phim = vé xem phim (vàng, khuyết tròn hai bên, đường xé nét đứt).
// Mỗi thẻ ghi loại (data-type) để nút lọc "Tất cả / Truyện / Phim" ẩn/hiện,
// và số thứ tự ở cả 2 kiểu xếp (data-new, data-az) để nút "Mới thêm" / "A → Z" xếp lại.
// Cả hai việc đó làm trên trình duyệt (js/library-sort.js).
import fs from "node:fs";
import path from "node:path";
import { ROOT_DIR, readText, writeText, fillTemplate, escape } from "./utils.js";
import { readBooks, sortNewest, sortByTitle, statusLabel, dateLine, hasNotes } from "./books.js";
import { renderNav, renderFooter, renderRating } from "./layout.js";

const BOOKS_DIR = path.join(ROOT_DIR, "books");

// Dòng số liệu ở đáy thẻ. Drop: "dừng ở …". Truyện: highlight · ghi chú (không Kindle: "chưa có highlight").
// Phim: năm · tập/phút.
function renderStats(item) {
  if (item.status === "drop") {
    return item.stoppedAt ? `<span class="nw">dừng ở <b>${escape(item.stoppedAt)}</b></span>` : "";
  }
  if (item.type === "truyen") {
    // Truyện không có file Kindle: chưa có ghi chú nào
    if (!hasNotes(item)) return '<span class="none-hl">chưa có highlight</span>';
    return `<span class="nw"><b>${item.highlights}</b> highlight</span> · <span class="nw"><b>${item.notes}</b> ghi chú</span>`;
  }
  const parts = [];
  if (item.year) parts.push(`<span class="nw">năm <b>${escape(item.year)}</b></span>`);
  if (item.episodes) parts.push(`<span class="nw"><b>${escape(item.episodes)}</b> tập</span>`);
  else if (item.minutes) parts.push(`<span class="nw"><b>${escape(item.minutes)}</b> phút</span>`);
  return parts.join(" · ");
}

// Một thẻ (truyện hoặc phim). Drop: nhãn "DROP" trên bìa (bìa đen trắng do CSS),
// không có nhãn trạng thái ở đáy; còn lại: nhãn "Đang đọc/Đang xem" hoặc "Đã xong".
export function renderCard(item, order) {
  const kind = item.type === "phim" ? "ticket" : "loan";
  const drop = item.status === "drop";
  const lines = [renderStats(item), escape(dateLine(item))].filter(Boolean);
  if (!drop) lines.push(`<span class="status s-${item.status}">${statusLabel(item)}</span>`);
  const coverAlt = `${item.type === "phim" ? "Poster" : "Bìa"} ${escape(item.title)}`;
  return `<a class="card ${kind}${drop ? " drop" : ""}" data-type="${item.type}" data-new="${order.new}" data-az="${order.az}" href="../novels/${item.slug}/index.html">
  ${drop ? '<span class="drop-label">DROP</span>\n  ' : ""}<img class="card-cover" src="../novels/${item.slug}/cover.jpg" alt="${coverAlt}" loading="lazy">
  ${renderRating(item.rating)}
  <h3>${escape(item.title)}</h3>
  <p class="author">${escape(item.author)}</p>
  ${lines.length ? `<p class="meta">${lines.join("<br>")}</p>` : ""}
</a>`;
}

// Cả trang thư viện từ danh sách truyện + phim (bài kiểm tra cũng gọi hàm này với dữ liệu mẫu).
export function renderLibrary(items) {
  const list = sortNewest(items);
  const azIndex = new Map(sortByTitle(list).map((b, i) => [b.slug, i]));
  const cards = list.map((b, i) => renderCard(b, { new: i, az: azIndex.get(b.slug) })).join("\n");
  const count = (type) => list.filter((b) => b.type === type).length;

  const template = readText(path.join(ROOT_DIR, "templates", "library.html"));
  return fillTemplate(template, {
    nav: renderNav("library", "../"),
    footer: renderFooter("../"),
    all_count: list.length,
    truyen_count: count("truyen"),
    phim_count: count("phim"),
    cards,
  });
}

export function buildLibrary() {
  const items = readBooks();
  fs.mkdirSync(BOOKS_DIR, { recursive: true });
  writeText(path.join(BOOKS_DIR, "index.html"), renderLibrary(items));
  console.log(`Đã tạo books/index.html (${items.length} truyện + phim)`);
}
