// Kiểm tra "nhớ chỗ đang nghe" của trang Đang đọc (bước C), không cần mạng, không cần Cloudflare:
// 1. Phần tính toán (js/position-helpers.js): kiểm tra dữ liệu, chỗ mới hơn thắng, gửi thưa, dòng "Nghe tiếp".
// 2. Máy chủ functions/api/position.js với kho KV giả: lưu, đọc, chưa gắn kho, dữ liệu sai, trang lạ.
// 3. Phần trình duyệt js/listen-position.js với localStorage + máy chủ giả: nhớ trong máy, gửi tối đa
//    1 lần/phút khi đang nghe, gửi ngay khi dừng, chưa gắn kho thì thôi gửi, chỗ mới hơn thắng.
// 4. Trang đọc có nút "Nghe tiếp".
// Trả về danh sách lỗi (rỗng = ổn). Được gọi từ check.js.
import path from "node:path";
import { ROOT_DIR, readText } from "./utils.js";
import * as h from "../js/position-helpers.js";
import { handlePosition } from "../functions/api/position.js";
import { createPositionSync } from "../js/listen-position.js";

const BASE = "https://whitemathuat-library.pages.dev";
const NOW = Date.UTC(2026, 11, 5, 12, 0, 0);

function makeExpect(errors) {
  return (name, got, want) => {
    const a = JSON.stringify(got);
    const b = JSON.stringify(want);
    if (a !== b) errors.push(`Nhớ chỗ nghe, ${name}: ra ${a}, cần ${b}`);
  };
}

// ---------- 1. Phần tính toán ----------
function checkHelpers(errors) {
  const expect = makeExpect(errors);
  const good = { chapter: 3, para: 12, voice: "vi-VN-HoaiMyNeural", rate: 1.25, at: NOW - 1000 };
  expect("chỗ đúng", h.cleanPosition(good, NOW), good);
  expect("chỉ chương + đoạn", h.cleanPosition({ chapter: 0, para: 0, at: NOW }, NOW), { chapter: 0, para: 0, at: NOW });
  expect("bỏ phần lạ", h.cleanPosition({ ...good, extra: "x".repeat(50) }, NOW), good);
  const bad = [
    ["chương âm", { ...good, chapter: -1 }],
    ["đoạn lẻ", { ...good, para: 1.5 }],
    ["đoạn là chữ", { ...good, para: "3" }],
    ["chương quá lớn", { ...good, chapter: h.MAX_CHAPTER + 1 }],
    ["giọng lạ", { ...good, voice: "vi-VN-Fake" }],
    ["tốc độ lạ", { ...good, rate: 3 }],
    ["thiếu giờ", { chapter: 1, para: 1 }],
    ["giờ ở tương lai xa", { ...good, at: NOW + 3600_000 }],
    ["không phải object", [1, 2]],
    ["null", null],
  ];
  for (const [name, raw] of bad) expect(`chặn ${name}`, h.cleanPosition(raw, NOW), null);

  // Chỗ mới hơn thắng
  const a = { chapter: 1, para: 2, at: 100 };
  const b = { chapter: 5, para: 0, at: 200 };
  expect("máy chủ mới hơn", h.newerPosition(a, b), b);
  expect("máy này mới hơn", h.newerPosition(b, a), b);
  expect("bằng nhau giữ máy này", h.newerPosition(a, { ...b, at: 100 }), a);
  expect("chưa có máy chủ", h.newerPosition(a, null), a);
  expect("chưa có máy này", h.newerPosition(null, b), b);
  expect("chưa có gì", h.newerPosition(null, null), null);

  // Gửi thưa
  const pos = { chapter: 1, para: 9, at: NOW };
  expect("lần đầu gửi", h.shouldSend({ pos, lastSent: null, lastSentAt: 0, now: NOW, force: false }), true);
  expect("chưa đủ 1 phút", h.shouldSend({ pos, lastSent: { ...pos, para: 3 }, lastSentAt: NOW - 30_000, now: NOW, force: false }), false);
  expect("đủ 1 phút", h.shouldSend({ pos, lastSent: { ...pos, para: 3 }, lastSentAt: NOW - 60_000, now: NOW, force: false }), true);
  expect("dừng: gửi ngay", h.shouldSend({ pos, lastSent: { ...pos, para: 3 }, lastSentAt: NOW - 1000, now: NOW, force: true }), true);
  expect("chỗ không đổi: không gửi", h.shouldSend({ pos, lastSent: { ...pos, at: 1 }, lastSentAt: 0, now: NOW, force: true }), false);

  // Dòng "Nghe tiếp"
  expect("nhắc chương khác", h.resumeLabel({ chapter: 4, para: 11 }, 0), "Nghe tiếp từ chương 5, đoạn 12");
  expect("nhắc chương khác, đầu chương", h.resumeLabel({ chapter: 4, para: 0 }, 0), "Nghe tiếp từ chương 5");
  expect("nhắc cùng chương", h.resumeLabel({ chapter: 2, para: 6 }, 2), "Nghe tiếp từ đoạn 7");
  expect("đầu chương đang hiện: không nhắc", h.resumeLabel({ chapter: 2, para: 0 }, 2), "");
  expect("chưa có chỗ: không nhắc", h.resumeLabel(null, 0), "");

  // Kiểu cũ (chỉ số chương)
  expect("kiểu cũ", h.fromOldChapter("3"), { chapter: 3, para: 0, at: 0 });
  expect("kiểu cũ trống", [h.fromOldChapter(null), h.fromOldChapter(""), h.fromOldChapter("x")], [null, null, null]);

  // Thanh tiến độ màn hình khóa (15 ký tự = 1 giây)
  const paras = [{ text: "a".repeat(150) }, { text: "b".repeat(300) }, { text: "c".repeat(150) }];
  expect("đồng hồ chương", h.chapterClock(paras, 1), { duration: 40, position: 10 });
  expect("đồng hồ chương trống", h.chapterClock([], 0), { duration: 1, position: 0 });
  expect("giây -> đoạn", [0, 9.9, 10, 29, 31, 999].map((s) => h.paraAtSecond(paras, s)), [0, 0, 1, 1, 2, 2]);
}

