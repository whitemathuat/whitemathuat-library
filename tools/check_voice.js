// Kiểm tra giọng đọc của trang "Đang đọc" (bước B), không cần mạng, không cần khóa Azure:
// 1. Phần tính toán (js/voice-helpers.js): danh sách giọng, SSML, chia khúc theo đoạn, đoạn đang đọc.
// 2. Máy chủ functions/api/voice.js với Azure giả: đọc được, chưa đặt khóa, hết lượt (429),
//    khóa sai, dữ liệu sai, trang lạ gửi tới.
// 3. Trang đọc đã tạo có đủ phần của trình phát.
// 4. Trình phát (js/voice-player.js) với thẻ <audio> giả: hết khúc -> khúc sau -> chương sau chỉ nhờ sự kiện
//    "ended" (như khi khóa màn hình), tải trước 2 khúc, cầu nối im lặng khi khúc sau chưa có, bị dừng từ ngoài,
//    hết sách, đặt sẵn chỗ / nghe tiếp từ chỗ đã nhớ. Màn hình khóa (js/voice-media.js) với Media Session giả.
// Trả về danh sách lỗi (rỗng = ổn). Được gọi từ check.js.
import path from "node:path";
import { ROOT_DIR, readText } from "./utils.js";
import * as v from "../js/voice-helpers.js";
import fs from "node:fs";
import { handleVoice } from "../functions/api/voice.js";
import { createPlayer } from "../js/voice-player.js";
import { setupMediaSession } from "../js/voice-media.js";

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
  expect("giọng tiếng Việt", v.voicesFor("vi").map((x) => x.id),
    ["vi-VN-HoaiMyNeural", "vi-VN-NamMinhNeural", "en-US-EmmaMultilingualNeural", "en-US-EvelynMultilingualNeural",
      "vi-VN-Chirp3-HD-Aoede", "vi-VN-Chirp3-HD-Callirrhoe", "vi-VN-Chirp3-HD-Leda",
      "vi-VN-Chirp3-HD-Vindemiatrix", "vi-VN-Chirp3-HD-Charon", "vi-VN-Wavenet-A", "vi-VN-Wavenet-B"]);
  expect("giọng tiếng Anh", v.voicesFor("en").length, 2);
  expect("giọng tiếng Trung", v.voicesFor("zh").length, 2);
  expect("ngôn ngữ lạ -> tiếng Việt", v.voicesFor("fr")[0].id, "vi-VN-HoaiMyNeural");
  for (const x of v.VOICES) {
    // Giọng thường: tên bắt đầu bằng ngôn ngữ của nó. Giọng đa ngôn ngữ: "speak" đúng ngôn ngữ đó.
    const okLang = x.speak ? x.speak.startsWith(x.lang) && x.id.includes("Multilingual") : x.id.startsWith(x.lang);
    // Azure: "...Neural"; Google: "vi-VN-Chirp3-HD-<Tên>" (kind chirp) hoặc "vi-VN-Wavenet-<chữ>" (kind wavenet)
    const okName = x.provider === "azure" ? /^[a-z]{2}-[A-Z]{2}-[A-Za-z]+Neural$/.test(x.id) && !x.kind
      : x.provider === "google" && x.lang === "vi" && !x.speak &&
        ((x.kind === "chirp" && /^vi-VN-Chirp3-HD-[A-Z][a-z]+$/.test(x.id)) || (x.kind === "wavenet" && /^vi-VN-Wavenet-[A-Z]$/.test(x.id)));
    if (!okName || !okLang || !["f", "m"].includes(x.gender) || !x.label) errors.push(`Giọng đọc: tên giọng lạ ${x.id}`);
  }
  expect("tìm giọng lạ", v.findVoice("vi-VN-Fake"), null);

  // Tốc độ
  expect("tốc độ +", [1, 1.1, 1.15, 2.5].map((r) => v.stepSpeed(r, 1)), [1.05, 1.15, 1.2, 2.5]);
  expect("tốc độ −", [1, 1.1, 0.55, 0.5].map((r) => v.stepSpeed(r, -1)), [0.95, 1.05, 0.5, 0.5]);
  // Bấm + từ 0.5 tới 2.5: đủ 41 nấc, nấc nào cũng hợp lệ (không lệch vì sai số máy tính)
  let r = v.SPEED_MIN, steps = 0;
  while (r < v.SPEED_MAX && steps < 100) { r = v.stepSpeed(r, 1); steps++; if (!v.isSpeed(r)) errors.push(`Giọng đọc: nấc tốc độ lạ ${r}`); }
  expect("số nấc tốc độ", steps, 40);
  expect("tốc độ hợp lệ", [1, 1.1, 1.15, 0.5, 2.5, ...v.SPEED_PRESETS].every(v.isSpeed), true);
  expect("tốc độ không hợp lệ", [1.13, 0.45, 2.55, 3, NaN, "1", null].some(v.isSpeed), false);
  expect("chữ tốc độ", [0.9, 1, 1.1, 1.15, 1.2, 1.25, 2].map(v.speedLabel), ["0.9×", "1.0×", "1.1×", "1.15×", "1.2×", "1.25×", "2.0×"]);

  // SSML: chữ đặc biệt được thoát, ký tự điều khiển bị bỏ
  expect("SSML", v.buildSsml('A & B <c> "d" \u0001e', "vi-VN-HoaiMyNeural"),
    '<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="vi-VN"><voice name="vi-VN-HoaiMyNeural">A &amp; B &lt;c&gt; &quot;d&quot; e</voice></speak>');
  expect("SSML tiếng Trung", v.buildSsml("你好", "zh-CN-XiaoxiaoNeural").includes('xml:lang="zh-CN"'), true);
  expect("SSML giọng đa ngôn ngữ đọc tiếng Việt", v.buildSsml("Chào & bạn", "en-US-EmmaMultilingualNeural"),
    '<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="en-US"><voice name="en-US-EmmaMultilingualNeural"><lang xml:lang="vi-VN">Chào &amp; bạn</lang></voice></speak>');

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

