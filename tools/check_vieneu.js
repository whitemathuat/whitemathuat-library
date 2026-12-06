// Kiểm tra giọng VieNeu "đọc sẵn" (DECISIONS 40) mà KHÔNG cần Python hay mô hình giọng:
// - kế hoạch đọc (tools/vieneu/plan.js) chia đoạn ĐÚNG như trang đọc (js/epub-book.js + chapterView),
//   nên đoạn i trong MP3 = đoạn data-i trên trang; bỏ đoạn không có chữ, bỏ chữ Hán, chương trống không làm MP3;
// - giây bắt đầu từng đoạn, manifest.json (bỏ chương có chữ đã đổi), tìm đoạn theo giây;
// - máy chủ /api/giong với kho R2 giả: đúng chỗ file, chặn tên lạ, tua bằng Range (206 / 416), danh sách giọng;
// - trang đọc (DECISIONS 41): js/vieneu-source.js (manifest, dấu vân tay, hỏi lại manifest) và trình phát với
//   <audio> giả: phát MP3, bấm đoạn = tua, chương chưa có -> giọng dự phòng + dòng nhắc -> quay lại MP3,
//   tốc độ, thanh tiến độ thật, màn hình khóa, nhớ chỗ nghe, KHÔNG đếm lượt Azure khi nghe MP3.
// Chạy trong npm run check (tools/check.js).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { makeEpub } from "./make_test_epub.js";
import { makePlan, readDone } from "./vieneu/plan.js";
import { openEpub } from "../js/epub-book.js";
import { chapterView } from "../js/dang-doc-helpers.js";
import * as v from "../js/vieneu-helpers.js";
import { handleGiong } from "../functions/api/giong.js";
import { ROOT_DIR } from "./utils.js";
import { FakeAudio, settle } from "./check_voice.js";
import { createPlayer } from "../js/voice-player.js";
import { setupMediaSession } from "../js/voice-media.js";
import { createVieneuSource } from "../js/vieneu-source.js";
import { createPositionSync } from "../js/listen-position.js";
import { cleanPosition } from "../js/position-helpers.js";
import { isVieneuVoice } from "../js/voice-helpers.js";

const DEV = "https://dev.whitemathuat-library.pages.dev/api/giong";
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const BOOK = makeEpub({
  title: "Sách thử",
  author: "Ai đó",
  chapters: [
    { title: "Bìa", body: '<img src="x.jpg"/>' }, // chương chỉ có hình
    { title: "Chương 1", body: "<h1>Chương 1</h1><p>Mở đầu (着迷) nhé.</p><p>* * *</p><p>Đoạn <b>hai</b>.</p><h2>Phần nhỏ</h2><p>Đoạn cuối.</p>" },
    { title: "Chương 2", body: "<p>Không có dòng tên lặp lại.</p><div>Một <br/>dòng</div>" },
  ],
});

async function checkPlan(errors) {
  const plan = await makePlan(new Uint8Array(BOOK), { slug: "sach-thu", branch: "dev" });
  const epub = await openEpub(new Uint8Array(BOOK));
  if (plan.chapters.length !== epub.chapters.length) errors.push("VieNeu: số chương trong kế hoạch khác trang đọc");
  for (const ch of plan.chapters) {
    // Đoạn trên trang đọc, tính y như js/dang-doc-reader.js
    const shown = chapterView(epub.chapters[ch.n].title, await epub.readChapter(ch.n));
    if (ch.count !== shown.length) errors.push(`VieNeu: chương ${ch.n + 1} có ${ch.count} đoạn, trang đọc có ${shown.length}`);
    for (const it of ch.items) {
      if (it.i >= 0 && !shown[it.i]) errors.push(`VieNeu: chương ${ch.n + 1} đọc đoạn ${it.i} không có trên trang`);
    }
    if (ch.hash !== (await v.chapterHash(epub.chapters[ch.n].title, shown))) errors.push("VieNeu: dấu vân tay chương khác cách trang đọc tính");
  }
  const [cover, c1, c2] = plan.chapters;
  if (cover.items.length) errors.push("VieNeu: chương chỉ có hình không được làm MP3");
  // Chương 1: dòng "Chương 1" lặp lại bị bỏ (như trang đọc) -> đoạn 0 = "Mở đầu", 1 = "* * *" (im), 2 = "Đoạn hai", 3 = "Phần nhỏ", 4 = "Đoạn cuối"
  const want = [
    { i: -1, text: "Chương 1", pause: v.PAUSE_HEADING },
    { i: 0, text: "Mở đầu nhé.", pause: v.PAUSE_PARA },
    { i: 2, text: "Đoạn hai.", pause: v.PAUSE_PARA },
    { i: 3, text: "Phần nhỏ", pause: v.PAUSE_HEADING },
    { i: 4, text: "Đoạn cuối.", pause: v.PAUSE_PARA },
  ];
  if (!same(c1.items, want)) errors.push(`VieNeu: câu đọc của chương 1 sai: ${JSON.stringify(c1.items)}`);
  if (c1.file !== "ch002.mp3" || c2.file !== "ch003.mp3") errors.push("VieNeu: tên file chương sai (chương n -> chNNN.mp3, đếm từ 1)");
  if (c2.count !== 2) errors.push("VieNeu: chương 2 phải có 2 đoạn");
  return plan;
}

