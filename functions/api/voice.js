// Giọng đọc cho trang "Đang đọc" (bước B): nhận một khúc chữ, hỏi Azure Speech (dịch vụ chính thức
// của Microsoft, gói miễn phí F0 ~500.000 ký tự/tháng) rồi chuyển thẳng file MP3 về trình duyệt.
// Giọng Google (bước D, provider "google" trong js/voice-helpers.js) đi qua functions/api/google-tts.js
// (có đếm chữ, dừng ở 90% phần miễn phí). Không lưu âm thanh trên máy chủ.
//
//   POST /api/voice  { text: "chữ cần đọc", voice: "vi-VN-HoaiMyNeural", pitch?: -3..3 }  -> âm thanh audio/mpeg
//   (pitch = cao độ theo nửa cung, chỉ giọng Azure / Google WaveNet; giọng khác bỏ qua)
//   Lỗi -> JSON { ok: false, code, message }, code: "setup" (chưa đặt khóa), "quota" (hết lượt),
//          "key" (khóa sai), "azure" (Azure lỗi), "input" (dữ liệu sai);
//          riêng Google thêm "google" (Google lỗi) và "count" (không đọc/ghi được sổ đếm chữ).
//
// Cần 2 biến bí mật trên Cloudflare (không ghi trong code): AZURE_SPEECH_KEY và AZURE_SPEECH_REGION
// (vùng của khóa, ví dụ "southeastasia"); giọng Google cần GOOGLE_TTS_KEY + kho KV VI_TRI. Nằm sau cổng mật khẩu (functions/_middleware.js).

import { UserError, json, readJsonBody } from "./save-book.js";
import { MAX_TEXT, buildSsml, canPitch, cleanText, findVoice, isPitch } from "../../js/voice-helpers.js";
import { speakGoogle } from "./google-tts.js";

const OUTPUT_FORMAT = "audio-24khz-48kbitrate-mono-mp3";

// Lỗi có mã để trang biết hiện lời nào.
function voiceError(code, message, status) {
  const err = new UserError(message, status);
  err.code = code;
  return err;
}

// Kiểm tra dữ liệu gửi lên -> { text, voice, pitch }.
export function readVoiceBody(body) {
  const voice = findVoice(body?.voice);
  if (!voice) throw voiceError("input", "Giọng đọc không có trong danh sách", 400);
  const text = cleanText(body?.text);
  if (!text) throw voiceError("input", "Thiếu chữ để đọc", 400);
  if (text.length > MAX_TEXT) throw voiceError("input", `Đoạn chữ quá dài (tối đa ${MAX_TEXT} ký tự mỗi lần)`, 400);
  const pitch = body?.pitch ?? 0;
  if (!isPitch(pitch)) throw voiceError("input", "Cao độ giọng không hợp lệ", 400);
  return { text, voice: voice.id, pitch: canPitch(voice.id) ? pitch : 0 };
}

// Mã lỗi của Azure -> lời dễ hiểu.
function azureError(status) {
  if (status === 429) return voiceError("quota", "Hết lượt đọc miễn phí của tháng này (hoặc vừa đọc dồn dập quá). Thử lại sau ít phút, hoặc đợi sang tháng.", 429);
  if (status === 401 || status === 403) return voiceError("key", "Khóa Azure không dùng được (sai khóa hoặc sai vùng AZURE_SPEECH_REGION).", 502);
  return voiceError("azure", `Máy đọc Azure đang lỗi (mã ${status}), thử lại sau.`, 502);
}

// Phần chính, tách riêng để tools/check_voice.js và tools/check_google_tts.js thử được với Azure/Google giả.
// opts (chỉ cho Google): { now, sleep } xem functions/api/google-tts.js.
export async function handleVoice(request, env, fetchFn = fetch, opts = {}) {
  try {
    if (request.method !== "POST") throw voiceError("input", "Cách gọi không được hỗ trợ", 405);
    const url = new URL(request.url);
    const body = await readJsonBody(request, url); // chặn trang lạ + chỉ nhận JSON (giống Lưu sách)
    // Giọng Google: đi đường riêng (khóa riêng, có đếm chữ)
    if (findVoice(body?.voice)?.provider === "google") return await speakGoogle(readVoiceBody(body), env, fetchFn, opts);
    const key = String(env.AZURE_SPEECH_KEY ?? "").trim();
    const region = String(env.AZURE_SPEECH_REGION ?? "").trim().toLowerCase();
    if (!key || !region) {
      throw voiceError("setup", "Giọng đọc chưa được cài: chưa đặt khóa AZURE_SPEECH_KEY và AZURE_SPEECH_REGION trên Cloudflare.", 503);
    }
    if (!/^[a-z0-9]+$/.test(region)) throw voiceError("setup", "AZURE_SPEECH_REGION viết sai (ví dụ đúng: southeastasia).", 503);
    const { text, voice, pitch } = readVoiceBody(body);

    let res;
    try {
      res = await fetchFn(`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
        method: "POST",
        headers: {
          "Ocp-Apim-Subscription-Key": key,
          "Content-Type": "application/ssml+xml",
          "X-Microsoft-OutputFormat": OUTPUT_FORMAT,
          "User-Agent": "reading-library-site",
        },
        body: buildSsml(text, voice, pitch),
      });
    } catch {
      throw voiceError("azure", "Không gọi được máy đọc Azure, thử lại sau.", 502);
    }
    if (!res.ok) throw azureError(res.status);
    // Chuyển thẳng dòng âm thanh về trình duyệt, không giữ lại
    return new Response(res.body, { status: 200, headers: { "Content-Type": "audio/mpeg", "Cache-Control": "no-store" } });
  } catch (e) {
    if (e instanceof UserError) return json({ ok: false, code: e.code ?? "input", message: e.message }, e.status);
    return json({ ok: false, code: "azure", message: "Lỗi không mong đợi của giọng đọc" }, 500);
  }
}

export const onRequest = (context) => handleVoice(context.request, context.env);