// ---------- 4. Trình phát với <audio> giả ----------
// Thẻ <audio> giả: ghi lại các src đã đặt và số lần bị dừng; finish() = phát hết khúc.
// (Dùng lại trong tools/check_google_tts.js.)
export class FakeAudio extends EventTarget {
  constructor() {
    super();
    Object.assign(this, { paused: true, ended: false, loop: false, readyState: 1, duration: 10, currentTime: 0, playbackRate: 1, defaultPlaybackRate: 1, pauses: 0, srcs: [] });
    this._src = "";
  }
  get src() {
    return this._src;
  }
  set src(url) {
    this._src = url;
    this.ended = false;
    this.currentTime = 0;
    this.srcs.push(url);
  }
  play() {
    this.paused = false;
    this.dispatchEvent(new Event("play"));
    return Promise.resolve();
  }
  pause() {
    if (this.paused) return;
    this.paused = true;
    this.pauses++;
    setTimeout(() => this.dispatchEvent(new Event("pause")), 0); // trình duyệt báo "pause" hơi sau
  }
  finish() {
    this.ended = true;
    this.paused = true;
    this.dispatchEvent(new Event("pause"));
    this.dispatchEvent(new Event("ended"));
  }
}

export const settle = async () => {
  for (let n = 0; n < 6; n++) await new Promise((r) => setTimeout(r, 2));
};

