// Đếm ƯỚC CHỪNG số ký tự đã đọc bằng giọng Azure mỗi tháng (bước D phần 2), phần tính toán không
// đụng tới trang web (DOM). Dùng chung cho trình duyệt (js/listen-position.js, trang đọc), máy chủ
// (functions/api/position.js, storage.js) và bài kiểm tra tools/check_usage.js.
//
// Vì sao không đếm trên máy chủ mỗi khúc như Google? Kho KV miễn phí chỉ cho 1.000 lần GHI mỗi ngày;
// mỗi khúc Azure ghi một lần thì vài giờ nghe là hết. Nên:
//   1. Trình duyệt cộng dồn số ký tự của mỗi khúc Azure đã tải về được (giữ trong localStorage,
//      đóng trang không mất): "sổ tạm" của từng cuốn.
//   2. Lúc nhớ chỗ nghe (dừng, đổi chương, rời trang, tối đa 1 lần/phút) gửi kèm phần chưa báo.
//   3. Máy chủ cộng vào CHÍNH dòng "pos:<slug>" nó vốn ghi -> không tốn thêm lần ghi nào.
// Mỗi lần gửi có một mã (id). Máy chủ nhớ mã cuối cùng đã cộng: gửi lại cùng mã (mạng chập chờn,
// trả lời bị mất) thì không cộng hai lần.
// Dòng trong kho: pos:<slug> -> { chapter, para, ..., azure: { month: "2026-12", chars, last: "mã" } }

import { formatCount, WARN_RATIO } from "./storage-helpers.js";

export const AZURE_FREE = 500_000; // Azure Speech gói F0: 500.000 ký tự giọng Neural mỗi tháng
export const MAX_AZURE_DELTA = 200_000; // một lần gửi nhiều nhất (nghe liền ~3 giờ cũng chưa tới)
const ID_RE = /^[a-z0-9]{6,32}$/;

// Tháng của Azure: Azure làm mới gói miễn phí theo tháng dương lịch; Microsoft không nói rõ múi giờ,
// mình chọn giờ UTC (quốc tế). Ví dụ 06:00 sáng 1/1 giờ Việt Nam đã là tháng mới (23:00 UTC 31/12 thì chưa).
export const azureMonth = (now = Date.now()) => new Date(now).toISOString().slice(0, 7); // "2026-12"

// Số ký tự Azure tính cho một khúc chữ. Theo trang giá Azure, chữ Trung/Nhật/Hàn tính là 2 ký tự.
export function azureChars(text) {
  let n = 0;
  for (const ch of String(text ?? "")) n += /[぀-ヿ㐀-鿿가-힯豈-﫿]/.test(ch) ? 2 : 1;
  return n;
}

// ---------- Máy chủ ----------

// Phần "azure" gửi lên kèm chỗ nghe: { id, chars } đúng dạng -> giữ lại; sai -> null (bỏ qua, không đếm).
export function cleanAzureBatch(raw) {
  if (!raw || typeof raw !== "object") return null;
  const { id, chars } = raw;
  if (typeof id !== "string" || !ID_RE.test(id)) return null;
  if (!Number.isInteger(chars) || chars <= 0 || chars > MAX_AZURE_DELTA) return null;
  return { id, chars };
}

// Phần "azure" đã lưu trong dòng pos:<slug> (hỏng/thiếu -> null).
export function readStoredAzure(raw) {
  if (!raw || typeof raw !== "object") return null;
  const { month, chars, last } = raw;
  if (typeof month !== "string" || !/^\d{4}-\d{2}$/.test(month) || !Number.isInteger(chars) || chars < 0) return null;
  return { month, chars, last: typeof last === "string" ? last : "" };
}

// Cộng một lần gửi vào phần đã lưu. Trả về { azure, counted }:
// cùng mã với lần trước -> không cộng (counted = false); sang tháng mới -> đếm lại từ đầu.
export function addAzure(stored, batch, now = Date.now()) {
  const old = readStoredAzure(stored);
  if (!batch) return { azure: old, counted: false };
  if (old && old.last === batch.id) return { azure: old, counted: false };
  const month = azureMonth(now);
  const before = old && old.month === month ? old.chars : 0;
  return { azure: { month, chars: before + batch.chars, last: batch.id }, counted: true };
}

