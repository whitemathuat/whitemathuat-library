// Mục "Dung lượng" ở trang Cài đặt (settings/index.html): hỏi /api/storage (functions/api/storage.js)
// rồi vẽ mỗi kho một dòng: tên, đã dùng / giới hạn miễn phí, thanh nhỏ (cam khi đầy trên 80%), lời giải thích.
// Chữ của từng dòng tính ở js/storage-helpers.js (storageRows), ở đây chỉ vẽ.
import { storageRows } from "./storage-helpers.js";

const box = document.getElementById("storage");
const status = document.getElementById("storage-status");

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function renderRow(row) {
  const item = el("div", "row storage-row");
  const head = el("div", "storage-head");
  head.append(el("h3", null, row.title), el("span", "storage-value", row.value));
  item.append(head);
  if (row.meter) {
    const bar = el("div", `storage-bar${row.meter.warn ? " warn" : ""}`);
    bar.setAttribute("role", "meter");
    bar.setAttribute("aria-valuemin", "0");
    bar.setAttribute("aria-valuemax", "100");
    bar.setAttribute("aria-valuenow", String(row.meter.percent));
    bar.setAttribute("aria-label", `${row.title}: đã dùng ${row.meter.percent}%`);
    const fill = el("span");
    // Rất ít vẫn hiện một vạch nhỏ, để biết thanh đang chạy
    fill.style.width = row.meter.ratio > 0 ? `max(4px, ${row.meter.percent}%)` : "0";
    bar.append(fill);
    item.append(bar);
  }
  item.append(el("p", "hint", row.hint));
  return item;
}

async function load() {
  if (location.protocol === "file:") {
    status.textContent = "Chỉ xem được trên trang web online.";
    return;
  }
  try {
    const res = await fetch("../api/storage", { cache: "no-store" });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.message || `máy chủ trả lỗi ${res.status}`);
    box.replaceChildren(...storageRows(data).map(renderRow));
    status.textContent = "";
  } catch (err) {
    status.textContent = `Chưa đọc được dung lượng: ${err.message}`;
  }
}

load();
