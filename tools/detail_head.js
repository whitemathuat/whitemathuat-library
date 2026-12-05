// Đầu trang chi tiết, dùng chung cho trang truyện và trang phim (DECISIONS 22, 25):
// bìa → tên → tác giả/đạo diễn → dòng nhỏ "đọc/xem … – …" → điểm (+ nhãn DROP / Đang đọc)
// → 3 ô số to → hàng nút (tab, "Sửa").
import { escape } from "./utils.js";
import { renderRating } from "./layout.js";
import { dateLine } from "./books.js";

// Nhãn nhỏ cạnh điểm: "DROP · chương 12" (drop) hoặc "Đang đọc"/"Đang xem". Đã xong: không có.
function statusTag(item) {
  if (item.status === "drop") {
    const where = item.stoppedAt ? ` · ${escape(item.stoppedAt)}` : "";
    return `<span class="mini-drop">DROP${where}</span>`;
  }
  if (item.status === "dang-doc") {
    return `<span class="mini-status">${item.type === "phim" ? "Đang xem" : "Đang đọc"}</span>`;
  }
  return "";
}

// item: một mục của readBooks() (books.js).
// opts.kicker: chữ nhỏ trên tên ("sổ tay đọc" / "nhật ký xem phim").
// opts.stats: 3 ô số, dạng [[số, chữ], ...] (số/chữ chưa thoát ký tự).
// opts.cover: thẻ ảnh bìa/poster (HTML). opts.actions: hàng nút dưới cùng (HTML).
export function renderDetailHead(item, opts) {
  const dates = dateLine(item);
  const tag = statusTag(item);
  // Có nhãn: điểm và nhãn chung một dòng. Không có: giữ đúng thẻ điểm như cũ.
  const rating = tag ? `<p class="rating-line">${tag} ${renderRating(item.rating)}</p>` : renderRating(item.rating);
  const stats = opts.stats.map(([value, label]) => `      <li><b>${escape(value)}</b><span>${escape(label)}</span></li>`).join("\n");
  const lines = [
    `<section class="book-head${item.status === "drop" ? " head-dropped" : ""}">`,
    `  <div class="book-cover">${opts.cover}</div>`,
    `  <div class="book-meta">`,
    `    <p class="kicker">${escape(opts.kicker)}</p>`,
    `    <h1>${escape(item.title)}</h1>`,
    `    <p class="author">${escape(item.author)}</p>`,
  ];
  if (dates) lines.push(`    <p class="facts">${escape(dates)}</p>`);
  lines.push(
    `    ${rating}`,
    `    <ul class="stats">`,
    stats,
    `    </ul>`,
    `    ${opts.actions}`,
    `  </div>`,
    `</section>`
  );
  return lines.join("\n");
}
