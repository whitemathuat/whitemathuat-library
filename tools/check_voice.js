// Kiểm tra giọng đọc của trang "Đang đọc" (bước B), không cần mạng, không cần khóa Azure:
// 1. Phần tính toán (js/voice-helpers.js): danh sách giọng, SSML, chia khúc theo đoạn, đoạn đang đọc.
// 2. Máy chủ functions/api/voice.js với Azure giả: đọc được, chưa đặt khóa, hết lượt (429),
//    khóa sai, dữ liệu sai, trang lạ gửi tới.
// 3. Trang đọc đã tạo có đủ phần của trình phát.
// Trả về danh sách lỗi (rỗng = ổn). Được gọi từ check.js.
import path from "node:path";
import { ROOT_DIR, readText } from "./utils.js";
import * as v from "../js/voice-helpers.js";
import { handleVoice } from "../functions/api/voice.js";

const BASE = "https://whitemathuat-library.pages.dev";
const ENV = { AZURE_SPEECH_KEY: "khoa-thu-123", AZURE_SPEECH_REGION: "southeastasia" };
const MP3 = Buffer.from(v.silentMp3(3));

// ---------- 1. Phần tính toán ----------
function checkHelpers(errors) {
  const expect = (name, got, want) => {
    const a = JSON.stringify(got);
    const b = JSON.stringify(want);
    if (a !== b) errors.push(`Giọng đọc, ${name}: ra ${a}, cần ${b}`);
  };

  // Giọng
  expect("giọng tiếng Việt", v.voicesFor("vi").map((x) => x.id), ["vi-VN-HoaiMyNeural", "vi-VN-NamMinhNeural"]);
  expect("giọng tiếng Anh", v.voicesFor("en").length, 2);
  expect("giọng tiếng Trung", v.voicesFor("zh").length, 2);
  expect("ngôn ngữ lạ -> tiếng Việt", v.voicesFor("fr")[0].id, "vi-VN-HoaiMyNeural");
  for (const x of v.VOICES) {
    if (!/^[a-z]{2}-[A-Z]{2}-[A-Za-z]+Neural$/.test(x.id) || !x.id.startsWith(x.lang)) errors.push(`Giọng đọc: tên giọng lạ ${x.id}`);
  }
  expect("tìm giọng lạ", v.findVoice("vi-VN-Fake"), null);

  // Tốc độ
  expect("tốc độ kế tiếp", [0.75, 1, 2].map(v.nextSpeed), [1, 1.25, 0.75]);
  expect("chữ tốc độ", v.SPEEDS.map(v.speedLabel), ["0.75×", "1.0×", "1.25×", "1.5×", "1.75×", "2.0×"]);

  // SSML: chữ đặc biệt được thoát, ký tự điều khiển bị bỏ
  expect("SSML", v.buildSsml('A & B <c> "d" \u0001e', "vi-VN-HoaiMyNeural"),
    '<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="vi-VN"><voice name="vi-VN-HoaiMyNeural">A &amp; B &lt;c&gt; &quot;d&quot; e</voice></speak>');
  expect("SSML tiếng Trung", v.buildSsml("你好", "zh-CN-XiaoxiaoNeural").includes('xml:lang="zh-CN"'), true);

  // Cắt đoạn dài ở cuối câu
  const sentence = "Câu này dài vừa phải để thử. ";
  const long = sentence.repeat(200).trim(); // ~5800 ký tự
  const pieces = v.splitLong(long);
  expect("đoạn dài: mẩu không quá giới hạn", pieces.every((p) => p.length <= v.CHUNK_MAX), true);
  expect("đoạn dài: cắt ở cuối câu", pieces.every((p) => p.endsWith(".")), true);
  expect("đoạn dài: không mất chữ", pieces.join(" "), long);
  expect("chữ liền không dấu cách", v.splitLong("x".repeat(4000)).map((p) => p.length), [1800, 1800, 400]);

  // Chia khúc theo đoạn
  const paras = [
    { text: "Ngõ nhỏ", heading: true },
    ...Array.from({ length: 12 }, (_, n) => ({ text: `Lời thoại ngắn số ${n}.`, heading: false })),
    { text: long, heading: false },
    { text: "  ", heading: false },
    { text: "Đoạn cuối.", heading: false },
  ];
  const chunks = v.makeChunks(paras, { title: "Chương 1" });
  const order = chunks.flatMap((c) => c.parts.map((p) => p.i));
  expect("khúc đầu = tên chương + vài đoạn đầu", chunks[0].parts.map((p) => p.i), [-1, 0, 1, 2, 3, 4, 5]);
  expect("khúc đầu bắt đầu bằng tên chương", chunks[0].text.startsWith("Chương 1\nNgõ nhỏ\n"), true);
  expect("khúc đầu vừa đủ FIRST_MIN", chunks[0].text.length >= v.FIRST_MIN && chunks[0].text.length < v.FIRST_MIN + 30, true);
  const bigFirst = v.makeChunks([{ text: sentence.repeat(6) }, { text: "Hai." }]);
  expect("đoạn đầu đủ dài: khúc đầu chỉ có nó", bigFirst.map((c) => c.parts.map((p) => p.i)), [[0], [1]]);
  expect("đủ mọi đoạn, đúng thứ tự (đoạn trống bỏ qua)", [...new Set(order)], [-1, ...Array.from({ length: 14 }, (_, n) => n), 15]);
  expect("không khúc nào quá dài", chunks.every((c) => c.text.length <= v.CHUNK_MAX && c.text.length <= v.MAX_TEXT), true);
  expect("lời thoại ngắn được gom lại", chunks[1].parts.length > 1, true);
  expect("số chữ mỗi phần khớp", chunks.every((c) => c.parts.reduce((s, p) => s + p.chars, 0) + c.parts.length - 1 === c.text.length), true);
  const from5 = v.makeChunks(paras, { from: 5, title: "Chương 1" });
  expect("nghe từ đoạn 5: bắt đầu đúng, không đọc tên chương", from5[0].parts[0].i, 5);
  expect("chương trống", v.makeChunks([], { title: "" }), []);

  // Đoạn đang đọc theo thời gian
  const chunk = { text: "", parts: [{ i: 3, chars: 88 }, { i: 4, chars: 188 }] }; // trọng số 100 và 200
  expect("đoạn theo giây", [0, 9.9, 10.1, 29, 30, 99].map((t) => v.paraAtTime(chunk, t, 30)), [3, 3, 4, 4, 4, 4]);
  expect("chưa biết độ dài", v.paraAtTime(chunk, 5, NaN), 3);
  expect("phút còn lại", [v.minutesLeft(9000, 1), v.minutesLeft(9000, 2), v.minutesLeft(0)], [10, 5, 0]);

  // MP3 im lặng: các khung bắt đầu bằng FF FB
  const mp3 = v.silentMp3(2);
  expect("MP3 im lặng", [mp3.length, mp3[0], mp3[1], mp3[104], mp3[105]], [208, 0xff, 0xfb, 0xff, 0xfb]);
}

