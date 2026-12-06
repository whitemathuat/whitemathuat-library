// Dung lượng (mục "Dung lượng" ở trang Cài đặt + kho EPUB trên Cloudflare R2), phần tính toán
// không đụng tới trang web (DOM): dùng chung cho trình duyệt (js/storage-panel.js, trang đọc),
// máy chủ (functions/api/upload-epub.js, storage.js) và tools/check_storage.js.

// Kho R2 miễn phí 10 GB. Tới 9 GB thì máy chủ không nhận EPUB mới nữa, để không bao giờ bị tính tiền.
export const R2_FREE_BYTES = 10e9;
export const R2_STOP_BYTES = 9e9;
// Kho GitHub: GitHub khuyên giữ dưới khoảng 1 GB (không tính tiền, nhưng kho to sẽ chậm).
export const GITHUB_SOFT_BYTES = 1e9;
// Cloudflare Pages (bản miễn phí): tối đa 20.000 file, mỗi file dưới 25 MiB.
export const PAGES_MAX_FILES = 20000;
export const PAGES_MAX_FILE_BYTES = 25 * 1024 * 1024;
// Đầy hơn mức này thì thanh chuyển màu cam để nhắc.
export const WARN_RATIO = 0.8;

// Tên file EPUB trong kho R2: mỗi nhánh một ngăn riêng, để bản thử dev không lẫn với sách thật.
export const epubKey = (branch, slug) => `${branch}/${slug}.epub`;

// 934565 -> "0,9 MB"; 1.5e9 -> "1,5 GB"; 0 -> "0 MB" (dấu phẩy kiểu Việt)
export function formatBytes(bytes) {
  const n = Math.max(0, Number(bytes) || 0);
  if (n >= 1e9) return `${(n / 1e9).toFixed(n >= 1e10 ? 0 : 1).replace(".", ",").replace(/,0$/, "")} GB`;
  if (n >= 1e5 || n === 0) return `${(n / 1e6).toFixed(1).replace(".", ",").replace(/,0$/, "")} MB`;
  return `${Math.max(1, Math.round(n / 1e3))} KB`;
}

// 12345 -> "12.345" (dấu chấm ngăn nghìn kiểu Việt)
export const formatCount = (n) => String(Math.max(0, Math.round(Number(n) || 0))).replace(/\B(?=(\d{3})+(?!\d))/g, ".");

// Một thanh: đã dùng bao nhiêu phần (0–1) và có cần nhắc không.
export function meter(used, limit) {
  const ratio = limit > 0 ? Math.min(1, Math.max(0, used / limit)) : 0;
  return { ratio, percent: Math.round(ratio * 100), warn: ratio >= WARN_RATIO };
}

// Câu hỏi lại trước khi xóa một cuốn khỏi kệ "Đang đọc".
// Sách cất trên GitHub (tải lên trước khi có R2): xóa không làm kho nhẹ đi, nên nói rõ.
export function removeQuestion(book) {
  const size = book.size > 0 ? ` (${formatBytes(book.size)})` : "";
  const base = `Xóa hẳn “${book.title}”${size} khỏi kệ? Mất cả file EPUB.`;
  return book.storage === "r2" ? base : `${base} Sách này cất trên GitHub nên kho không nhẹ đi.`;
}