async function checkEngine(errors) {
  const expect = (name, got, want) => {
    const a = JSON.stringify(got);
    const b = JSON.stringify(want);
    if (a !== b) errors.push(`Trình phát, ${name}: ra ${a}, cần ${b}`);
  };
  const para = (c, i) => ({ text: `Chương ${c} đoạn ${i}. ` + "Mưa rơi trên mái ngói cũ, gió lật những tán bàng. ".repeat(8), heading: false });
  const book = [Array.from({ length: 4 }, (_, i) => para(0, i)), Array.from({ length: 3 }, (_, i) => para(1, i))];
  const audio = new FakeAudio();
  const asked = []; // các khúc đã hỏi máy đọc
  let slow = null; // khi đặt: các lần hỏi mới phải chờ slow.release()
  const fetchAudio = (text) => {
    asked.push(text);
    const url = `blob:thu/${asked.length}:${text.split(".")[0]}`; // ví dụ blob:thu/3:Chương 0 đoạn 2
    if (!slow) return Promise.resolve(url);
    return new Promise((r) => slow.waiting.push(() => r(url)));
  };
  const shown = [];
  let player;
  const host = {
    chapterCount: () => book.length,
    chapterTitle: (i) => `Tên chương ${i}`,
    paragraphs: async (i) => book[i],
    showChapter: async (i) => {
      shown.push(i);
      await Promise.resolve(); // trang đọc chương (bất đồng bộ), rồi báo lại trình phát
      player.chapterShown(i);
    },
  };
  const messages = [];
  player = createPlayer({ audio, host, fetchAudio, voice: "vi-VN-HoaiMyNeural", events: { onPara() {}, onState() {}, onMessage: (t) => t && messages.push(t) } });
  const real = () => audio.src.startsWith("blob:thu/");
  const playingText = () => (real() ? audio.src.split(":").pop() : audio.loop ? "cầu nối" : "im lặng");

  // Phát từ đầu: khúc 1 (tên chương + đoạn 0), tải trước 2 khúc sau
  player.playFrom(0);
  await settle();
  expect("bắt đầu phát", [playingText(), audio.paused, player.state().playing], ["Tên chương 0\nChương 0 đoạn 0", false, true]);
  expect("tải trước 2 khúc", asked.length, 3);

  // Hết khúc -> khúc sau ngay (đã tải sẵn: không cầu nối, không dừng)
  audio.finish();
  await settle();
  expect("hết khúc -> khúc sau", [playingText(), audio.paused], ["Chương 0 đoạn 1", false]);
  // Từ đây mạng chậm: khúc đầu chương sau (tải trước khi tới gần cuối chương) phải chờ
  slow = { waiting: [] };
  audio.finish();
  await settle();
  expect("khúc 3", [playingText(), audio.paused], ["Chương 0 đoạn 2", false]);
  audio.finish();
  await settle();
  expect("khúc cuối chương", [playingText(), audio.paused], ["Chương 0 đoạn 3", false]);
  expect("không dùng cầu nối khi khúc sau đã tải sẵn", audio.srcs.filter((u) => !u.startsWith("blob:thu/")).length, 1); // chỉ lần mở khóa

  // Hết chương -> sang chương sau chỉ nhờ "ended" (không hẹn giờ, không cuộn trang).
  // Khúc đầu chương sau chưa tải xong: cầu nối im lặng lặp lại, <audio> không bị dừng.
  const pausesAtEnd = audio.pauses;
  audio.finish();
  await settle();
  expect("chờ mạng -> cầu nối", [playingText(), audio.paused, player.state().playing, shown.at(-1), player.state().chapter], ["cầu nối", false, true, 1, 1]);
  slow.waiting.splice(0).forEach((go) => go());
  slow = null;
  await settle();
  expect("có khúc -> phát chương sau", [playingText(), audio.loop, audio.paused], ["Tên chương 1\nChương 1 đoạn 0", false, false]);
  expect("sang chương không dừng <audio>", audio.pauses, pausesAtEnd);
  expect("khúc đầu chương sau chỉ hỏi một lần", asked.filter((t) => t.startsWith("Tên chương 1")).length, 1);

  // Bị dừng từ ngoài (tai nghe, cuộc gọi) trong lúc cầu nối: thôi phát, khúc tải về muộn không tự phát
  slow = { waiting: [] };
  player.playFrom(2); // đoạn 2 chương 1 (chưa tải)
  await settle();
  audio.loop = true; // giả như đang cầu nối
  audio.src = audio.srcs.find((u) => !u.startsWith("blob:thu/"));
  audio.paused = false;
  audio.pause();
  await settle();
  slow.waiting.splice(0).forEach((go) => go());
  slow = null;
  await settle();
  expect("dừng từ ngoài lúc chờ", [player.state().playing, audio.paused, real()], [false, true, false]);

  // Hết sách: dừng hẳn, tắt cầu nối
  player.playFrom(2);
  await settle();
  audio.finish();
  await settle();
  expect("hết sách", [player.state().playing, audio.paused, audio.loop, messages.at(-1)], [false, true, false, "Đã nghe hết sách."]);

  // Đặt sẵn chỗ (nút "Nghe tiếp" cùng chương): không phát; bấm phát thì đọc từ đoạn đó
  player.cue(1);
  await settle();
  expect("đặt sẵn: không phát", [player.state().para, player.state().playing], [1, false]);
  player.toggle();
  await settle();
  expect("phát từ chỗ đặt sẵn", [playingText(), player.state().playing], ["Chương 1 đoạn 1", true]);
  player.pause();
  await settle();
  // Nghe tiếp ở chương khác: trang hiện chương đó rồi phát từ đúng đoạn
  player.goTo(0, 3, true);
  await settle();
  expect("nghe tiếp chương khác", [player.state().chapter, player.state().para, playingText(), player.state().playing], [0, 3, "Chương 0 đoạn 3", true]);
  player.pause();
  await settle();
  expect("pause()", [player.state().playing, audio.paused], [false, true]);
  player.play();
  await settle();
  expect("play() phát tiếp", [player.state().playing, audio.paused], [true, false]);

  // Không dựa vào thứ bị tắt khi khóa màn hình
  const code = readText(path.join(ROOT_DIR, "js", "voice-player.js"));
  for (const word of ["requestAnimationFrame", "scroll", "setInterval", "document."]) {
    if (code.includes(word)) errors.push(`Trình phát: js/voice-player.js không được dùng ${word} (khóa màn hình sẽ dừng)`);
  }
}

