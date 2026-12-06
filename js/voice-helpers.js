// Phần tính toán của giọng đọc ("Đang đọc", bước B), không đụng tới trang web (DOM).
// Dùng chung ở 3 chỗ: máy chủ (functions/api/voice.js), trình phát (js/voice-player.js)
// và bài kiểm tra (tools/check_voice.js).
//
// Cách chia chữ: mỗi lần hỏi Azure là một "khúc" gồm một hoặc vài đoạn văn liền nhau
// (đoạn quá dài thì cắt ở cuối câu). Nhờ khúc bám theo đoạn văn, trang biết chắc
// đang đọc đoạn nào; trong một khúc nhiều đoạn thì ước theo tỉ lệ số chữ.

// Các giọng được phép. provider = nơi đọc: "azure" (Azure Speech, giọng "Neural" chính thức)
// hoặc "google" (Google Cloud Text-to-Speech, chỉ cho sách tiếng Việt, bước D).
// gender = "f" (nữ) / "m" (nam): dùng để chọn giọng Google dự phòng cùng giới khi Azure hết lượt.
// kind (chỉ Google) = loại giọng, mỗi loại có phần miễn phí riêng (js/usage-helpers.js).
// speak = giọng "đa ngôn ngữ" (gốc tiếng Anh) được bảo đọc bằng thứ tiếng này (hơi lơ lớ).
export const VOICES = [
  { id: "vi-VN-HoaiMyNeural", provider: "azure", lang: "vi", gender: "f", label: "HoàiMy · nữ" },
  { id: "vi-VN-NamMinhNeural", provider: "azure", lang: "vi", gender: "m", label: "NamMinh · nam" },
  { id: "en-US-EmmaMultilingualNeural", provider: "azure", lang: "vi", gender: "f", speak: "vi-VN", label: "Emma · nữ (giọng Tây)" },
  { id: "en-US-EvelynMultilingualNeural", provider: "azure", lang: "vi", gender: "f", speak: "vi-VN", label: "Evelyn · nữ (giọng Tây)" },
  { id: "vi-VN-Chirp3-HD-Aoede", provider: "google", kind: "chirp", lang: "vi", gender: "f", label: "Aoede · nữ (Google)" },
  { id: "vi-VN-Chirp3-HD-Callirrhoe", provider: "google", kind: "chirp", lang: "vi", gender: "f", label: "Callirrhoe · nữ (Google)" },
  { id: "vi-VN-Chirp3-HD-Leda", provider: "google", kind: "chirp", lang: "vi", gender: "f", label: "Leda · nữ (Google)" },
  { id: "vi-VN-Chirp3-HD-Vindemiatrix", provider: "google", kind: "chirp", lang: "vi", gender: "f", label: "Vindemiatrix · nữ (Google)" },
  { id: "vi-VN-Chirp3-HD-Charon", provider: "google", kind: "chirp", lang: "vi", gender: "m", label: "Charon · nam (Google)" },
  { id: "vi-VN-Wavenet-A", provider: "google", kind: "wavenet", lang: "vi", gender: "f", label: "WaveNet A · nữ (Google)" },
  { id: "vi-VN-Wavenet-B", provider: "google", kind: "wavenet", lang: "vi", gender: "m", label: "WaveNet B · nam (Google)" },
  { id: "en-US-AvaNeural", provider: "azure", lang: "en", gender: "f", label: "Ava · nữ" },
  { id: "en-US-AndrewNeural", provider: "azure", lang: "en", gender: "m", label: "Andrew · nam" },
  { id: "zh-CN-XiaoxiaoNeural", provider: "azure", lang: "zh", gender: "f", label: "Xiaoxiao · nữ" },
  { id: "zh-CN-YunxiNeural", provider: "azure", lang: "zh", gender: "m", label: "Yunxi · nam" },
];

// Giọng hợp với ngôn ngữ của sách (lạ -> tiếng Việt).
export function voicesFor(lang) {
  const list = VOICES.filter((v) => v.lang === lang);
  return list.length ? list : VOICES.filter((v) => v.lang === "vi");
}

export const findVoice = (id) => VOICES.find((v) => v.id === id) ?? null;

// Giọng VieNeu "đọc sẵn" (DECISIONS 41): không nằm trong VOICES vì mỗi cuốn có giọng riêng
// (manifest.json trong R2). Mã giọng trên trang = "vieneu:<tên giọng không dấu>", ví dụ "vieneu:ngoc-huyen".
export const VIENEU_PREFIX = "vieneu:";
export const isVieneuVoice = (id) => /^vieneu:[a-z0-9]+(-[a-z0-9]+)*$/.test(String(id ?? ""));
// Tên giọng đứng trước (như "HoàiMy · nữ"): trên điện thoại nút giọng hẹp, chữ bị cắt vẫn đọc được tên.
export const vieneuLabel = (name) => `${name} · VieNeu (đọc sẵn)`;
// Tên ngắn của một giọng để viết trong câu nhắc: "HoàiMy · nữ" -> "HoàiMy"
export const shortVoiceName = (id) => (findVoice(id)?.label ?? String(id ?? "")).split(" · ")[0];