// ---------- 2. Máy chủ với Azure giả ----------
// Azure giả: ghi lại lần gọi, trả về status cho trước (200 = file MP3).
function fakeAzure(status = 200) {
  const calls = [];
  const fetchFn = async (url, init) => {
    calls.push({ url, init });
    if (status === "throw") throw new Error("mất mạng");
    return status === 200 ? new Response(MP3, { status: 200, headers: { "Content-Type": "audio/mpeg" } }) : new Response("lỗi", { status });
  };
  return { fetchFn, calls };
}

async function call(body, { env = ENV, azure = fakeAzure(), method = "POST", headers = {} } = {}) {
  const request = new Request(`${BASE}/api/voice`, {
    method,
    headers: { "Content-Type": "application/json", Origin: BASE, ...headers },
    body: method === "POST" ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined,
  });
  const res = await handleVoice(request, env, azure.fetchFn);
  const type = res.headers.get("Content-Type") || "";
  const data = type.startsWith("application/json") ? await res.json() : Buffer.from(await res.arrayBuffer());
  return { status: res.status, type, data, calls: azure.calls };
}

async function checkServer(errors) {
  const good = { text: "Năm ấy mưa đến sớm <hơn> mọi năm & lạnh.", voice: "vi-VN-HoaiMyNeural" };

  // Đường đúng: gọi Azure đúng cách, chuyển nguyên file MP3 về
  const ok = await call(good);
  const sent = ok.calls[0];
  if (ok.status !== 200 || ok.type !== "audio/mpeg") errors.push(`Giọng đọc: gọi đúng mà ra ${ok.status} ${ok.type}`);
  else if (!ok.data.equals(MP3)) errors.push("Giọng đọc: file MP3 trả về bị đổi");
  if (!sent) errors.push("Giọng đọc: không gọi Azure");
  else {
    const h = sent.init.headers;
    if (sent.url !== "https://southeastasia.tts.speech.microsoft.com/cognitiveservices/v1") errors.push(`Giọng đọc: gọi sai địa chỉ ${sent.url}`);
    if (sent.init.method !== "POST") errors.push("Giọng đọc: phải gọi Azure bằng POST");
    if (h["Ocp-Apim-Subscription-Key"] !== ENV.AZURE_SPEECH_KEY) errors.push("Giọng đọc: thiếu khóa khi gọi Azure");
    if (h["Content-Type"] !== "application/ssml+xml") errors.push("Giọng đọc: sai Content-Type gửi Azure");
    if (h["X-Microsoft-OutputFormat"] !== "audio-24khz-48kbitrate-mono-mp3") errors.push("Giọng đọc: sai kiểu âm thanh");
    if (sent.init.body !== v.buildSsml(good.text, good.voice)) errors.push("Giọng đọc: SSML gửi Azure không đúng");
  }

  // Các trường hợp lỗi: [tên, kết quả, status cần, code cần, có được gọi Azure không]
  const cases = [
    ["chưa đặt khóa", await call(good, { env: {} }), 503, "setup"],
    ["thiếu vùng", await call(good, { env: { AZURE_SPEECH_KEY: "k" } }), 503, "setup"],
    ["vùng viết sai", await call(good, { env: { ...ENV, AZURE_SPEECH_REGION: "evil.com/x" } }), 503, "setup"],
    ["hết lượt (429)", await call(good, { azure: fakeAzure(429) }), 429, "quota", true],
    ["khóa sai (401)", await call(good, { azure: fakeAzure(401) }), 502, "key", true],
    ["Azure lỗi (500)", await call(good, { azure: fakeAzure(500) }), 502, "azure", true],
    ["mất mạng", await call(good, { azure: fakeAzure("throw") }), 502, "azure", true],
    ["gọi bằng GET", await call(null, { method: "GET" }), 405, "input"],
    ["trang lạ gửi tới", await call(good, { headers: { Origin: "https://evil.example" } }), 403, "input"],
    ["không phải JSON", await call(good, { headers: { "Content-Type": "text/plain" } }), 415, "input"],
    ["JSON hỏng", await call("{hỏng"), 400, "input"],
    ["giọng lạ", await call({ ...good, voice: "vi-VN-Fake" }), 400, "input"],
    ["thiếu chữ", await call({ ...good, text: "   " }), 400, "input"],
    ["chữ quá dài", await call({ ...good, text: "a".repeat(v.MAX_TEXT + 1) }), 400, "input"],
  ];
  for (const [name, r, status, code, azureCalled = false] of cases) {
    if (r.status !== status || r.data?.code !== code || r.data?.ok !== false || !r.data?.message) {
      errors.push(`Giọng đọc (${name}): ra ${r.status} ${JSON.stringify(r.data)}, cần ${status} code ${code}`);
    }
    if (Boolean(r.calls.length) !== azureCalled) errors.push(`Giọng đọc (${name}): ${azureCalled ? "không" : "lại"} gọi Azure`);
    if (JSON.stringify(r.data).includes(ENV.AZURE_SPEECH_KEY)) errors.push(`Giọng đọc (${name}): lộ khóa trong lời báo`);
  }
  const quota = cases[3][1].data.message;
  if (!/hết lượt/i.test(quota)) errors.push(`Giọng đọc: lời báo hết lượt chưa dễ hiểu (${quota})`);
}

// ---------- 3. Trang đọc có trình phát ----------
function checkPage(errors) {
  const html = readText(path.join(ROOT_DIR, "dang-doc", "doc.html"));
  for (const id of ["player", "pl-audio", "pl-play", "pl-back", "pl-fwd", "pl-prev", "pl-next", "pl-speed", "pl-voice", "pl-chapters", "pl-msg", "pl-bar"]) {
    if (!html.includes(`id="${id}"`)) errors.push(`Trang đọc thiếu phần trình phát #${id}`);
  }
  if ((html.match(/<audio id=/g) ?? []).length !== 1) errors.push("Trang đọc phải có đúng một thẻ <audio>");
}

export async function checkVoice() {
  const errors = [];
  try {
    checkHelpers(errors);
    await checkServer(errors);
    checkPage(errors);
  } catch (e) {
    errors.push(`Kiểm tra giọng đọc bị lỗi: ${e.stack}`);
  }
  return errors;
}

// Chạy riêng: node tools/check_voice.js
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const errors = await checkVoice();
  console.log(errors.length ? errors.join("\n") : "Giọng đọc: ổn");
  process.exit(errors.length ? 1 : 0);
}