// Màn hình khóa với Media Session giả.
async function checkMedia(errors) {
  const handlers = {};
  const positions = [];
  const ms = {
    metadata: null,
    playbackState: "none",
    setActionHandler: (name, fn) => (handlers[name] = fn),
    setPositionState: (s) => positions.push(s),
  };
  const saved = { nav: Object.getOwnPropertyDescriptor(globalThis, "navigator"), loc: globalThis.location, meta: globalThis.MediaMetadata };
  Object.defineProperty(globalThis, "navigator", { value: { mediaSession: ms }, configurable: true });
  globalThis.location = { href: "https://whitemathuat-library.pages.dev/dang-doc/doc.html?sach=thu" };
  globalThis.MediaMetadata = class {
    constructor(init) {
      Object.assign(this, init);
    }
  };
  try {
    const calls = [];
    const player = {
      state: () => ({ chapter: 0, playing: true, rate: 1 }),
      play: () => calls.push("play"),
      pause: () => calls.push("pause"),
      skip: (s) => calls.push(`skip ${s}`),
      playFrom: (i) => calls.push(`from ${i}`),
      cue: (i) => calls.push(`cue ${i}`),
    };
    const host = { chapterCount: () => 3, chapterTitle: (i) => `Chương ${i + 1}`, showChapter: (i) => calls.push(`show ${i}`) };
    const paras = [{ text: "a".repeat(150) }, { text: "b".repeat(150) }];
    const media = setupMediaSession({ info: { slug: "thu", title: "Sách thử", author: "Tô Hoài", cover: "cover.jpg" }, host, player, paras: () => paras });
    media.chapter(0);
    media.state(true);
    media.position(1, 1.5);
    const m = ms.metadata ?? {};
    const want = (name, got, w) => JSON.stringify(got) !== JSON.stringify(w) && errors.push(`Màn hình khóa, ${name}: ra ${JSON.stringify(got)}, cần ${JSON.stringify(w)}`);
    want("tên", [m.title, m.artist, m.album, m.artwork?.[0]?.src], ["Chương 1", "Tô Hoài", "Sách thử", "https://whitemathuat-library.pages.dev/dang-doc/thu/cover.jpg"]);
    want("trạng thái", ms.playbackState, "playing");
    want("thanh tiến độ", positions.at(-1), { duration: 20, position: 10, playbackRate: 1.5 });
    want("chương đầu: không có nút chương trước", [handlers.previoustrack, typeof handlers.nexttrack], [null, "function"]);
    for (const name of ["play", "pause", "seekbackward", "seekforward", "seekto"]) handlers[name]?.({ seekTime: 12 });
    handlers.nexttrack();
    want("các nút", calls, ["play", "pause", "skip -15", "skip 15", "from 1", "show 1"]);
    media.chapter(2);
    want("chương cuối: không có nút chương sau", handlers.nexttrack, null);
  } finally {
    if (saved.nav) Object.defineProperty(globalThis, "navigator", saved.nav);
    globalThis.location = saved.loc;
    globalThis.MediaMetadata = saved.meta;
  }
}

