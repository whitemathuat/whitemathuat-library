// Kiểm tra giọng Google dự phòng (bước D), không cần mạng, không cần khóa Google:
// 1. Phần tính toán: giọng dự phòng cùng giới, tháng tính tiền (giờ California), sổ đếm, ngưỡng 90%,
//    cắt chữ theo byte (Google nhận tối đa 5000 byte mỗi lần).
// 2. Máy chủ /api/voice với Google giả + kho KV giả: đi đúng đường, base64 -> MP3, cắt + nối mẩu,
//    đếm chữ, từ chối ở 90%, từ chối khi thiếu khóa / thiếu kho / sổ đếm lỗi, đổi lỗi Google ra lời dễ hiểu.
// 3. Trình phát với <audio> giả: Azure hết lượt -> thử lại -> đổi sang Google cùng giới, đọc tiếp đúng khúc,
//    hỏi Google lần lượt; Google cũng từ chối -> báo và dừng; sách tiếng Anh giữ cách cũ.
// Trả về danh sách lỗi (rỗng = ổn). Được gọi từ check.js.
import path from "node:path";
import * as v from "../js/voice-helpers.js";
import * as u from "../js/usage-helpers.js";
import { splitBytes, byteLength, MAX_BYTES, joinMp3 } from "../functions/api/google-tts.js";
import { handleVoice } from "../functions/api/voice.js";
import { createPlayer, VoiceError } from "../js/voice-player.js";
import { FakeAudio, settle } from "./check_voice.js";

const BASE = "https://whitemathuat-library.pages.dev";
const KEY = "khoa-google-thu-456";
const NOW = Date.UTC(2026, 11, 15, 12); // 15/12/2026
const MONTH_KEY = "dem:google:2026-12";

function makeExpect(errors, prefix) {
  return (name, got, want) => {
    const a = JSON.stringify(got);
    const b = JSON.stringify(want);
    if (a !== b) errors.push(`${prefix}, ${name}: ra ${a}, cần ${b}`);
  };
}

// ---------- 1. Phần tính toán ----------
function checkHelpers(errors) {
  const expect = makeExpect(errors, "Giọng Google");
  expect("dự phòng giọng nữ", v.backupVoices("vi-VN-HoaiMyNeural"), ["vi-VN-Chirp3-HD-Aoede", "vi-VN-Wavenet-A"]);
  expect("dự phòng giọng nam", v.backupVoices("vi-VN-NamMinhNeural"), ["vi-VN-Chirp3-HD-Charon", "vi-VN-Wavenet-B"]);
  expect("dự phòng Emma", v.backupVoices("en-US-EmmaMultilingualNeural")[0], "vi-VN-Chirp3-HD-Aoede");
  expect("sách tiếng Anh không có dự phòng", v.backupVoices("en-US-AvaNeural"), []);
  expect("giọng Google không có dự phòng", v.backupVoices("vi-VN-Wavenet-A"), []);

  // Tháng tính tiền theo giờ California (UTC−8): 07:00 sáng 1/12 giờ Việt Nam = 00:00 UTC vẫn là tháng 11
  expect("tháng", [u.usageMonth(NOW), u.usageMonth(Date.UTC(2026, 11, 1, 0)), u.usageMonth(Date.UTC(2026, 11, 1, 8))], ["2026-12", "2026-11", "2026-12"]);
  expect("khóa sổ đếm", u.googleUsageKey(NOW), MONTH_KEY);
  expect("đếm ký tự (chữ có dấu = 1)", [u.billedChars("Ệ ạ"), u.billedChars("")], [3, 0]);
  expect("sổ hỏng", u.parseUsage("{hỏng"), { chirp: 0, wavenet: 0, at: 0 });
  expect("sổ đọc được", u.parseUsage('{"chirp":12,"wavenet":-3,"at":5}'), { chirp: 12, wavenet: 0, at: 5 });
  expect("ngưỡng 90%", [u.stopAt("chirp"), u.stopAt("wavenet")], [900_000, 3_600_000]);
  const used = { chirp: 899_900, wavenet: 0, at: 0 };
  expect("từ chối khi chạm 90%", [u.shouldRefuse(used, "chirp", 99), u.shouldRefuse(used, "chirp", 100), u.shouldRefuse(used, "wavenet", 100), u.shouldRefuse(used, "la", 1)], [false, true, false, true]);
  expect("cộng sổ", u.addUsage(used, "wavenet", 7, 9), { chirp: 899_900, wavenet: 7, at: 9 });
  const table = u.readGoogleUsage('{"chirp":450000,"wavenet":40000,"at":3}', NOW);
  expect("bảng cho trang Cài đặt", [table.month, table.at, table.kinds.map((k) => [k.kind, k.used, k.free, k.stopAt, k.percent])],
    ["2026-12", 3, [["chirp", 450000, 1000000, 900000, 45], ["wavenet", 40000, 4000000, 3600000, 1]]]);
  expect("bảng khi chưa có sổ", u.readGoogleUsage(null, NOW).kinds.map((k) => k.used), [0, 0]);

  // Cắt theo byte: "ệ" = 3 byte, nên 3000 ký tự toàn chữ có dấu = ~9000 byte -> phải cắt
  const viet = "Ngày ấy ở quê nghèo, mẹ kể chuyện về những đêm mưa. ".repeat(120).trim(); // ~8000 byte
  const heavy = "ệ".repeat(3000);
  const pv = splitBytes(viet);
  expect("chữ ngắn không cắt", splitBytes("Xin chào."), ["Xin chào."]);
  expect("cắt chữ Việt: mỗi mẩu ≤ 4800 byte", pv.every((p) => byteLength(p) <= MAX_BYTES) && pv.length > 1, true);
  expect("cắt chữ Việt: ở cuối câu, không mất chữ", [pv.every((p) => p.endsWith(".")), pv.join(" ")], [true, viet]);
  const ph = splitBytes(heavy);
  expect("chữ liền 3 byte: cắt cứng đúng ký tự", ph.map((p) => [p.length, byteLength(p)]), [[1600, 4800], [1400, 4200]]);
  expect("nối MP3 bỏ nhãn ID3 của mẩu sau", [...joinMp3([Uint8Array.of(1, 2), Uint8Array.of(0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 1, 9, 7, 8)])], [1, 2, 7, 8]);
}