// ---------- 2. Máy chủ với kho KV giả ----------
function fakeKv(initial = {}) {
  const data = new Map(Object.entries(initial));
  const puts = [];
  return {
    data,
    puts,
    async get(key) {
      return data.get(key) ?? null;
    },
    async put(key, value) {
      puts.push(key);
      data.set(key, value);
    },
  };
}

async function call({ method = "POST", body, query = "", env, headers = {} }) {
  const init = { method, headers: { "Content-Type": "application/json", Origin: BASE, ...headers } };
  if (method === "POST") init.body = typeof body === "string" ? body : JSON.stringify(body);
  const res = await handlePosition(new Request(`${BASE}/api/position${query}`, init), env, NOW);
  return { status: res.status, data: await res.json() };
}

async function checkServer(errors) {
  const expect = makeExpect(errors);
  const kv = fakeKv();
  const env = { VI_TRI: kv };
  const body = { slug: "giam-cam", chapter: 2, para: 7, voice: "vi-VN-NamMinhNeural", rate: 1.5, at: NOW - 5000 };

  const empty = await call({ method: "GET", query: "?sach=giam-cam", env, headers: { "Content-Type": "" } });
  expect("máy chủ: chưa lưu gì", [empty.status, empty.data], [200, { ok: true, position: null }]);

  const saved = await call({ body, env });
  const want = { chapter: 2, para: 7, voice: "vi-VN-NamMinhNeural", rate: 1.5, at: NOW }; // giờ máy chủ
  expect("máy chủ: lưu", [saved.status, saved.data], [200, { ok: true, saved: true, counted: false, position: want }]);
  expect("máy chủ: dòng trong kho", JSON.parse(kv.data.get("pos:giam-cam")), want);

  const read = await call({ method: "GET", query: "?sach=giam-cam", env });
  expect("máy chủ: đọc lại", read.data, { ok: true, position: want });

  const again = await call({ body: { ...body, at: NOW }, env });
  expect("máy chủ: cùng chỗ thì không ghi lại", [again.data.saved, kv.puts.length], [false, 1]);

  const moved = await call({ body: { slug: "giam-cam", chapter: 3, para: 0, at: NOW }, env });
  expect("máy chủ: chỗ mới ghi đè", [moved.data.saved, JSON.parse(kv.data.get("pos:giam-cam")).chapter, kv.puts.length], [true, 3, 2]);

  const broken = fakeKv({ "pos:hong": "{không phải json" });
  const brokenRead = await call({ method: "GET", query: "?sach=hong", env: { VI_TRI: broken } });
  expect("máy chủ: dòng hỏng coi như chưa có", brokenRead.data, { ok: true, position: null });

  // Lỗi: [tên, kết quả, status, code]
  const cases = [
    ["chưa gắn kho (GET)", await call({ method: "GET", query: "?sach=giam-cam", env: {} }), 503, "setup"],
    ["chưa gắn kho (POST)", await call({ body, env: {} }), 503, "setup"],
    ["tên sách sai (GET)", await call({ method: "GET", query: "?sach=../x", env }), 400, "input"],
    ["thiếu tên sách (GET)", await call({ method: "GET", env }), 400, "input"],
    ["tên sách sai (POST)", await call({ body: { ...body, slug: "Ten Sach" }, env }), 400, "input"],
    ["đoạn âm", await call({ body: { ...body, para: -2 }, env }), 400, "input"],
    ["chương là chữ", await call({ body: { ...body, chapter: "1" }, env }), 400, "input"],
    ["giọng lạ", await call({ body: { ...body, voice: "x" }, env }), 400, "input"],
    ["giờ tương lai", await call({ body: { ...body, at: NOW + 86_400_000 }, env }), 400, "input"],
    ["trang lạ gửi tới", await call({ body, env, headers: { Origin: "https://evil.example" } }), 403, "input"],
    ["trang lạ đọc", await call({ method: "GET", query: "?sach=giam-cam", env, headers: { Origin: "https://evil.example" } }), 403, "input"],
    ["không phải JSON", await call({ body, env, headers: { "Content-Type": "text/plain" } }), 415, "input"],
    ["JSON hỏng", await call({ body: "{hỏng", env }), 400, "input"],
    ["quá lớn", await call({ body: { ...body, pad: "x".repeat(2000) }, env }), 413, "input"],
    ["gọi bằng PUT", await call({ method: "PUT", env }), 405, "input"],
  ];
  for (const [name, r, status, code] of cases) {
    if (r.status !== status || r.data?.code !== code || r.data?.ok !== false || !r.data?.message) {
      errors.push(`Nhớ chỗ nghe, máy chủ (${name}): ra ${r.status} ${JSON.stringify(r.data)}, cần ${status} code ${code}`);
    }
  }
  expect("máy chủ: lỗi không ghi kho", kv.puts.length, 2);
}