// Giọng Google tính tiền từng chữ: chỉ tải trước 1 khúc, và chỉ khi khúc đang nghe còn ~30 giây.
async function checkGoogleThrift(errors) {
  const expect = (name, got, want) => {
    if (JSON.stringify(got) !== JSON.stringify(want)) errors.push(`Trình phát (giọng Google), ${name}: ra ${JSON.stringify(got)}, cần ${JSON.stringify(want)}`);
  };
  const book = [Array.from({ length: 5 }, (_, i) => ({ text: `Đoạn ${i}. ` + "Mưa rơi trên mái ngói cũ, gió lật những tán bàng. ".repeat(8) }))];
  const audio = new FakeAudio();
  const asked = [];
  const fetchAudio = (text) => (asked.push(text), Promise.resolve(`blob:thu/${asked.length}`));
  const host = { chapterCount: () => 1, chapterTitle: () => "", paragraphs: async () => book[0], showChapter: async () => {} };
  const player = createPlayer({ audio, host, fetchAudio, voice: "vi-VN-Chirp3-HD-Aoede", events: { onPara() {}, onState() {}, onMessage() {} } });
  const tick = async (t) => {
    audio.duration = 100;
    audio.currentTime = t;
    audio.dispatchEvent(new Event("timeupdate"));
    await settle();
  };
  player.playFrom(0);
  await settle();
  expect("bấm nghe: chỉ đọc khúc đầu", asked.length, 1);
  await tick(50);
  expect("còn 50 giây: chưa tải trước", asked.length, 1);
  await tick(75);
  expect("còn 25 giây: tải trước 1 khúc", asked.length, 2);
  await tick(90);
  expect("không tải thêm khúc thứ hai", asked.length, 2);
  audio.finish();
  await settle();
  await tick(10);
  expect("sang khúc sau: chưa tải khúc kế ngay", asked.length, 2);
  player.toggle(); // dừng giữa khúc: không tải gì thêm
  await tick(95);
  expect("đã dừng: không tải trước", asked.length, 2);
}

