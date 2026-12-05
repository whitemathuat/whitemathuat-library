// Đếm chữ đã đọc bằng giọng Google (bước D), phần tính toán không đụng tới trang web (DOM).
// Dùng chung cho máy chủ (functions/api/google-tts.js), bài kiểm tra (tools/check_google_tts.js)
// và sau này bảng "đã dùng bao nhiêu" ở trang Cài đặt (bước D phần 2: dùng readGoogleUsage).
//
// Google tính tiền theo SỐ KÝ TỰ gửi đi mỗi tháng (kể cả dấu cách, xuống dòng; chữ có dấu vẫn là 1 ký tự).
// Mỗi loại giọng có phần miễn phí riêng mỗi tháng (bảng giá Google, xem 2026-12-06):
//   Chirp 3 HD: 1.000.000 ký tự; WaveNet: 4.000.000 ký tự (chung với giọng Standard, mình không dùng).
// Mình dừng ở 90% để không bao giờ bị tính tiền (chừa chỗ cho sai lệch nhỏ khi đếm).
//
// Sổ đếm nằm trong Cloudflare KV (kho VI_TRI), mỗi tháng một dòng:
//   khóa "dem:google:2026-12" -> { chirp: số ký tự, wavenet: số ký tự, at: lúc ghi (mili giây) }

export const GOOGLE_FREE = { chirp: 1_000_000, wavenet: 4_000_000 }; // ký tự miễn phí mỗi tháng
export const STOP_SHARE = 0.9; // dừng khi đã dùng tới 90%
export const GOOGLE_KINDS = Object.keys(GOOGLE_FREE);
export const KIND_NAMES = { chirp: "Chirp 3 HD", wavenet: "WaveNet" };

// Tháng tính tiền: Google tính theo giờ California (Mỹ), nên mình đổi tháng theo giờ UTC−8,
// không theo giờ Việt Nam. Ví dụ 07:00 sáng 1/12 giờ Việt Nam vẫn còn là tháng 11 bên Google.
// (Mùa hè California là UTC−7: lệch tối đa 1 giờ nghe, phần 10% chừa ra đủ bù.)
const PACIFIC_MS = 8 * 3600_000;
export const usageMonth = (now = Date.now()) => new Date(now - PACIFIC_MS).toISOString().slice(0, 7); // "2026-12"
export const googleUsageKey = (now = Date.now()) => `dem:google:${usageMonth(now)}`;

// Số ký tự Google tính cho một đoạn chữ (đếm theo ký tự, không theo byte).
export const billedChars = (text) => [...String(text ?? "")].length;

// Đọc dòng sổ đếm (chuỗi JSON từ KV, hoặc object; hỏng/trống -> toàn 0).
export function parseUsage(raw) {
  let data = raw;
  if (typeof raw === "string") {
    try {
      data = JSON.parse(raw);
    } catch {
      data = null;
    }
  }
  const usage = { chirp: 0, wavenet: 0, at: 0 };
  if (data && typeof data === "object") {
    for (const k of [...GOOGLE_KINDS, "at"]) if (Number.isFinite(data[k]) && data[k] > 0) usage[k] = Math.floor(data[k]);
  }
  return usage;
}

// Ngưỡng dừng của một loại giọng (ký tự).
export const stopAt = (kind) => Math.floor(GOOGLE_FREE[kind] * STOP_SHARE);

// Có phải từ chối không? Từ chối khi đã dùng + đoạn này chạm 90% phần miễn phí.
export const shouldRefuse = (usage, kind, chars) => !(kind in GOOGLE_FREE) || usage[kind] + chars >= stopAt(kind);

// Sổ đếm sau khi cộng thêm chars ký tự cho loại kind.
export const addUsage = (usage, kind, chars, now = Date.now()) => ({ ...usage, [kind]: usage[kind] + chars, at: now });

// Lời báo khi đã chạm 90%.
export const refuseMessage = (kind) =>
  `Giọng Google loại ${KIND_NAMES[kind] ?? kind} đã dùng 90% phần miễn phí tháng này, nghỉ tới tháng sau (để không bị tính tiền).`;

// Cho bảng ở trang Cài đặt (bước D phần 2): dòng sổ đếm (raw = chuỗi JSON từ KV hoặc null) ->
//   { month: "2026-12", at, kinds: [{ kind, name, used, free, stopAt, percent }] }
// percent = phần trăm đã dùng so với phần miễn phí (0–100+, làm tròn 1 chữ số).
export function readGoogleUsage(raw, now = Date.now()) {
  const usage = parseUsage(raw);
  return {
    month: usageMonth(now),
    at: usage.at,
    kinds: GOOGLE_KINDS.map((kind) => ({
      kind,
      name: KIND_NAMES[kind],
      used: usage[kind],
      free: GOOGLE_FREE[kind],
      stopAt: stopAt(kind),
      percent: Math.round((usage[kind] / GOOGLE_FREE[kind]) * 1000) / 10,
    })),
  };
}