function checkMaths(errors, plan) {
  if (v.voiceId("Ngọc Huyền") !== "ngoc-huyen" || v.voiceId("Đức Trí") !== "duc-tri") errors.push("VieNeu: tên giọng không dấu sai");
  if (v.audioKey("dev", "me-muoi", "ngoc-huyen", "ch001.mp3") !== "dev/giong/me-muoi/ngoc-huyen/ch001.mp3") errors.push("VieNeu: chỗ để MP3 trong R2 sai");
  if (!v.isAudioFile("ch012.mp3") || !v.isAudioFile("manifest.json") || v.isAudioFile("../x.mp3") || v.isAudioFile("ch1.mp3")) errors.push("VieNeu: lọc tên file sai");
  if (v.speakText("Mê Muội (着迷), hay") !== "Mê Muội, hay") errors.push(`VieNeu: bỏ chữ Hán sai: ${v.speakText("Mê Muội (着迷), hay")}`);

  // 5 đoạn; đoạn 1 không đọc -> lấy giây của đoạn 2; đoạn cuối không đọc -> = độ dài
  const starts = v.paraStarts(5, [{ i: -1, start: 0 }, { i: 0, start: 1.234 }, { i: 2, start: 4 }, { i: 3, start: 6.5 }], 9);
  if (!same(starts, [1.23, 4, 4, 6.5, 9])) errors.push(`VieNeu: giây bắt đầu từng đoạn sai: ${starts}`);
  const at = [0, 1.3, 4, 6.4, 6.5, 100].map((t) => v.paraAtSecond(starts, t));
  if (!same(at, [0, 0, 2, 2, 3, 4])) errors.push(`VieNeu: tìm đoạn theo giây sai: ${at}`);

  // Manifest: chương 2 làm xong (đúng hash), chương 3 có hash cũ -> bỏ, chương 1 không có
  const [, c1, c2] = plan.chapters;
  const done = [
    { n: c1.n, file: c1.file, hash: c1.hash, duration: 12.345, bytes: 1000, spoken: [{ i: -1, start: 0 }, { i: 0, start: 1 }, { i: 2, start: 3 }, { i: 3, start: 6 }, { i: 4, start: 8 }] },
    { n: c2.n, file: c2.file, hash: "cu", duration: 5, bytes: 500, spoken: [] },
  ];
  const m = v.buildManifest(plan, done, { voice: { id: "ngoc-huyen", name: "Ngọc Huyền" }, model: "m", sampleRate: 24000, bitrate: 48, updated: "x" });
  if (m.chapterCount !== 3 || m.chapters.length !== 1) errors.push("VieNeu: manifest phải có đúng 1 chương (bỏ chương có chữ đã đổi)");
  else if (!same(m.chapters[0], { n: 1, file: "ch002.mp3", hash: c1.hash, duration: 12.35, bytes: 1000, starts: [1, 3, 3, 6, 8] })) errors.push(`VieNeu: chương trong manifest sai: ${JSON.stringify(m.chapters[0])}`);
  if (!v.cleanManifest(m)) errors.push("VieNeu: manifest đúng mà cleanManifest chê");
  if (v.cleanManifest({ ...m, chapters: [{ ...m.chapters[0], starts: [3, 1] }] })) errors.push("VieNeu: cleanManifest phải chê giây đi lùi");

  // readDone: chỉ lấy chNNN.json có file MP3 đi kèm
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vieneu-"));
  try {
    fs.writeFileSync(path.join(dir, "ch002.json"), JSON.stringify(done[0]));
    fs.writeFileSync(path.join(dir, "ch003.json"), JSON.stringify(done[1]));
    fs.writeFileSync(path.join(dir, "ch002.mp3"), "x");
    if (!same(readDone(dir).map((d) => d.file), ["ch002.mp3"])) errors.push("VieNeu: readDone phải bỏ chương chưa có MP3");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  const r = (h) => JSON.stringify(v.parseRange(h, 1000));
  const ranges = [r(null), r("bytes=0-"), r("bytes=100-199"), r("bytes=-100"), r("bytes=900-5000"), r("bytes=1000-"), r("bytes=5-1"), r("items=0-1")];
  const wantRanges = ["null", '{"offset":0,"length":1000}', '{"offset":100,"length":100}', '{"offset":900,"length":100}', '{"offset":900,"length":100}', '"bad"', '"bad"', '"bad"'];
  if (!same(ranges, wantRanges)) errors.push(`VieNeu: đọc Range sai: ${ranges}`);
}

// Kho R2 giả có hỗ trợ đọc một khúc (range)
function rangeR2(files) {
  const store = new Map(Object.entries(files));
  return {
    head: async (key) => (store.has(key) ? { size: store.get(key).length } : null),
    get: async (key, opts) => {
      if (!store.has(key)) return null;
      const data = store.get(key);
      const body = opts?.range ? data.subarray(opts.range.offset, opts.range.offset + opts.range.length) : data;
      return { body, size: data.length };
    },
    // Đủ cho danh sách giọng: prefix + delimiter "/" -> các "thư mục" con
    list: async ({ prefix = "", delimiter } = {}) => {
      const keys = [...store.keys()].filter((k) => k.startsWith(prefix));
      if (!delimiter) return { objects: keys.map((key) => ({ key, size: store.get(key).length })), delimitedPrefixes: [], truncated: false };
      const dirs = new Set(keys.map((k) => k.slice(prefix.length)).filter((r) => r.includes(delimiter)).map((r) => prefix + r.split(delimiter)[0] + delimiter));
      return { objects: [], delimitedPrefixes: [...dirs], truncated: false };
    },
  };
}

async function checkServer(errors) {
  const mp3 = new Uint8Array(1000).map((_, i) => i % 256);
  const env = { SACH_EPUB: rangeR2({ "dev/giong/me-muoi/ngoc-huyen/ch001.mp3": mp3, "dev/giong/me-muoi/ngoc-huyen/manifest.json": new TextEncoder().encode('{"version":1}') }) };
  const call = (query, { headers = {}, base = DEV, method = "GET", e = env } = {}) => handleGiong(new Request(`${base}?${query}`, { method, headers }), e);
  const q = "sach=me-muoi&giong=ngoc-huyen&tep=";

  let res = await call(q + "ch001.mp3");
  if (res.status !== 200 || res.headers.get("Content-Type") !== "audio/mpeg" || res.headers.get("Accept-Ranges") !== "bytes" || (await res.arrayBuffer()).byteLength !== 1000) errors.push("/api/giong: phải trả nguyên MP3 (200, audio/mpeg, Accept-Ranges)");
  res = await call(q + "ch001.mp3", { headers: { Range: "bytes=100-199" } });
  const part = new Uint8Array(await res.arrayBuffer());
  if (res.status !== 206 || res.headers.get("Content-Range") !== "bytes 100-199/1000" || part.length !== 100 || part[0] !== 100) errors.push("/api/giong: tua (Range) phải trả 206 đúng khúc");
  res = await call(q + "ch001.mp3", { headers: { Range: "bytes=2000-" } });
  if (res.status !== 416 || res.headers.get("Content-Range") !== "bytes */1000") errors.push("/api/giong: Range ngoài file phải trả 416");
  res = await call(q + "ch001.mp3", { method: "HEAD" });
  if (res.status !== 200 || res.headers.get("Content-Length") !== "1000") errors.push("/api/giong: HEAD phải báo cỡ file");
  res = await call(q + "manifest.json");
  if (res.status !== 200 || !res.headers.get("Content-Type").startsWith("application/json") || res.headers.get("Cache-Control") !== "no-cache") errors.push("/api/giong: manifest phải là JSON, không giữ cũ");
  res = await call(q + "ch002.mp3");
  if (res.status !== 404) errors.push("/api/giong: chương chưa làm phải trả 404");
  for (const bad of ["sach=me-muoi&giong=ngoc-huyen&tep=../x.mp3", "sach=me-muoi&giong=../../x&tep=ch001.mp3", "sach=../x&giong=ngoc-huyen&tep=ch001.mp3"]) {
    res = await call(bad);
    if (res.status !== 400) errors.push(`/api/giong: phải chặn ${bad} (được ${res.status})`);
  }
  res = await call(q + "ch001.mp3", { base: "https://whitemathuat-library.pages.dev/api/giong" });
  if (res.status !== 404) errors.push("/api/giong: trang chính phải tìm trong ngăn main/ (ở đây không có -> 404)");
  res = await call(q + "ch001.mp3", { base: "https://la.example.com/api/giong" });
  if (res.status !== 403) errors.push("/api/giong: địa chỉ lạ phải bị chặn");
  res = await call(q + "ch001.mp3", { method: "PUT" });
  if (res.status !== 405) errors.push("/api/giong: PUT phải bị chặn");
  res = await call(q + "ch001.mp3", { method: "POST" });
  if (res.status !== 415) errors.push("/api/giong: POST không phải JSON phải bị chặn (xóa giọng đọc: tools/check_vieneu_delete.js)");
  res = await call(q + "ch001.mp3", { e: {} });
  if (res.status !== 503) errors.push("/api/giong: chưa gắn R2 phải báo 503");
  // Danh sách giọng của một cuốn (trang đọc hỏi lúc mở sách)
  res = await call("sach=me-muoi");
  const list = await res.json().catch(() => ({}));
  if (res.status !== 200 || !same(list.voices, ["ngoc-huyen"]) || res.headers.get("Cache-Control") !== "no-cache") errors.push(`/api/giong: danh sách giọng sai: ${JSON.stringify(list)}`);
  res = await call("sach=sach-khac");
  if (!same((await res.json().catch(() => ({}))).voices, [])) errors.push("/api/giong: cuốn chưa có giọng phải trả danh sách rỗng");
}

// ---------- Trang đọc (DECISIONS 41) ----------
const para = (c, i) => ({ text: `Chương ${c} đoạn ${i}. ` + "Mưa rơi trên mái ngói cũ, gió lật những tán bàng. ".repeat(8), heading: false });
const READER_BOOK = [0, 1, 2].map((c) => Array.from({ length: 4 }, (_, i) => para(c, i)));
const TITLE = (i) => `Tên chương ${i}`;
const STARTS = [1.5, 3, 5, 7.5]; // đoạn 0 bắt đầu ở 1,5 giây (trước đó là tên chương)

// Manifest giả: chương 0 và 2 có MP3; chương 1 có nhưng chữ đã đổi (hash cũ) = chưa sẵn sàng.
async function readerManifest() {
  const entry = async (n, hash) => ({ n, file: v.chapterFile(n), hash: hash ?? (await v.chapterHash(TITLE(n), READER_BOOK[n])), duration: 10, bytes: 100, starts: STARTS });
  return { version: 1, slug: "me-muoi", title: "Mê Muội", voice: { id: "ngoc-huyen", name: "Ngọc Huyền" }, model: "m", sampleRate: 24000, bitrate: 48, chapterCount: 3, updated: "x", chapters: [await entry(0), await entry(1, "cu"), await entry(2)] };
}

// fetch giả cho js/vieneu-source.js: ghi lại các địa chỉ đã hỏi
function fakeGiong(manifest, { voices = ["ngoc-huyen", "chua-xong"] } = {}) {
  const asked = [];
  const reply = (status, body) => ({ ok: status === 200, status, json: async () => body });
  const fetchFn = async (url) => {
    asked.push(url);
    const q = new URL(url, "https://x/dang-doc/").searchParams;
    if (!q.get("giong")) return reply(200, { ok: true, voices });
    if (q.get("giong") === "ngoc-huyen" && q.get("tep") === "manifest.json") return reply(200, manifest.current);
    return reply(404, { ok: false });
  };
  return { fetchFn, asked };
}

async function checkSource(errors) {
  const m = { current: await readerManifest() };
  m.current.chapters = m.current.chapters.filter((c) => c.n !== 2); // lúc mở sách chương 2 chưa làm xong
  const giong = fakeGiong(m);
  const clock = { t: 1000 };
  const src = createVieneuSource("me-muoi", { fetchFn: giong.fetchFn, now: () => clock.t });
  const voices = await src.load();
  if (!same(voices, [{ id: "vieneu:ngoc-huyen", label: "Ngọc Huyền · VieNeu (đọc sẵn)", name: "Ngọc Huyền", bytes: 200 }])) errors.push(`VieNeu trang đọc: danh sách giọng sai: ${JSON.stringify(voices)}`);
  const ch0 = await src.chapter("vieneu:ngoc-huyen", 0, TITLE(0), READER_BOOK[0]);
  if (!ch0 || !ch0.url.includes("giong=ngoc-huyen&tep=ch001.mp3&v=") || !same(ch0.starts, STARTS)) errors.push(`VieNeu trang đọc: chương có MP3 phải sẵn sàng: ${JSON.stringify(ch0)}`);
  if (await src.chapter("vieneu:ngoc-huyen", 1, TITLE(1), READER_BOOK[1])) errors.push("VieNeu trang đọc: chương có chữ đã đổi (hash khác) phải là chưa sẵn sàng");
  const changed = READER_BOOK[0].map((p, i) => (i === 1 ? { ...p, text: p.text + " Thêm." } : p));
  const src2 = createVieneuSource("me-muoi", { fetchFn: giong.fetchFn, now: () => clock.t });
  await src2.load();
  if (await src2.chapter("vieneu:ngoc-huyen", 0, TITLE(0), changed)) errors.push("VieNeu trang đọc: chữ trên trang khác lúc làm MP3 phải là chưa sẵn sàng");
  const before = giong.asked.length;
  if (await src.chapter("vieneu:ngoc-huyen", 2, TITLE(2), READER_BOOK[2])) errors.push("VieNeu trang đọc: chương chưa làm phải là chưa sẵn sàng");
  if (giong.asked.length !== before) errors.push("VieNeu trang đọc: chưa tới 5 phút không được hỏi lại manifest");
  m.current = await readerManifest(); // máy tính vừa làm xong chương 2
  clock.t += 5 * 60_000;
  if (!(await src.chapter("vieneu:ngoc-huyen", 2, TITLE(2), READER_BOOK[2]))) errors.push("VieNeu trang đọc: sau 5 phút phải hỏi lại manifest và thấy chương mới");
  if (await src.chapter("vieneu:khong-co", 0, TITLE(0), READER_BOOK[0])) errors.push("VieNeu trang đọc: giọng không có phải trả null");
  const off = createVieneuSource("me-muoi", { fetchFn: async () => { throw new Error("mất mạng"); } });
  if (!same(await off.load(), [])) errors.push("VieNeu trang đọc: mất mạng / mở từ máy phải ra danh sách rỗng");
}

async function checkPlayer(errors) {
  const expect = (name, got, want) => {
    if (JSON.stringify(got) !== JSON.stringify(want)) errors.push(`Trình phát VieNeu, ${name}: ra ${JSON.stringify(got)}, cần ${JSON.stringify(want)}`);
  };
  const giong = fakeGiong({ current: await readerManifest() });
  const source = createVieneuSource("me-muoi", { fetchFn: giong.fetchFn });
  await source.load();
  const audio = new FakeAudio();
  const asked = []; // các khúc đã hỏi Azure/Google: [giọng, chữ]
  let azure = 0; // ký tự Azure báo về để đếm lượt
  const messages = [];
  let player;
  const host = {
    chapterCount: () => READER_BOOK.length,
    chapterTitle: TITLE,
    paragraphs: async (i) => READER_BOOK[i],
    showChapter: async (i) => {
      await Promise.resolve();
      player.chapterShown(i);
    },
  };
  const fetchAudio = (text, voice) => (asked.push([voice, text]), Promise.resolve(`blob:thu/${asked.length}`));
  player = createPlayer({
    audio, host, fetchAudio, voice: "vieneu:ngoc-huyen", fallback: "vi-VN-HoaiMyNeural", vieneu: source,
    events: { onPara() {}, onState() {}, onMessage: (t) => messages.push(t), onAzureChars: (n) => (azure += n) },
  });
  const file = () => (/tep=(ch\d+\.mp3)/.exec(audio.src) ?? [])[1] ?? (audio.src.startsWith("blob:thu/") ? "azure" : "im lặng");
  const tick = async (t) => {
    audio.currentTime = t;
    audio.dispatchEvent(new Event("timeupdate"));
    await settle();
  };

  player.playFrom(0);
  await settle();
  expect("phát MP3 chương 1", [file(), audio.paused, player.state().playing, asked.length], ["ch001.mp3", false, true, 0]);
  expect("tên chương trước đoạn 0", player.state().para, 0);
  await tick(5.2);
  expect("đoạn theo giây thật", player.state().para, 2);
  const srcCount = audio.srcs.length;
  player.playFrom(3);
  await settle();
  expect("bấm đoạn = tua (không tải lại file)", [audio.srcs.length, audio.currentTime, player.state().para, audio.paused], [srcCount, 7.5, 3, false]);
  expect("thanh tiến độ thật", player.clock(), { duration: 10, position: 7.5 });
  expect("kéo thanh màn hình khóa", [player.seekTo(3.2), player.state().para], [true, 1]);
  player.setRate(1.5);
  expect("tốc độ", audio.playbackRate, 1.5);
  player.skip(-15);
  expect("lùi 15 giây trong chương", audio.currentTime, 0);
  expect("không đếm lượt Azure khi nghe MP3", [asked.length, azure], [0, 0]);

  // Hết chương 1 -> chương 2 chưa có MP3 (hash cũ): đọc bằng HoàiMy + dòng nhắc
  audio.finish();
  await settle();
  expect("chương chưa có MP3 -> giọng dự phòng", [player.state().chapter, file(), asked[0]?.[0], asked[0]?.[1].split("\n")[0]], [1, "azure", "vi-VN-HoaiMyNeural", "Tên chương 1"]);
  expect("dòng nhắc", messages.at(-1), "Chương này chưa có giọng VieNeu, đang đọc bằng HoàiMy.");
  expect("giọng đã chọn vẫn là VieNeu", player.state().voice, "vieneu:ngoc-huyen");
  if (azure === 0) errors.push("Trình phát VieNeu: chương đọc bằng HoàiMy vẫn phải đếm lượt Azure");
  for (let n = 0; n < 10 && file() === "azure"; n++) {
    audio.finish();
    await settle();
  }
  expect("tới chương có MP3 -> quay lại MP3", [player.state().chapter, file(), audio.paused, messages.at(-1)], [2, "ch003.mp3", false, ""]);
  expect("không đọc trước chương có MP3 bằng Azure", asked.filter(([, t]) => t.startsWith("Tên chương 2")).length, 0);

  // Nhớ chỗ nghe: giọng "vieneu:..." được nhận (trình duyệt + máy chủ dùng chung cleanPosition)
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, val) => store.set(k, String(val)), removeItem: (k) => store.delete(k) };
  const posts = [];
  const fetchFn = async (url, opts) => (opts?.method === "POST" && posts.push(JSON.parse(opts.body)), { ok: true, json: async () => ({ ok: true }) });
  const sync = createPositionSync("me-muoi", { fetchFn, storage, now: () => 5000 });
  await tick(5.2);
  sync.note(player.state(), true);
  expect("chỗ nghe lưu trong máy", sync.local(), { chapter: 2, para: 2, voice: "vieneu:ngoc-huyen", rate: 1.5, at: 5000 });
  expect("chỗ nghe gửi lên máy chủ", [posts.length, posts[0]?.voice], [1, "vieneu:ngoc-huyen"]);
  if (!cleanPosition({ chapter: 2, para: 2, voice: "vieneu:ngoc-huyen", at: 5000 }, 9000)) errors.push("Chỗ nghe: phải nhận giọng vieneu:<giọng>");
  if (cleanPosition({ chapter: 2, para: 2, voice: "vieneu:../x", at: 5000 }, 9000)) errors.push("Chỗ nghe: phải chê giọng vieneu lạ");
  if (!isVieneuVoice("vieneu:ngoc-huyen") || isVieneuVoice("vi-VN-HoaiMyNeural")) errors.push("isVieneuVoice sai");

  // Đổi sang giọng thường rồi quay lại VieNeu: giọng thường đó thành giọng dự phòng
  player.setVoice("vi-VN-NamMinhNeural");
  await settle();
  expect("giọng thường đọc cả chương có MP3", [file(), asked.at(-1)[0]], ["azure", "vi-VN-NamMinhNeural"]);
  player.setVoice("vieneu:ngoc-huyen");
  await settle();
  expect("quay lại VieNeu", file(), "ch003.mp3");
  const n = asked.length;
  player.goTo(1, 0, true);
  await settle();
  expect("dự phòng = giọng thường chọn gần nhất", [asked[n]?.[0], messages.at(-1)], ["vi-VN-NamMinhNeural", "Chương này chưa có giọng VieNeu, đang đọc bằng NamMinh."]);
  player.pause();
  await settle();
  // Dừng rồi đặt sẵn chỗ ở chương có MP3: bấm phát -> MP3 từ đúng giây
  player.goTo(0, 2, false);
  await settle();
  player.toggle();
  await settle();
  expect("phát từ chỗ đặt sẵn", [file(), audio.currentTime], ["ch001.mp3", 5]);
}