// ---------- 2. Máy chủ với Google giả + KV giả ----------
// Kho KV giả: ghi lại các lần ghi; fail = { get, put } số lần lỗi.
function fakeKv(start = null, fail = {}) {
  const data = new Map(start ? [[MONTH_KEY, JSON.stringify(start)]] : []);
  const kv = {
    puts: 0,
    get: async (k) => {
      if (fail.get > 0) { fail.get--; throw new Error("KV lỗi"); }
      return data.get(k) ?? null;
    },
    put: async (k, val) => {
      if (fail.put > 0) { fail.put--; throw new Error("KV lỗi"); }
      kv.puts++;
      data.set(k, val);
    },
    usage: () => u.parseUsage(data.get(MONTH_KEY) ?? null),
  };
  return kv;
}

// Google giả: trả về MP3 (base64) có 1 byte đánh số lần gọi; status khác 200 -> lỗi JSON.
function fakeGoogle(status = 200, message = "") {
  const calls = [];
  const fetchFn = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    if (status === "throw") throw new Error("mất mạng");
    if (status !== 200) return new Response(JSON.stringify({ error: { code: status, message } }), { status, headers: { "Content-Type": "application/json" } });
    const bytes = Buffer.from([0xff, 0xfb, 0x10, calls.length]);
    return new Response(JSON.stringify({ audioContent: bytes.toString("base64") }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  return { fetchFn, calls };
}

async function call(body, { env, google = fakeGoogle() }) {
  const request = new Request(`${BASE}/api/voice`, { method: "POST", headers: { "Content-Type": "application/json", Origin: BASE }, body: JSON.stringify(body) });
  const res = await handleVoice(request, env, google.fetchFn, { now: NOW, sleep: async () => {} });
  const type = res.headers.get("Content-Type") || "";
  const data = type.startsWith("application/json") ? await res.json() : [...new Uint8Array(await res.arrayBuffer())];
  return { status: res.status, type, data, calls: google.calls };
}

async function checkServer(errors) {
  const expect = makeExpect(errors, "Máy chủ giọng Google");
  const text = "Mẹ tôi ngồi bên bếp lửa, kể chuyện ngày xưa.";
  const good = { text, voice: "vi-VN-Chirp3-HD-Aoede" };

  // Đường đúng: gọi Google đúng cách, base64 -> byte MP3, đếm chữ
  let kv = fakeKv();
  const ok = await call(good, { env: { GOOGLE_TTS_KEY: KEY, VI_TRI: kv } });
  const sent = ok.calls[0];
  expect("đọc được", [ok.status, ok.type, ok.data], [200, "audio/mpeg", [0xff, 0xfb, 0x10, 1]]);
  expect("địa chỉ + cách gọi", [sent?.url, sent?.init.method, sent?.init.headers["x-goog-api-key"]], ["https://texttospeech.googleapis.com/v1/text:synthesize", "POST", KEY]);
  expect("chữ gửi Google", sent?.body, { input: { text }, voice: { languageCode: "vi-VN", name: "vi-VN-Chirp3-HD-Aoede" }, audioConfig: { audioEncoding: "MP3" } });
  expect("khóa không nằm trong địa chỉ", sent?.url.includes(KEY), false);
  expect("đếm chữ Chirp", [kv.usage().chirp, kv.usage().wavenet, kv.usage().at], [text.length, 0, NOW]);
  await call({ text: "Hai.", voice: "vi-VN-Wavenet-B" }, { env: { GOOGLE_TTS_KEY: KEY, VI_TRI: kv } });
  expect("đếm chữ WaveNet riêng", [kv.usage().chirp, kv.usage().wavenet], [text.length, 4]);
  // Cao độ (DECISIONS 47): WaveNet gửi audioConfig.pitch; Chirp không nhận pitch -> không gửi
  const wn = await call({ text: "Ba.", voice: "vi-VN-Wavenet-A", pitch: 2 }, { env: { GOOGLE_TTS_KEY: KEY, VI_TRI: fakeKv() } });
  expect("WaveNet gửi cao độ", wn.calls[0]?.body.audioConfig, { audioEncoding: "MP3", pitch: 2 });
  const ch = await call({ ...good, pitch: 2 }, { env: { GOOGLE_TTS_KEY: KEY, VI_TRI: fakeKv() } });
  expect("Chirp không gửi cao độ", [ch.status, ch.calls[0]?.body.audioConfig], [200, { audioEncoding: "MP3" }]);

  // Giọng Azure không đụng Google, không đụng sổ đếm
  kv = fakeKv();
  const azure = await call({ text, voice: "vi-VN-HoaiMyNeural" }, { env: { GOOGLE_TTS_KEY: KEY, VI_TRI: kv } });
  expect("giọng Azure không đi đường Google", [azure.calls.every((c) => !c.url.includes("googleapis")), kv.puts, azure.data.code], [true, 0, "setup"]);

  // Khúc dài nhiều byte: cắt thành mẩu ≤ 4800 byte, nối MP3, đếm đủ chữ
  kv = fakeKv();
  const long = "Ệ ".repeat(1500).trim(); // 2999 ký tự, ~6000 byte
  const big = await call({ text: long, voice: "vi-VN-Wavenet-A" }, { env: { GOOGLE_TTS_KEY: KEY, VI_TRI: kv } });
  expect("khúc dài: số lần gọi", big.calls.length, 2);
  expect("khúc dài: mỗi lần ≤ 4800 byte", big.calls.every((c) => byteLength(c.body.input.text) <= MAX_BYTES), true);
  expect("khúc dài: nối 2 MP3", big.data, [0xff, 0xfb, 0x10, 1, 0xff, 0xfb, 0x10, 2]);
  expect("khúc dài: đếm đúng chữ đã gửi", kv.usage().wavenet, big.calls.reduce((s, c) => s + c.body.input.text.length, 0));

  // Từ chối ở 90%: không gọi Google, không ghi sổ
  kv = fakeKv({ chirp: 900_000 - text.length, wavenet: 0, at: 1 });
  const full = await call(good, { env: { GOOGLE_TTS_KEY: KEY, VI_TRI: kv } });
  expect("90%: từ chối", [full.status, full.data.code, /90%/.test(full.data.message) && /Chirp 3 HD/.test(full.data.message), full.calls.length, kv.puts], [429, "quota", true, 0, 0]);
  kv = fakeKv({ chirp: 900_000 - text.length - 1, wavenet: 0, at: 1 });
  const justUnder = await call(good, { env: { GOOGLE_TTS_KEY: KEY, VI_TRI: kv } });
  expect("ngay dưới 90%: vẫn đọc", [justUnder.status, kv.usage().chirp], [200, 900_000 - 1]);

  // Các lỗi: [tên, kết quả, status, code, gọi Google không, sổ đếm sau cùng (chirp)]
  const env = (extra = {}) => ({ GOOGLE_TTS_KEY: KEY, VI_TRI: fakeKv(), ...extra });
  const withKv = (kvx, g) => call(good, { env: { GOOGLE_TTS_KEY: KEY, VI_TRI: kvx }, google: g });
  const kvs = { refund: fakeKv(), getFail: fakeKv(null, { get: 1 }), putFail: fakeKv(null, { put: 2 }), putOnce: fakeKv(null, { put: 1 }) };
  const cases = [
    ["chưa đặt khóa", await call(good, { env: { VI_TRI: fakeKv() } }), 503, "setup", false],
    ["chưa gắn kho KV", await call(good, { env: { GOOGLE_TTS_KEY: KEY } }), 503, "setup", false],
    ["không đọc được sổ", await withKv(kvs.getFail), 503, "count", false],
    ["không ghi được sổ", await withKv(kvs.putFail), 503, "count", false],
    ["Google bận (429)", await withKv(kvs.refund, fakeGoogle(429)), 429, "quota", true],
    ["khóa sai (400 API key)", await call(good, { env: env(), google: fakeGoogle(400, "API key not valid. Please pass a valid API key.") }), 502, "key", true],
    ["chưa bật API (403)", await call(good, { env: env(), google: fakeGoogle(403, "PERMISSION_DENIED") }), 502, "key", true],
    ["Google lỗi (500)", await call(good, { env: env(), google: fakeGoogle(500) }), 502, "google", true],
    ["mất mạng", await call(good, { env: env(), google: fakeGoogle("throw") }), 502, "google", true],
    ["giọng lạ", await call({ ...good, voice: "vi-VN-Wavenet-Z" }, { env: env({ AZURE_SPEECH_KEY: "k", AZURE_SPEECH_REGION: "southeastasia" }) }), 400, "input", false],
  ];
  for (const [name, r, status, code, googleCalled] of cases) {
    if (r.status !== status || r.data?.code !== code || r.data?.ok !== false || !r.data?.message) {
      errors.push(`Máy chủ giọng Google (${name}): ra ${r.status} ${JSON.stringify(r.data)}, cần ${status} code ${code}`);
    }
    if (Boolean(r.calls.length) !== googleCalled) errors.push(`Máy chủ giọng Google (${name}): ${googleCalled ? "không" : "lại"} gọi Google`);
    if (JSON.stringify(r.data).includes(KEY)) errors.push(`Máy chủ giọng Google (${name}): lộ khóa trong lời báo`);
  }
  expect("Google lỗi: trả lại số chữ đã ghi trước", kvs.refund.usage().chirp, 0);
  expect("ghi sổ lỗi một lần: thử lại được", [(await withKv(kvs.putOnce)).status, kvs.putOnce.usage().chirp], [200, text.length]);
}

// ---------- 3. Trình phát: Azure hết lượt -> Google ----------
async function checkFallback(errors) {
  const expect = makeExpect(errors, "Trình phát dự phòng");
  const book = [Array.from({ length: 4 }, (_, i) => ({ text: `Đoạn ${i}. ` + "Mưa rơi trên mái ngói cũ, gió lật những tán bàng. ".repeat(8) }))];
  // refuse = các giọng trả "quota"; hỏi Google cùng lúc bao nhiêu lần (phải luôn ≤ 1)
  function setup(voice, refuse) {
    const audio = new FakeAudio();
    const asked = [];
    let active = 0;
    let most = 0;
    const fetchAudio = async (text, id) => {
      asked.push(id);
      const google = v.findVoice(id).provider === "google";
      if (google) { active++; most = Math.max(most, active); }
      await new Promise((r) => setTimeout(r, 1));
      if (google) active--;
      if (refuse.includes(id)) throw new VoiceError("quota", `${id} hết lượt`);
      return `blob:thu/${id}:${text.split(".")[0]}`;
    };
    const messages = [];
    const host = { chapterCount: () => 1, chapterTitle: () => "", paragraphs: async () => book[0], showChapter: () => {} };
    const player = createPlayer({ audio, host, fetchAudio, voice, sleep: async () => {}, events: { onPara() {}, onState() {}, onMessage: (t) => messages.push(t) } });
    return { audio, asked, messages, player, most: () => most };
  }
  const now = (s) => s.audio.src.replace("blob:thu/", "");
  const tick = async () => { for (let n = 0; n < 5; n++) await settle(); };

  // Azure (HoàiMy) hết lượt 2 lần -> Aoede (Google nữ), đọc tiếp đúng khúc đầu, dòng nhắc vẫn hiện
  let s = setup("vi-VN-HoaiMyNeural", ["vi-VN-HoaiMyNeural"]);
  s.player.playFrom(1);
  await tick();
  expect("đổi sang Google", [now(s), s.player.state().playing, s.player.state().voice], ["vi-VN-Chirp3-HD-Aoede:Đoạn 1", true, "vi-VN-HoaiMyNeural"]);
  expect("thử Azure 2 lần rồi mới đổi", s.asked.filter((id) => id === "vi-VN-HoaiMyNeural").length >= 2, true);
  expect("dòng nhắc", s.messages.at(-1), "Azure hết lượt, đang đọc bằng giọng Aoede của Google.");
  s.audio.finish();
  await tick();
  expect("khúc sau vẫn bằng Google", now(s), "vi-VN-Chirp3-HD-Aoede:Đoạn 2");
  expect("hỏi Google lần lượt, không cùng lúc", s.most(), 1);
  // Đổi giọng bằng tay: bỏ dự phòng
  s.player.setVoice("vi-VN-NamMinhNeural");
  await tick();
  expect("đổi giọng: bỏ dự phòng, đọc bằng giọng mới", now(s).split(":")[0], "vi-VN-NamMinhNeural");

  // Chirp cũng tới 90% -> WaveNet cùng giới
  s = setup("vi-VN-NamMinhNeural", ["vi-VN-NamMinhNeural", "vi-VN-Chirp3-HD-Charon"]);
  s.player.playFrom(0);
  await tick();
  expect("Chirp hết -> WaveNet", [now(s), s.messages.at(-1)], ["vi-VN-Wavenet-B:Đoạn 0", "Azure hết lượt, đang đọc bằng giọng WaveNet B của Google."]);

  // Google cũng từ chối hết -> báo lời của Google và dừng
  s = setup("vi-VN-HoaiMyNeural", ["vi-VN-HoaiMyNeural", "vi-VN-Chirp3-HD-Aoede", "vi-VN-Wavenet-A"]);
  s.player.playFrom(0);
  await tick();
  expect("Google cũng hết: dừng", [s.player.state().playing, s.messages.at(-1)], [false, "vi-VN-Wavenet-A hết lượt"]);

  // Sách tiếng Anh: không có Google, thử lại một lần rồi báo như cũ
  s = setup("en-US-AvaNeural", ["en-US-AvaNeural"]);
  s.player.playFrom(0);
  await tick();
  expect("tiếng Anh: không gọi Google", [s.asked.every((id) => id === "en-US-AvaNeural"), s.player.state().playing, s.messages.at(-1)], [true, false, "en-US-AvaNeural hết lượt"]);

  // Tự chọn giọng Google mà đã tới 90%: báo luôn, không thử lại
  s = setup("vi-VN-Wavenet-A", ["vi-VN-Wavenet-A"]);
  s.player.playFrom(0);
  await tick();
  expect("giọng Google tự chọn hết lượt", [s.asked.filter((id) => id === "vi-VN-Wavenet-A").length, s.player.state().playing, s.messages.at(-1)], [1, false, "vi-VN-Wavenet-A hết lượt"]);
}

export async function checkGoogleTts() {
  const errors = [];
  try {
    checkHelpers(errors);
    await checkServer(errors);
    await checkFallback(errors);
  } catch (e) {
    errors.push(`Kiểm tra giọng Google bị lỗi: ${e.stack}`);
  }
  return errors;
}

// Chạy riêng: node tools/check_google_tts.js
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const errors = await checkGoogleTts();
  console.log(errors.length ? errors.join("\n") : "Giọng Google: ổn");
  process.exit(errors.length ? 1 : 0);
}