// Số ký tự tháng này của một dòng pos:<slug> (chuỗi JSON hoặc object; tháng khác / hỏng -> 0).
export function monthCharsOf(value, now = Date.now()) {
  let data = value;
  if (typeof value === "string") {
    try {
      data = JSON.parse(value);
    } catch {
      return 0;
    }
  }
  const azure = readStoredAzure(data?.azure);
  return azure && azure.month === azureMonth(now) ? azure.chars : 0;
}

// Tổng tháng này của mọi cuốn.
export const sumAzure = (values, now = Date.now()) => values.reduce((sum, v) => sum + monthCharsOf(v, now), 0);

// ---------- Trình duyệt: sổ tạm của một cuốn ----------
// sổ = { month, pending, batch }: pending = ký tự chưa gửi; batch = { id, chars } đang gửi (chưa chắc tới nơi).
// Ký tự tải về trong lúc đang gửi vào pending (không vào batch), nên không mất; gửi lại thì gửi đúng
// batch cũ cùng mã, máy chủ nhận ra và không cộng hai lần.

// Sổ đọc từ localStorage (hỏng/thiếu/tháng cũ -> sổ trống của tháng này; ký tự tháng trước bỏ, tháng đó đã qua).
export function freshTally(raw, now = Date.now()) {
  const month = azureMonth(now);
  let data = raw;
  if (typeof raw === "string") {
    try {
      data = JSON.parse(raw);
    } catch {
      data = null;
    }
  }
  if (!data || data.month !== month) return { month, pending: 0, batch: null };
  const pending = Number.isInteger(data.pending) && data.pending > 0 ? data.pending : 0;
  return { month, pending, batch: cleanAzureBatch(data.batch) };
}

// Cộng n ký tự vừa tải về.
export function tallyAdd(tally, n, now = Date.now()) {
  const t = freshTally(tally, now);
  return Number.isInteger(n) && n > 0 ? { ...t, pending: t.pending + n } : t;
}

// Lấy phần cần gửi: batch đang dở (gửi lại cùng mã), hoặc gom pending thành batch mới.
// Trả về { tally, batch } (batch = null nếu không có gì để gửi).
export function tallyNext(tally, makeId, now = Date.now()) {
  const t = freshTally(tally, now);
  if (t.batch) return { tally: t, batch: t.batch };
  if (t.pending <= 0) return { tally: t, batch: null };
  const chars = Math.min(t.pending, MAX_AZURE_DELTA);
  const batch = { id: makeId(), chars };
  return { tally: { ...t, pending: t.pending - chars, batch }, batch };
}

// Máy chủ đã nhận batch có mã id: bỏ nó khỏi sổ.
export function tallyDone(tally, id, now = Date.now()) {
  const t = freshTally(tally, now);
  return t.batch?.id === id ? { ...t, batch: null } : t;
}

// Ký tự chưa tới máy chủ (để cộng vào ước tính trên trang đọc).
export const tallyUnsent = (tally) => (tally?.pending ?? 0) + (tally?.batch?.chars ?? 0);

// Mã ngẫu nhiên cho một lần gửi.
export const newBatchId = () => Math.random().toString(36).slice(2, 10).padEnd(8, "0");

// ---------- Hiển thị ----------

// Cho mục "Dung lượng": { month, used, free, percent }.
export const readAzureUsage = (used, now = Date.now()) => ({
  month: azureMonth(now),
  used,
  free: AZURE_FREE,
  percent: Math.round((used / AZURE_FREE) * 1000) / 10,
});

// "2026-12" -> "12/2026"
export const monthLabel = (month) => `${month.slice(5)}/${month.slice(0, 4)}`;

// Dòng nhắc trên trang đọc khi đã dùng từ 80% (chưa tới -> ""). Sách tiếng Việt có giọng Google dự phòng.
export function azureWarning(used, lang) {
  if (!(used >= AZURE_FREE * WARN_RATIO)) return "";
  const left = AZURE_FREE - used;
  const leftText = left >= 1000 ? formatCount(Math.round(left / 1000) * 1000) : "chưa tới 1.000";
  const head = left > 0 ? `Azure sắp hết lượt tháng này (còn khoảng ${leftText} ký tự).` : "Azure có lẽ đã hết lượt tháng này.";
  return lang === "vi" ? `${head} Khi hết sẽ tự chuyển sang giọng Google.` : head;
}
