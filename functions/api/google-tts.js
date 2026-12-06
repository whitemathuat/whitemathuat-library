// Giọng Google Cloud Text-to-Speech (bước D): dự phòng khi Azure hết lượt, chỉ cho sách tiếng Việt.
// Được functions/api/voice.js gọi khi giọng chọn có provider "google" (js/voice-helpers.js).
// Không phải trang riêng: file này không có onRequest.
//
// Cần biến bí mật GOOGLE_TTS_KEY trên Cloudflare (khóa API của Google, không ghi trong code)
// và kho KV VI_TRI (để đếm chữ). Thiếu một trong hai -> không gọi Google (tránh mất tiền).
//
// Đếm chữ chặt chẽ (js/usage-helpers.js): TRƯỚC khi gọi Google, đọc sổ đếm của tháng; nếu
// đã dùng + đoạn này chạm 90% phần miễn phí -> từ chối. Nếu được, GHI TRƯỚC số chữ sắp dùng
// vào sổ (ghi không được -> từ chối), rồi mới gọi Google. Google lỗi -> trả lại số chữ chưa dùng.
// Nhờ "ghi trước", sổ đếm chỉ có thể đếm dư (an toàn), không đếm thiếu khi Google đã đọc.

import { UserError } from "./save-book.js";
import { billedChars, googleUsageKey, parseUsage, shouldRefuse, addUsage, refuseMessage } from "../../js/usage-helpers.js";
import { findVoice } from "../../js/voice-helpers.js";

const GOOGLE_URL = "https://texttospeech.googleapis.com/v1/text:synthesize";

// Google nhận tối đa 5000 BYTE chữ mỗi lần. Chữ Việt có dấu tốn 1–3 byte mỗi ký tự (ví dụ "ệ" = 3 byte),
// nên một khúc 1800 ký tự thường chỉ ~2500 byte, nhưng để chắc chắn: khúc nào quá MAX_BYTES thì
// máy chủ cắt thành vài mẩu (ở cuối câu / dấu cách), hỏi Google từng mẩu rồi nối các file MP3 lại.
// (Cắt ở máy chủ là cách đơn giản nhất: trình phát không cần biết gì, và MP3 nối liền vẫn phát được.)
export const MAX_BYTES = 4800;

const encoder = new TextEncoder();
export const byteLength = (text) => encoder.encode(text).length;

export function googleError(code, message, status) {
  const err = new UserError(message, status);
  err.code = code;
  return err;
}

// Cắt chữ thành các mẩu ≤ max byte, ưu tiên cắt ở cuối câu, rồi ở dấu cách.
export function splitBytes(text, max = MAX_BYTES) {
  const pieces = [];
  let rest = text;
  while (byteLength(rest) > max) {
    // Phần đầu dài nhất còn vừa max byte
    let bytes = 0;
    let end = 0;
    for (const ch of rest) {
      const size = byteLength(ch);
      if (bytes + size > max) break;
      bytes += size;
      end += ch.length;
    }
    const part = rest.slice(0, end);
    let cut = Math.max(...[". ", "! ", "? ", "… ", "\n"].map((m) => part.lastIndexOf(m) + m.trimEnd().length));
    if (cut < end * 0.4) cut = part.lastIndexOf(" ");
    if (cut < end * 0.4) cut = end; // không có chỗ nghỉ: cắt cứng
    pieces.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) pieces.push(rest);
  return pieces;
}

// Chữ base64 (Google gửi âm thanh kiểu này) -> các byte.
export const base64ToBytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

// Bỏ phần nhãn ID3 ở đầu file MP3 (nếu có) để nối các mẩu cho gọn.
function stripId3(bytes) {
  if (bytes.length < 10 || bytes[0] !== 0x49 || bytes[1] !== 0x44 || bytes[2] !== 0x33) return bytes; // "ID3"
  const size = ((bytes[6] & 0x7f) << 21) | ((bytes[7] & 0x7f) << 14) | ((bytes[8] & 0x7f) << 7) | (bytes[9] & 0x7f);
  return bytes.subarray(Math.min(10 + size, bytes.length));
}