// Màn hình khóa khi đang phát MP3: thanh dùng giây thật, kéo thanh = tua đúng giây
function checkMediaClock(errors) {
  const positions = [];
  const handlers = {};
  const ms = { setActionHandler: (name, fn) => (handlers[name] = fn), setPositionState: (p) => positions.push(p) };
  const saved = { nav: Object.getOwnPropertyDescriptor(globalThis, "navigator"), loc: globalThis.location, meta: globalThis.MediaMetadata };
  Object.defineProperty(globalThis, "navigator", { value: { mediaSession: ms }, configurable: true });
  globalThis.location = { href: "https://x/dang-doc/doc.html" };
  globalThis.MediaMetadata = class {};
  try {
    const calls = [];
    const player = { state: () => ({ chapter: 0, playing: true, rate: 1 }), clock: () => ({ duration: 300, position: 42 }), seekTo: (t) => (calls.push(`seek ${t}`), true), playFrom: (i) => calls.push(`from ${i}`), cue: () => {} };
    const media = setupMediaSession({ info: { slug: "thu", title: "T" }, host: { chapterCount: () => 1, chapterTitle: () => "C" }, player, paras: () => [{ text: "abc" }] });
    media.position(0, 1.2);
    handlers.seekto({ seekTime: 120 });
    if (!same(positions.at(-1), { duration: 300, position: 42, playbackRate: 1.2 })) errors.push(`Màn hình khóa VieNeu: thanh phải dùng giây thật: ${JSON.stringify(positions.at(-1))}`);
    if (!same(calls, ["seek 120"])) errors.push(`Màn hình khóa VieNeu: kéo thanh phải tua đúng giây: ${calls}`);
  } finally {
    if (saved.nav) Object.defineProperty(globalThis, "navigator", saved.nav);
    globalThis.location = saved.loc;
    globalThis.MediaMetadata = saved.meta;
  }
}

// Các file chạy trên máy tính có mặt, nút bấm một lần trỏ đúng chỗ
function checkFiles(errors) {
  const dir = path.join(ROOT_DIR, "tools", "vieneu");
  for (const f of ["make_audio.py", "plan.js", "doc-ca-cuon.cmd", "README.md"]) {
    if (!fs.existsSync(path.join(dir, f))) errors.push(`VieNeu: thiếu tools/vieneu/${f}`);
  }
  const cmd = fs.existsSync(path.join(dir, "doc-ca-cuon.cmd")) ? fs.readFileSync(path.join(dir, "doc-ca-cuon.cmd"), "utf-8") : "";
  if (!cmd.includes("make_audio.py")) errors.push("VieNeu: doc-ca-cuon.cmd phải gọi make_audio.py");
}

export async function checkVieneu() {
  const errors = [];
  const plan = await checkPlan(errors);
  checkMaths(errors, plan);
  await checkServer(errors);
  checkFiles(errors);
  try {
    await checkSource(errors);
    await checkPlayer(errors);
    checkMediaClock(errors);
  } catch (e) {
    errors.push(`Kiểm tra VieNeu trên trang đọc bị lỗi: ${e.stack}`);
  }
  return errors;
}