// Giọng Google dự phòng cho một giọng Azure (cùng ngôn ngữ, cùng giới; Chirp 3 HD trước, rồi WaveNet).
// Chỉ sách tiếng Việt có giọng Google; giọng khác (hoặc chính giọng Google) -> danh sách rỗng.
// Mỗi loại chỉ lấy giọng đầu tiên: các giọng cùng loại chung một phần miễn phí, hết là hết cả loại.
export function backupVoices(id) {
  const v = findVoice(id);
  if (!v || v.provider !== "azure") return [];
  const kinds = new Set();
  return VOICES.filter((g) => g.provider === "google" && g.lang === v.lang && g.gender === v.gender)
    .filter((g) => !kinds.has(g.kind) && kinds.add(g.kind))
    .map((g) => g.id);
}

// Tốc độ nghe (đổi bằng audio.playbackRate trên máy, không phải hỏi lại Azure).
// Chỉnh bằng nút − / + (mỗi bước 0.05, từ 0.5× đến 2.5×) hoặc các nút nhanh SPEED_PRESETS.
export const SPEED_MIN = 0.5;
export const SPEED_MAX = 2.5;
export const SPEED_STEP = 0.05;
export const SPEED_PRESETS = [0.9, 1, 1.1, 1.2, 1.5];
const hundredths = (rate) => Math.round(rate * 100); // 1.1 -> 110 (tránh sai số kiểu 1.1*100 = 110.00000000000001)
// Tốc độ hợp lệ: trong khoảng và đúng nấc 0.05 (1.15 được, 1.13 không).
export const isSpeed = (rate) =>
  typeof rate === "number" && Number.isFinite(rate) && rate >= SPEED_MIN - 1e-9 && rate <= SPEED_MAX + 1e-9 &&
  Math.abs(rate * 100 - hundredths(rate)) < 1e-6 && hundredths(rate) % 5 === 0;
// Một bước lên (dir = 1) hoặc xuống (dir = -1), không vượt khoảng cho phép.
export const stepSpeed = (rate, dir) => {
  const next = (hundredths(rate) + dir * 5) / 100;
  return Math.min(SPEED_MAX, Math.max(SPEED_MIN, next));
};
// Chữ hiện trên nút: 1 -> "1.0×", 1.1 -> "1.1×", 1.15 -> "1.15×".
export const speedLabel = (rate) => `${rate.toFixed(hundredths(rate) % 10 ? 2 : 1)}×`;

// Cao độ giọng (giọng cao hơn / trầm hơn, DECISIONS 47): số nguyên từ PITCH_MIN đến PITCH_MAX,
// mỗi nấc = 1 nửa cung (semitone). Chỉ giọng Azure và Google WaveNet đổi được; Google Chirp 3 HD
// và VieNeu đọc sẵn thì không. Nhớ riêng từng giọng trong trình duyệt ("dang-doc:pitch:<giọng>").
export const PITCH_MIN = -3;
export const PITCH_MAX = 3;
export const isPitch = (p) => Number.isInteger(p) && p >= PITCH_MIN && p <= PITCH_MAX;
export const canPitch = (id) => { const v = findVoice(id); return Boolean(v) && (v.provider === "azure" || v.kind === "wavenet"); };
// Chữ hiện trong ô: 0 -> "0", 2 -> "+2", -2 -> "−2"
export const pitchLabel = (p) => (p > 0 ? `+${p}` : p < 0 ? `−${-p}` : "0");

// Giới hạn chữ: máy chủ nhận tối đa MAX_TEXT ký tự mỗi lần (Azure cho tới ~10 phút âm thanh
// mỗi lần, 3000 ký tự ≈ 3–4 phút: còn xa giới hạn). Trình phát chia khúc nhỏ hơn thế.
export const MAX_TEXT = 3000;
export const CHUNK_MAX = 1800; // một khúc dài nhất (ký tự)
export const CHUNK_MIN = 350; // gom các đoạn ngắn (lời thoại) cho đủ cỡ này: ít lần hỏi Azure hơn
export const FIRST_MIN = 120; // khúc đầu ngắn để nghe được ngay, nhưng không quá vụn (lời thoại "— Ừ.")

// Bỏ ký tự điều khiển (XML không nhận), gộp khoảng trắng.
export const cleanText = (text) => String(text ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, "").replace(/\s+/g, " ").trim();

export const escapeXml = (text) =>
  String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]);