// ---------- 3. Phần trình duyệt ----------
function fakeStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
  };
}

// Máy chủ giả nối thẳng vào functions/api/position.js (giờ máy chủ = clock.t).
function fakeServer(env, clock) {
  const posts = [];
  const fetchFn = async (url, init = {}) => {
    const full = new URL(url, `${BASE}/dang-doc/doc.html`);
    if (init.method === "POST") posts.push({ body: JSON.parse(init.body), keepalive: init.keepalive });
    const headers = { Origin: BASE, ...(init.headers ?? {}) };
    return handlePosition(new Request(full, { method: init.method ?? "GET", headers, body: init.body }), env, clock.t);
  };
  return { fetchFn, posts };
}

const settle = () => new Promise((r) => setTimeout(r, 5));

async function checkClient(errors) {
  const expect = makeExpect(errors);
  const clock = { t: NOW };
  const now = () => clock.t;
  const state = (chapter, para) => ({ chapter, para, playing: true, voice: "vi-VN-HoaiMyNeural", rate: 1 });

  // Có kho: đang nghe gửi tối đa 1 lần/phút, dừng thì gửi ngay
  const kv = fakeKv();
  const server = fakeServer({ VI_TRI: kv }, clock);
  const storage = fakeStorage({ "dang-doc:sach-a": "4" }); // kiểu cũ: chỉ số chương
  const sync = createPositionSync("sach-a", { fetchFn: server.fetchFn, storage, now });
  expect("trình duyệt: đọc kiểu cũ", sync.local(), { chapter: 4, para: 0, at: 0 });
  expect("trình duyệt: máy chủ trống -> chỗ trong máy", await sync.best(), { chapter: 4, para: 0, at: 0 });

  sync.note(state(4, 1));
  await settle();
  expect("trình duyệt: lần đầu gửi luôn", server.posts.length, 1);
  expect("trình duyệt: gửi kiểu keepalive", server.posts[0].keepalive, true);
  expect("trình duyệt: bỏ chỗ kiểu cũ", storage.getItem("dang-doc:sach-a"), null);
  for (let p = 2; p < 10; p++) {
    clock.t += 5000; // mỗi đoạn 5 giây
    sync.note(state(4, p));
  }
  await settle();
  expect("trình duyệt: trong 1 phút không gửi thêm", server.posts.length, 1);
  expect("trình duyệt: trong máy luôn mới nhất", sync.local().para, 9);
  clock.t += 30_000;
  sync.note(state(4, 10));
  await settle();
  expect("trình duyệt: qua 1 phút gửi tiếp", server.posts.length, 2);
  clock.t += 2000;
  sync.note({ ...state(4, 11), playing: false }, true);
  await settle();
  expect("trình duyệt: dừng là gửi ngay", [server.posts.length, JSON.parse(kv.data.get("pos:sach-a")).para], [3, 11]);
  sync.note({ ...state(4, 11), playing: false }, true);
  await settle();
  expect("trình duyệt: chỗ không đổi không gửi lại", server.posts.length, 3);
  expect("trình duyệt: giờ trong máy = giờ máy chủ", sync.local().at, JSON.parse(kv.data.get("pos:sach-a")).at);

  // Máy khác (B) nghe tiếp sau đó: mở lại máy A -> chỗ của máy chủ mới hơn thắng
  clock.t += 600_000;
  const storageB = fakeStorage();
  const syncB = createPositionSync("sach-a", { fetchFn: server.fetchFn, storage: storageB, now });
  expect("máy B: lấy chỗ từ máy chủ", (await syncB.best())?.para, 11);
  syncB.note({ ...state(6, 3), playing: false }, true);
  await settle();
  clock.t += 60_000;
  const syncA = createPositionSync("sach-a", { fetchFn: server.fetchFn, storage, now });
  expect("máy A mở lại: chỗ máy B mới hơn thắng", await syncA.best(), { chapter: 6, para: 3, voice: "vi-VN-HoaiMyNeural", rate: 1, at: clock.t - 60_000 });
  // Máy A nghe tiếp ngay trong máy (chưa gửi): chỗ trong máy mới hơn thắng
  syncA.note(state(6, 9));
  await settle();
  storage.setItem("dang-doc:pos:sach-a", JSON.stringify({ chapter: 7, para: 1, at: clock.t + 1000 }));
  expect("máy A: chỗ trong máy mới hơn thắng", (await syncA.best())?.chapter, 7);

  // Chưa gắn kho: lặng lẽ chỉ nhớ trong máy, thôi gửi
  const noKv = fakeServer({}, clock);
  const storageC = fakeStorage();
  const syncC = createPositionSync("sach-c", { fetchFn: noKv.fetchFn, storage: storageC, now });
  expect("chưa gắn kho: best = chỗ trong máy", await syncC.best(), null);
  syncC.note(state(1, 2), true);
  syncC.note(state(1, 3), true);
  await settle();
  expect("chưa gắn kho: không gửi", noKv.posts.length, 0);
  expect("chưa gắn kho: vẫn nhớ trong máy", syncC.local()?.para, 3);

  // Mất mạng: không lỗi, vẫn nhớ trong máy
  const syncD = createPositionSync("sach-d", { fetchFn: async () => { throw new Error("mất mạng"); }, storage: fakeStorage(), now });
  expect("mất mạng: best", await syncD.best(), null);
  syncD.note(state(0, 4), true);
  await settle();
  expect("mất mạng: vẫn nhớ trong máy", syncD.local()?.para, 4);
  syncD.forget();
  expect("quên sách", syncD.local(), null);
}

// ---------- 4. Trang đọc ----------
function checkPage(errors) {
  const html = readText(path.join(ROOT_DIR, "dang-doc", "doc.html"));
  for (const id of ["resume", "resume-text"]) {
    if (!html.includes(`id="${id}"`)) errors.push(`Trang đọc thiếu nút nghe tiếp #${id}`);
  }
}

export async function checkPosition() {
  const errors = [];
  try {
    checkHelpers(errors);
    await checkServer(errors);
    await checkClient(errors);
    checkPage(errors);
  } catch (e) {
    errors.push(`Kiểm tra nhớ chỗ nghe bị lỗi: ${e.stack}`);
  }
  return errors;
}

// Chạy riêng: node tools/check_position.js
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const errors = await checkPosition();
  console.log(errors.length ? errors.join("\n") : "Nhớ chỗ nghe: ổn");
  process.exit(errors.length ? 1 : 0);
}