// Câu trả lời của /api/storage -> các dòng của mục "Dung lượng" ở trang Cài đặt:
// [{ title, value, meter: { ratio, percent, warn } | null, hint }]. Phần nào lỗi thì hiện lời giải thích.
export function storageRows(data) {
  const rows = [];
  const add = (title, part, ok, fallbackHint) => {
    if (!part || part.error) rows.push({ title, value: "—", meter: null, hint: part?.error ?? fallbackHint });
    else rows.push({ title, ...ok(part) });
  };
  // Kho R2 = sách EPUB + giọng đọc VieNeu đọc sẵn (DECISIONS 42): một dòng tổng có thanh, rồi hai phần của nó.
  add("Kho R2 · tổng", data.r2, (p) => ({
    value: `${formatBytes(p.bytes)} / ${formatBytes(R2_FREE_BYTES)}`,
    meter: meter(p.bytes, R2_FREE_BYTES),
    hint: `Sách EPUB và giọng đọc VieNeu (hai dòng dưới). Xóa là kho nhẹ đi ngay. Tới ${formatBytes(R2_STOP_BYTES)} thì ngừng nhận sách mới để không bị tính tiền.`,
  }), "Chưa đọc được kho R2.");
  if (data.r2 && !data.r2.error) {
    const audio = Number(data.r2.audioBytes) || 0;
    rows.push({ title: "Sách EPUB", value: formatBytes(data.r2.bytes - audio), meter: null, hint: `${formatCount(data.r2.books)} cuốn trên kệ.` });
    rows.push({
      title: "Giọng đọc VieNeu",
      value: formatBytes(audio),
      meter: null,
      hint: audio
        ? `MP3 đọc sẵn của ${formatCount(data.r2.audioBooks)} cuốn (khoảng 22 MB mỗi giờ nghe). Bỏ bớt: trang đọc → “Xóa giọng đọc”.`
        : "Chưa có cuốn nào có giọng đọc sẵn.",
    });
  }
  add("Kho GitHub", data.github, (p) => ({
    value: `${formatBytes(p.bytes)} / ${formatBytes(GITHUB_SOFT_BYTES)}`,
    meter: meter(p.bytes, GITHUB_SOFT_BYTES),
    hint: "Ghi chú, bìa, review và trang web. Tính cả bản cũ đã xóa, nên số này chỉ tăng. Miễn phí; nên giữ dưới 1 GB.",
  }), "Chưa đọc được kho GitHub.");
  add("Website · Cloudflare", data.github, (p) => ({
    value: `${formatCount(p.files)} / ${formatCount(PAGES_MAX_FILES)} file`,
    meter: meter(p.files, PAGES_MAX_FILES),
    hint: p.biggest
      ? `File nặng nhất: ${p.biggest.path} (${formatBytes(p.biggest.bytes)}; mỗi file tối đa 25 MB).`
      : "Miễn phí tới 20.000 file.",
  }), "Chưa đọc được danh sách file.");
  add("Nhớ chỗ nghe · KV", data.kv, (p) => ({
    value: `${formatCount(p.positions)} cuốn`,
    meter: null,
    hint: "Mỗi cuốn chỉ vài chục chữ. Miễn phí, rất dư.",
  }), "Chưa đọc được kho nhớ chỗ nghe.");
  // Giọng đọc (bước D): free = phần miễn phí mỗi tháng, tự về 0 đầu tháng.
  const AZURE_FREE = 500_000; // = js/azure-usage.js (không nhập file đó để trang nào cũng dùng được file này)
  const monthText = (month) => (month ? `tháng ${month.slice(5)}/${month.slice(0, 4)}` : "tháng này");
  add("Giọng đọc · Azure", data.azure, (p) => ({
    value: `khoảng ${formatCount(p.used)} / ${formatCount(AZURE_FREE)} ký tự`,
    meter: meter(p.used, AZURE_FREE),
    hint: `Số ước chừng của ${monthText(p.month)} (giờ quốc tế UTC), tự về 0 đầu tháng sau. Máy đếm chữ đã đọc bằng giọng Azure, gửi kèm lúc nhớ chỗ nghe nên có thể chậm vài phút.`,
  }), "Chưa đếm được lượt Azure.");
  for (const k of data.google?.kinds ?? []) {
    rows.push({
      title: `Giọng Google · ${k.name}`,
      value: `${formatCount(k.used)} / ${formatCount(k.free)} ký tự`,
      meter: meter(k.used, k.free),
      hint: `Đếm chính xác, ${monthText(data.google.month)} (giờ California), tự về 0 đầu tháng sau. Dừng ở 90% (${formatCount(k.stopAt)} ký tự) để không bị tính tiền.`,
    });
  }
  if (!data.google || data.google.error) {
    rows.push({ title: "Giọng Google", value: "—", meter: null, hint: data.google?.error ?? "Chưa đếm được lượt Google." });
  }
  return rows;
}
