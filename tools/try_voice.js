// Thử giọng đọc THẬT với Azure (không nằm trong npm run check). Chạy: npm run try-voice
// Đọc khóa từ file .dev.vars ở thư mục dự án (file này bị Git bỏ qua, không bao giờ đưa lên GitHub):
//   AZURE_SPEECH_KEY=...
//   AZURE_SPEECH_REGION=southeastasia
//   GOOGLE_TTS_KEY=...            (không bắt buộc: có thì thử thêm giọng Google)
// Gọi đúng code của máy chủ (functions/api/voice.js), lưu một câu tiếng Việt ngắn thành MP3
// trong thư mục tạm của máy. Không bao giờ in khóa ra màn hình.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ROOT_DIR } from "./utils.js";
import { handleVoice } from "../functions/api/voice.js";

const VARS_FILE = path.join(ROOT_DIR, ".dev.vars");
const SAMPLE = "Xin chào. Đây là giọng đọc thử của trang Đang đọc, white đọc gây.";

// "TEN=giá trị" mỗi dòng (bỏ dòng trống, dòng # và dấu ngoặc kép bao quanh).
function readVars(text) {
  const vars = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && !line.trim().startsWith("#")) vars[m[1]] = m[2].replace(/^(["'])(.*)\1$/, "$2");
  }
  return vars;
}

if (!fs.existsSync(VARS_FILE)) {
  console.log("Chưa có file .dev.vars trong thư mục dự án, nên chưa thử được giọng thật.");
  console.log("Tạo file .dev.vars (Git bỏ qua file này) với 2 dòng:");
  console.log("  AZURE_SPEECH_KEY=<khóa Azure Speech>");
  console.log("  AZURE_SPEECH_REGION=<vùng của khóa, ví dụ southeastasia>");
  process.exit(1);
}

const vars = readVars(fs.readFileSync(VARS_FILE, "utf-8"));
const dir = path.join(os.tmpdir(), "white-doc-gay-voice");
let failed = false;

// Gọi máy chủ đọc câu mẫu bằng một giọng, lưu MP3 vào thư mục tạm. env = các biến cho máy chủ.
async function tryOne(name, voice, env, file) {
  const origin = "https://localhost";
  const request = new Request(`${origin}/api/voice`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: origin },
    body: JSON.stringify({ text: SAMPLE, voice }),
  });
  const res = await handleVoice(request, env);
  if (!res.ok) {
    const reply = await res.json().catch(() => ({}));
    console.log(`${name}: chưa được (${res.status}): ${reply.message ?? "lỗi lạ"}`);
    failed = true;
    return;
  }
  const bytes = Buffer.from(await res.arrayBuffer());
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, file), bytes);
  console.log(`${name}: được rồi! Đã lưu ${Math.round(bytes.length / 1024)} KB: ${path.join(dir, file)}`);
}

await tryOne("Azure", "vi-VN-HoaiMyNeural", vars, "thu-giong.mp3");

// Giọng Google: chỉ thử khi .dev.vars có dòng GOOGLE_TTS_KEY=... (không có thì bỏ qua, không báo lỗi).
// Máy chủ cần kho đếm chữ (KV VI_TRI): ở đây dùng một kho tạm trong bộ nhớ, nên câu thử (~70 ký tự)
// không được ghi vào sổ đếm thật trên Cloudflare (quá nhỏ so với phần miễn phí).
if (vars.GOOGLE_TTS_KEY) {
  const memory = new Map();
  const kv = { get: async (k) => memory.get(k) ?? null, put: async (k, val) => void memory.set(k, val) };
  await tryOne("Google", "vi-VN-Chirp3-HD-Aoede", { GOOGLE_TTS_KEY: vars.GOOGLE_TTS_KEY, VI_TRI: kv }, "thu-giong-google.mp3");
}
process.exit(failed ? 1 : 0);
