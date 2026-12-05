// Giọng đọc cho trang "Đang đọc" (bước B): nhận một khúc chữ, hỏi Azure Speech (dịch vụ chính thức
// của Microsoft, gói miễn phí F0 ~500.000 ký tự/tháng) rồi chuyển thẳng file MP3 về trình duyệt.
// Không lưu gì trên máy chủ.
//
//   POST /api/voice  { text: "chữ cần đọc", voice: "vi-VN-HoaiMyNeural" }  -> âm thanh audio/mpeg
//   Lỗi -> JSON { ok: false, code, message }, code: "setup" (chưa đặt khóa), "quota" (hết lượt),
//          "key" (khóa sai), "azure" (Azure lỗi), "input" (dữ liệu sai).
//
// Cần 2 biến bí mật trên Cloudflare (không ghi trong code): AZURE_SPEECH_KEY và AZURE_SPEECH_REGION
// (vùng của khóa, ví dụ "southeastasia"). Nằm sau cổng mật khẩu (functions/_middleware.js).

import { UserError, json, readJsonBody } from "./save-book.js";
import { MAX_TEXT, buildSsml, cleanText, findVoice } from "../../js/voice-helpers.js";

const OUTPUT_FORMAT = "audio-24khz-48kbitrate-mono-mp3";

// Lỗi có mã để trang biết hiện lời nào.
function voiceError(code, message, status) {
  const err = new UserError(message, status);
  err.code = code;
  return err;
}

// Kiểm tra dữ liệu gửi lên -> { text, voice }.
export function readVoiceBody(body) {
  const voice = findVoice(body?.voice);
  if (!voice) throw voiceError("input", "Giọng đọc không có trong danh sách", 400);
  const text = cleanText(body?.text);
  if (!text) throw voiceError("input", "Thiếu chữ để đọc", 400);
  if (text.length > MAX_TEXT) throw voiceError("input", `Đoạn chữ quá dài (tối đa ${MAX_TEXT} ký tự mỗi lần)`, 400);
  return { text, voice: voice.id };
}

// Mã lỗi của Azure -> lời dễ hiểu.
function azureError(status) {
  if (status === 429) return voiceError("quota", "Hết lượt đọc miễn phí của tháng này (hoặc vừa đọc dồn dập quá). Thử lại sau ít phút, hoặc đợi sang tháng.", 429);
  if (status === 401 || status === 403) return voiceError("key", "Khóa Azure không dùng được (sai khóa hoặc sai vùng AZURE_SPEECH_REGION).", 502);
  return voiceError("azure", `Máy đọc Azure đang lỗi (mã ${status}), thử lại sau.`, 502);
}

// Phần chính, tách riêng để tools/check_voice.js thử được với Azure giả.
export async function handleVoice(request, env, fetchFn = fetch) {
  try {
    if (request.method !== "POST") throw voiceError("input", "Cách gọi không được hỗ trợ", 405);
    const url = new URL(request.url);
    const body = await readJsonBody(request, url); // chặn trang lạ + chỉ nhận JSON (giống Lưu sách)
    const key = String(env.AZURE_SPEECH_KEY ?? "").trim();
    const region = String(env.AZURE_SPEECH_REGION ?? "").trim().toLowerCase();
    if (!key || !region) {
      throw voiceError("setup", "Giọng đọc chưa được cài: chưa đặt khóa AZURE_SPEECH_KEY và AZURE_SPEECH_REGION trên Cloudflare.", 503);
    }
    if (!/^[a-z0-9]+$/.test(region)) throw voiceError("setup", "AZURE_SPEECH_REGION viết sai (ví dụ đúng: southeastasia).", 503);
    const { text, voice } = readVoiceBody(body);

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
        body: buildSsml(text, voice),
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