// Cao độ giọng (DECISIONS 47): phần tính toán, máy chủ (SSML gửi Azure) và trình phát (đọc lại khi đổi).
async function checkPitch(errors) {
  const expect = (name, got, want) => {
    if (JSON.stringify(got) !== JSON.stringify(want)) errors.push(`Cao độ giọng, ${name}: ra ${JSON.stringify(got)}, cần ${JSON.stringify(want)}`);
  };
  // Giọng nào đổi được, số nào hợp lệ, chữ hiện trên ô
  expect("giọng đổi được", ["vi-VN-HoaiMyNeural", "en-US-EmmaMultilingualNeural", "vi-VN-Wavenet-A", "vi-VN-Chirp3-HD-Aoede", "vieneu:ngoc-huyen", "lạ"].map(v.canPitch), [true, true, true, false, false, false]);
  expect("số hợp lệ", [0, 3, -3, 4, 1.5, "1", null].map(v.isPitch), [true, true, true, false, false, false, false]);
  expect("chữ hiện", [0, 2, -2].map(v.pitchLabel), ["0", "+2", "−2"]);
  // SSML: 0 = như cũ; khác 0 = bọc <prosody>, giọng đa ngôn ngữ thì nằm trong <lang>
  expect("SSML cao độ 0 không đổi", v.buildSsml("Chào", "vi-VN-HoaiMyNeural", 0), v.buildSsml("Chào", "vi-VN-HoaiMyNeural"));
  expect("SSML cao hơn", v.buildSsml("Chào", "vi-VN-HoaiMyNeural", 2).includes('<voice name="vi-VN-HoaiMyNeural"><prosody pitch="+2st">Chào</prosody></voice>'), true);
  expect("SSML trầm hơn, giọng Tây", v.buildSsml("Chào", "en-US-EmmaMultilingualNeural", -1).includes('<lang xml:lang="vi-VN"><prosody pitch="-1st">Chào</prosody></lang>'), true);

  // Máy chủ: gửi đúng cao độ cho Azure, từ chối số lạ
  const good = { text: "Mưa.", voice: "vi-VN-NamMinhNeural" };
  const ok = await call({ ...good, pitch: -2 });
  expect("máy chủ gửi Azure", [ok.status, ok.calls[0]?.init.body], [200, v.buildSsml("Mưa.", "vi-VN-NamMinhNeural", -2)]);
  for (const bad of [9, 1.5, "2"]) {
    const r = await call({ ...good, pitch: bad });
    expect(`máy chủ từ chối ${JSON.stringify(bad)}`, [r.status, r.data?.code, r.calls.length], [400, "input", 0]);
  }

  // Trình phát: hỏi máy đọc kèm cao độ của giọng; đổi cao độ lúc đang nghe -> đọc lại đoạn hiện tại
  const book = [Array.from({ length: 3 }, (_, i) => ({ text: `Đoạn ${i}. ` + "Gió lật những tán bàng. ".repeat(20) }))];
  const audio = new FakeAudio();
  const asked = [];
  const fetchAudio = (text, voice, pitch) => (asked.push([text.split(".")[0], voice, pitch]), Promise.resolve(`blob:thu/${asked.length}`));
  const host = { chapterCount: () => 1, chapterTitle: () => "", paragraphs: async () => book[0], showChapter: async () => {} };
  const saved = { "vi-VN-HoaiMyNeural": 1 };
  const player = createPlayer({ audio, host, fetchAudio, voice: "vi-VN-HoaiMyNeural", pitchOf: (id) => saved[id] ?? 0, events: { onPara() {}, onState() {}, onMessage() {} } });
  player.playFrom(1);
  await settle();
  expect("hỏi kèm cao độ đã nhớ", asked[0], ["Đoạn 1", "vi-VN-HoaiMyNeural", 1]);
  saved["vi-VN-HoaiMyNeural"] = -2;
  asked.length = 0;
  player.pitchChanged();
  await settle();
  expect("đổi cao độ: đọc lại đoạn đang nghe", [asked[0], audio.paused, player.state().playing], [["Đoạn 1", "vi-VN-HoaiMyNeural", -2], false, true]);
  // Giọng Chirp không đổi được: luôn gửi 0, bấm đổi cao độ không đọc lại
  player.setVoice("vi-VN-Chirp3-HD-Aoede");
  saved["vi-VN-Chirp3-HD-Aoede"] = 3;
  await settle();
  asked.length = 0;
  player.pitchChanged();
  await settle();
  expect("giọng Chirp: không đọc lại", asked.length, 0);
  player.toggle();
}

export async function checkVoice() {
  const errors = [];
  try {
    checkHelpers(errors);
    await checkServer(errors);
    checkPage(errors);
    await checkEngine(errors);
    await checkGoogleThrift(errors);
    await checkPitch(errors);
    await checkMedia(errors);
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
