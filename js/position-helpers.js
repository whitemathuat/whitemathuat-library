// Chỗ đang nghe của mỗi sách "Đang đọc" (bước C), phần tính toán không đụng tới trang web (DOM):
// dùng chung cho trình duyệt (js/listen-position.js), máy chủ (functions/api/position.js)
// và tools/check_position.js.
// Một chỗ nghe = { chapter, para, voice?, rate?, at } (chương và đoạn đếm từ 0, at = lúc lưu, mili giây).
import { findVoice, isVieneuVoice, isSpeed } from "./voice-helpers.js";

export const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const MAX_CHAPTER = 9999;
export const MAX_PARA = 99999;
export const SERVER_EVERY_MS = 60_000; // đang nghe: gửi lên máy chủ nhiều nhất 1 lần/phút (KV miễn phí: 1000 lần ghi/ngày)
const FUTURE_SLACK_MS = 10 * 60_000; // đồng hồ máy chênh tối đa 10 phút

const isIndex = (n, max) => Number.isInteger(n) && n >= 0 && n <= max;

// Kiểm tra + làm sạch một chỗ nghe; sai -> null. now = giờ hiện tại (để chặn ngày ở tương lai).
export function cleanPosition(raw, now = Date.now()) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const { chapter, para, voice, rate, at } = raw;
  if (!isIndex(chapter, MAX_CHAPTER) || !isIndex(para, MAX_PARA)) return null;
  if (!Number.isInteger(at) || at <= 0 || at > now + FUTURE_SLACK_MS) return null;
  if (voice != null && !findVoice(voice) && !isVieneuVoice(voice)) return null; // giọng VieNeu: "vieneu:<giọng>"
  if (rate != null && !isSpeed(rate)) return null;
  const pos = { chapter, para };
  if (voice != null) pos.voice = voice;
  if (rate != null) pos.rate = rate;
  pos.at = at;
  return pos;
}

// Chọn chỗ nghe mới hơn (theo at). Bằng nhau -> giữ a (chỗ trong máy này).
export function newerPosition(a, b) {
  if (!a) return b ?? null;
  if (!b) return a;
  return b.at > a.at ? b : a;
}

// Hai chỗ nghe cùng một vị trí (không tính lúc lưu)?
export const samePlace = (a, b) => Boolean(a && b) && a.chapter === b.chapter && a.para === b.para && a.voice === b.voice && a.rate === b.rate;

// Có nên gửi lên máy chủ bây giờ không? force = dừng, đổi chương, rời trang (gửi ngay nếu chỗ đã đổi);
// đang nghe bình thường thì chỉ gửi khi đã qua SERVER_EVERY_MS kể từ lần gửi trước.
// unsent = còn ký tự Azure chưa báo (bước D): khi force thì gửi cả lúc chỗ không đổi.
export function shouldSend({ pos, lastSent, lastSentAt, now, force, unsent = false }) {
  if (!pos) return false;
  if (samePlace(pos, lastSent)) return Boolean(force && unsent);
  return force || now - lastSentAt >= SERVER_EVERY_MS;
}

// Dòng nhắc "Nghe tiếp từ ..." (chương đếm từ 1 cho người đọc). here = chương đang hiện trên trang.
export function resumeLabel(pos, here) {
  if (!pos) return "";
  if (pos.chapter === here) return pos.para > 0 ? `Nghe tiếp từ đoạn ${pos.para + 1}` : "";
  return pos.para > 0 ? `Nghe tiếp từ chương ${pos.chapter + 1}, đoạn ${pos.para + 1}` : `Nghe tiếp từ chương ${pos.chapter + 1}`;
}

// Chỗ nghe kiểu cũ (bước A/B chỉ nhớ số chương trong localStorage "dang-doc:<slug>") -> chỗ nghe mới, at = 0.
export function fromOldChapter(text) {
  const n = Number(text);
  return text != null && text !== "" && isIndex(n, MAX_CHAPTER) ? { chapter: n, para: 0, at: 0 } : null;
}

// Đồng hồ ước chừng của một chương cho màn hình khóa (~15 ký tự mỗi giây ở tốc độ 1×, như minutesLeft):
// trả về { duration, position } tính bằng giây; position = đầu đoạn para.
export function chapterClock(paragraphs, para) {
  let before = 0;
  let total = 0;
  paragraphs.forEach((p, i) => {
    if (i < para) before += p.text.length;
    total += p.text.length;
  });
  const duration = Math.max(1, total / 15);
  return { duration, position: Math.min(before / 15, duration) };
}

// Giây trên thanh màn hình khóa -> đoạn ở đó (để kéo thanh tới đâu thì nghe từ đoạn đó).
export function paraAtSecond(paragraphs, seconds) {
  let chars = 0;
  for (let i = 0; i < paragraphs.length; i++) {
    chars += paragraphs[i].text.length;
    if (chars / 15 > seconds) return i;
  }
  return Math.max(paragraphs.length - 1, 0);
}
