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

// Chữ nhiều đoạn (review, lý do drop): đoạn cách nhau bằng dòng trống -> mỗi đoạn một <p>,
// xuống dòng đơn -> <br>. cls: class của thẻ <p> (không bắt buộc). Chữ trống -> [].
export function paragraphs(text, cls = "") {
  const open = cls ? `<p class="${cls}">` : "<p>";
  return String(text ?? "")
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `${open}${escape(p).replace(/\n/g, "<br>")}</p>`);
}

// Dòng nhỏ khi drop: "dừng ở chương 12 · 08/11/2026" (chưa thoát ký tự; trống nếu không ghi gì).
// Dùng cho thẻ "Vì sao drop" của truyện và lá thư "Vì sao drop" của phim.
export const dropWhen = (item) => [item.stoppedAt && `dừng ở ${item.stoppedAt}`, item.dropDate].filter(Boolean).join(" · ");

// item: một mục của readBooks() (books.js).
// opts.kicker: chữ nhỏ trên tên ("sổ tay đọc" / "nhật ký xem phim").
// opts.stats: 3 ô số, dạng [[số, chữ], ...] (số/chữ chưa thoát ký tự).
//   null = không có ô số; khi đó hiện dòng nhỏ opts.emptyLine (vd "chưa có highlight.").
// opts.cover: thẻ ảnh bìa/poster (HTML). opts.actions: hàng nút dưới cùng (HTML).
export function renderDetailHead(item, opts) {
  const dates = dateLine(item);
  const tag = statusTag(item);
  // Có nhãn: điểm và nhãn chung một dòng. Không có: giữ đúng thẻ điểm như cũ.
  const rating = tag ? `<p class="rating-line">${tag} ${renderRating(item.rating)}</p>` : renderRating(item.rating);
  // Số/chữ dài (vd thể loại "Tâm lý, chính kịch") thì chữ nhỏ lại cho vừa (class "long")
  const stats = (opts.stats ?? [])
    .map(([value, label]) => `      <li${String(value).length > 10 ? ' class="long"' : ""}><b>${escape(value)}</b><span>${escape(label)}</span></li>`)
    .join("\n");
  const lines = [
    `<section class="book-head${item.status === "drop" ? " head-dropped" : ""}">`,
    `  <div class="book-cover">${opts.cover}</div>`,
    `  <div class="book-meta">`,
    `    <p class="kicker">${escape(opts.kicker)}</p>`,
    `    <h1>${escape(item.title)}</h1>`,
    `    <p class="author">${escape(item.author)}</p>`,
  ];
  if (dates) lines.push(`    <p class="facts">${escape(dates)}</p>`);
  lines.push(`    ${rating}`);
  // Không có 3 ô số (truyện chưa có highlight): một dòng nhỏ thay vào
  if (opts.stats) lines.push(`    <ul class="stats">`, stats, `    </ul>`);
  else lines.push(`    <p class="no-hl">${escape(opts.emptyLine ?? "")}</p>`);
  lines.push(
    `    ${opts.actions}`,
    `  </div>`,
    `</section>`
  );
  return lines.join("\n");
}