// Nối nhiều file MP3 thành một (mẩu thứ 2 trở đi bỏ nhãn ID3).
export function joinMp3(parts) {
  const list = parts.map((p, n) => (n === 0 ? p : stripId3(p)));
  const out = new Uint8Array(list.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of list) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

// Mã lỗi của Google -> lời dễ hiểu (không bao giờ đưa nguyên lời Google ra, phòng lộ thông tin).
function mapGoogleError(status, detail) {
  if (status === 429) return googleError("quota", "Máy đọc Google đang bận (gọi dồn dập quá), thử lại sau ít phút.", 429);
  if (status === 401 || status === 403 || (status === 400 && /api key/i.test(detail))) {
    return googleError("key", "Khóa Google không dùng được (sai khóa GOOGLE_TTS_KEY, chưa bật Text-to-Speech API, chưa gắn thanh toán, hoặc khóa bị giới hạn sai).", 502);
  }
  return googleError("google", `Máy đọc Google đang lỗi (mã ${status}), thử lại sau.`, 502);
}

// Hỏi Google đọc MỘT mẩu chữ -> các byte MP3.
// pitch = cao độ (nửa cung, Google nhận -20..20); 0 thì không gửi (Chirp 3 HD không nhận pitch).
async function synthesize(text, voiceId, key, fetchFn, pitch = 0) {
  const languageCode = voiceId.split("-").slice(0, 2).join("-"); // "vi-VN-Wavenet-A" -> "vi-VN"
  let res;
  try {
    res = await fetchFn(GOOGLE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ input: { text }, voice: { languageCode, name: voiceId }, audioConfig: { audioEncoding: "MP3", ...(pitch ? { pitch } : {}) } }),
    });
  } catch {
    throw googleError("google", "Không gọi được máy đọc Google, thử lại sau.", 502);
  }
  if (!res.ok) {
    const reply = await res.json().catch(() => ({}));
    throw mapGoogleError(res.status, String(reply?.error?.message ?? ""));
  }
  const reply = await res.json().catch(() => null);
  if (typeof reply?.audioContent !== "string" || !reply.audioContent) throw googleError("google", "Google trả về âm thanh trống, thử lại sau.", 502);
  return base64ToBytes(reply.audioContent);
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// Ghi sổ đếm; KV chỉ cho ghi cùng một khóa ~1 lần/giây, nên lỗi thì đợi chút rồi thử lại một lần.
async function writeUsage(kv, key, usage, sleep) {
  try {
    await kv.put(key, JSON.stringify(usage));
  } catch {
    await sleep(1100);
    await kv.put(key, JSON.stringify(usage));
  }
}

// Phần chính: { text, voice, pitch } đã kiểm tra (functions/api/voice.js) -> Response audio/mpeg.
// opts.now = giờ hiện tại, opts.sleep = hàm chờ (bài kiểm tra thay bằng chờ giả cho nhanh).
export async function speakGoogle({ text, voice, pitch = 0 }, env, fetchFn = fetch, { now = Date.now(), sleep = pause } = {}) {
  const kind = findVoice(voice)?.kind;
  const key = String(env.GOOGLE_TTS_KEY ?? "").trim();
  if (!key) throw googleError("setup", "Giọng Google chưa được cài: chưa đặt khóa GOOGLE_TTS_KEY trên Cloudflare.", 503);
  const kv = env.VI_TRI;
  if (!kv) throw googleError("setup", "Chưa gắn kho VI_TRI nên không đếm được chữ: không dùng giọng Google (để không bị tính tiền).", 503);

  const pieces = splitBytes(text);
  const chars = pieces.reduce((sum, p) => sum + billedChars(p), 0); // đúng số chữ thật sự gửi Google
  const usageKey = googleUsageKey(now);

  // 1. Đọc sổ đếm, quá 90% thì thôi
  let usage;
  try {
    usage = parseUsage(await kv.get(usageKey));
  } catch {
    throw googleError("count", "Không đọc được sổ đếm chữ của giọng Google, nên tạm không dùng (để không bị tính tiền). Thử lại sau.", 503);
  }
  if (shouldRefuse(usage, kind, chars)) throw googleError("quota", refuseMessage(kind), 429);

  // 2. Ghi trước số chữ sắp dùng
  try {
    await writeUsage(kv, usageKey, addUsage(usage, kind, chars, now), sleep);
  } catch {
    throw googleError("count", "Không ghi được sổ đếm chữ của giọng Google, nên tạm không dùng (để không bị tính tiền). Thử lại sau.", 503);
  }

  // 3. Hỏi Google từng mẩu; lỗi giữa chừng -> trả lại số chữ của các mẩu chưa đọc (cố gắng, không chắc được)
  const parts = [];
  for (let n = 0; n < pieces.length; n++) {
    try {
      parts.push(await synthesize(pieces[n], voice, key, fetchFn, pitch));
    } catch (e) {
      const unused = pieces.slice(n).reduce((sum, p) => sum + billedChars(p), 0);
      try {
        const latest = parseUsage(await kv.get(usageKey));
        await writeUsage(kv, usageKey, addUsage(latest, kind, -Math.min(unused, latest[kind]), now), sleep);
      } catch {
        // không trả lại được: sổ đếm dư một chút, vẫn an toàn
      }
      throw e;
    }
  }
  return new Response(joinMp3(parts), { status: 200, headers: { "Content-Type": "audio/mpeg", "Cache-Control": "no-store" } });
}