// Chữ SSML gửi cho Azure: giọng + chữ đã thoát ký tự đặc biệt.
// Giọng đa ngôn ngữ: bọc chữ trong <lang> để Azure đọc đúng thứ tiếng (không tự đoán).
// pitch ≠ 0: bọc thêm <prosody pitch="+2st"> (cao/trầm hơn bấy nhiêu nửa cung).
export function buildSsml(text, voiceId, pitch = 0) {
  const locale = voiceId.split("-").slice(0, 2).join("-"); // "vi-VN-HoaiMyNeural" -> "vi-VN"
  const speak = findVoice(voiceId)?.speak;
  const plain = escapeXml(cleanText(text));
  const body = pitch ? `<prosody pitch="${pitch > 0 ? "+" : ""}${pitch}st">${plain}</prosody>` : plain;
  return `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${locale}">` +
    `<voice name="${voiceId}">${speak ? `<lang xml:lang="${speak}">${body}</lang>` : body}</voice></speak>`;
}

// Cắt một đoạn quá dài thành các mẩu ≤ max, ưu tiên cắt ở cuối câu, rồi ở dấu cách.
export function splitLong(text, max = CHUNK_MAX) {
  const pieces = [];
  let rest = text;
  while (rest.length > max) {
    const part = rest.slice(0, max);
    let cut = Math.max(...[". ", "! ", "? ", "。", "！", "？", "… "].map((m) => part.lastIndexOf(m) + m.trimEnd().length));
    if (cut < max * 0.4) cut = part.lastIndexOf(" ");
    if (cut < max * 0.4) cut = max; // không có chỗ nghỉ: cắt cứng
    pieces.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) pieces.push(rest);
  return pieces;
}

// Chia chương thành các khúc, bắt đầu từ đoạn `from`.
// paragraphs = [{ text }] (đúng thứ tự data-i trên trang). title = tên chương, đọc trước đoạn 0 (đánh số -1).
// Mỗi khúc: { text, parts: [{ i, chars }] } với i = số đoạn (data-i), chars = số chữ của phần đó.
// Khúc đầu ngắn (một đoạn, hoặc vài đoạn cho đủ FIRST_MIN: bắt đầu nghe nhanh), các khúc sau gom đoạn ngắn cho đủ CHUNK_MIN.
export function makeChunks(paragraphs, { from = 0, title = "" } = {}) {
  const items = [];
  if (from === 0 && cleanText(title)) items.push({ i: -1, text: cleanText(title) });
  paragraphs.forEach((p, i) => {
    if (i < from) return;
    const text = cleanText(p.text);
    if (text) for (const piece of splitLong(text)) items.push({ i, text: piece });
  });

  const chunks = [];
  let cur = null;
  for (const item of items) {
    const full = cur && cur.text.length + 1 + item.text.length > CHUNK_MAX;
    const enough = cur && cur.parts.some((p) => p.i >= 0) && cur.text.length >= (chunks.length === 1 ? FIRST_MIN : CHUNK_MIN);
    if (!cur || full || enough) {
      cur = { text: "", parts: [] };
      chunks.push(cur);
    }
    cur.text += (cur.text ? "\n" : "") + item.text;
    cur.parts.push({ i: item.i, chars: item.text.length });
  }
  return chunks;
}

// Đang ở giây t trong khúc dài `duration` giây -> đoạn nào (ước theo số chữ; mỗi đoạn cộng thêm
// một chút cho chỗ nghỉ giữa đoạn).
export function paraAtTime(chunk, t, duration) {
  const weights = chunk.parts.map((p) => p.chars + 12);
  const total = weights.reduce((a, b) => a + b, 0);
  const at = duration > 0 ? (Math.min(Math.max(t, 0), duration) / duration) * total : 0;
  let sum = 0;
  for (let n = 0; n < weights.length; n++) {
    sum += weights[n];
    if (at < sum) return chunk.parts[n].i;
  }
  return chunk.parts[chunk.parts.length - 1].i;
}

// Thời gian còn lại ước chừng (phút) từ số chữ chưa đọc; ~15 ký tự mỗi giây ở tốc độ 1×.
export const minutesLeft = (chars, rate = 1) => Math.max(0, Math.round(chars / 15 / rate / 60));
// Chữ "còn … phút" dưới thanh tiến độ. seconds = giây còn lại (đã tính tốc độ); exact = giây thật của MP3
// (giọng VieNeu), không thì là ước chừng ("≈"). Dưới 1 phút -> "còn dưới 1 phút" (không ghi "còn 0 phút").
export function timeLeftText(seconds, exact = false) {
  const s = Math.max(0, Number(seconds) || 0);
  if (s < 60) return "còn dưới 1 phút";
  return `còn ${exact ? "" : "≈ "}${Math.round(s / 60)} phút`;
}

// Một file MP3 im lặng (frames khung, mỗi khung ~26 ms): dùng để "mở khóa" âm thanh trên iPhone
// ngay lúc bấm nút, và làm tiếng giả khi chạy thử trên máy.
export function silentMp3(frames = 1) {
  const FRAME = 104; // MPEG-1 Layer III, 32 kbps, 44,1 kHz, mono: 144 * 32000 / 44100 = 104 byte
  const bytes = new Uint8Array(FRAME * frames);
  for (let f = 0; f < frames; f++) bytes.set([0xff, 0xfb, 0x10, 0xc0], f * FRAME); // đầu khung; phần còn lại = 0 (im lặng)
  return bytes;
}
