// Kiểm tra đếm ước chừng lượt giọng Azure (bước D phần 2), không cần mạng, không cần Cloudflare/Azure:
// 1. Phần tính toán (js/azure-usage.js): tháng UTC, đếm ký tự (chữ Trung/Nhật/Hàn = 2), sổ tạm trong máy,
//    máy chủ cộng một lần gửi đúng một lần (gửi lại cùng mã thì không cộng), sang tháng mới đếm lại, lời nhắc 80%.
// 2. Máy chủ /api/position với kho KV giả: cộng ký tự vào chính dòng pos:<slug>, chỗ không đổi vẫn cộng
//    (giữ giờ cũ), phần azure sai dạng bị bỏ qua, GET &azure=1 trả tổng tháng này của mọi cuốn.
// 3. Trình duyệt (js/listen-position.js): ký tự vào sổ tạm, gửi kèm chỗ nghe, mất mạng thì giữ lại và gửi
//    lại đúng mã cũ, ước tính = máy chủ + phần chưa gửi.
// 4. Trình phát (<audio> giả): giọng Azure báo số ký tự mỗi khúc tải về, giọng Google không báo.
// 5. Trang đọc có dòng nhắc #pl-quota.
// Trả về danh sách lỗi (rỗng = ổn). Được gọi từ check.js.
import path from "node:path";
import { ROOT_DIR, readText } from "./utils.js";
import * as a from "../js/azure-usage.js";
import { handlePosition } from "../functions/api/position.js";
import { createPositionSync } from "../js/listen-position.js";
import { createPlayer } from "../js/voice-player.js";
import { FakeAudio, settle } from "./check_voice.js";

const BASE = "https://whitemathuat-library.pages.dev";
const NOW = Date.UTC(2026, 11, 6, 12); // 12:00 UTC 6/12/2026

function makeExpect(errors) {
  return (name, got, want) => {
    const x = JSON.stringify(got);
    const y = JSON.stringify(want);
    if (x !== y) errors.push(`Đếm Azure, ${name}: ra ${x}, cần ${y}`);
  };
}

// ---------- 1. Phần tính toán ----------
function checkHelpers(errors) {
  const expect = makeExpect(errors);
  expect("tháng UTC", a.azureMonth(NOW), "2026-12");
  expect("23:00 UTC 31/12 vẫn tháng 12", a.azureMonth(Date.UTC(2026, 11, 31, 23)), "2026-12");
  expect("ký tự tiếng Việt", a.azureChars("Mưa rơi."), 8);
  expect("chữ Trung tính 2", a.azureChars("你好!"), 5);
  expect("chữ rỗng", a.azureChars(null), 0);

  expect("lần gửi đúng", a.cleanAzureBatch({ id: "abc123", chars: 500 }), { id: "abc123", chars: 500 });
  expect("mã sai", a.cleanAzureBatch({ id: "A!", chars: 500 }), null);
  expect("số âm", a.cleanAzureBatch({ id: "abc123", chars: -1 }), null);
  expect("quá nhiều một lần", a.cleanAzureBatch({ id: "abc123", chars: a.MAX_AZURE_DELTA + 1 }), null);

  const first = a.addAzure(null, { id: "abc123", chars: 100 }, NOW);
  expect("cộng lần đầu", first, { azure: { month: "2026-12", chars: 100, last: "abc123" }, counted: true });
  expect("cùng mã: không cộng hai lần", a.addAzure(first.azure, { id: "abc123", chars: 100 }, NOW).counted, false);
  expect("mã mới: cộng tiếp", a.addAzure(first.azure, { id: "def456", chars: 50 }, NOW).azure.chars, 150);
  expect("sang tháng mới: đếm lại", a.addAzure(first.azure, { id: "def456", chars: 50 }, Date.UTC(2027, 0, 1, 1)).azure, { month: "2027-01", chars: 50, last: "def456" });
  expect("tổng các cuốn tháng này", a.sumAzure([JSON.stringify({ azure: first.azure }), "{hỏng", null, { azure: { month: "2026-11", chars: 9, last: "" } }], NOW), 100);

  // Sổ tạm trong máy
  let t = a.freshTally(null, NOW);
  expect("sổ trống", t, { month: "2026-12", pending: 0, batch: null });
  t = a.tallyAdd(a.tallyAdd(t, 300, NOW), 200, NOW);
  expect("cộng vào sổ", t.pending, 500);
  const next = a.tallyNext(t, () => "lan1xx", NOW);
  expect("gom thành một lần gửi", [next.batch, next.tally.pending], [{ id: "lan1xx", chars: 500 }, 0]);
  const during = a.tallyAdd(next.tally, 40, NOW);
  expect("đang gửi: gửi lại đúng lần cũ", a.tallyNext(during, () => "khac22", NOW).batch, { id: "lan1xx", chars: 500 });
  const done = a.tallyDone(during, "lan1xx", NOW);
  expect("gửi xong: bỏ lần cũ, giữ phần mới", [done.batch, done.pending, a.tallyUnsent(done)], [null, 40, 40]);
  expect("sổ tháng trước bị bỏ", a.freshTally(JSON.stringify({ month: "2026-11", pending: 99, batch: null }), NOW).pending, 0);
  expect("mã ngẫu nhiên đúng dạng", a.cleanAzureBatch({ id: a.newBatchId(), chars: 1 }) !== null, true);

  // Hiển thị
  expect("dưới 80%: không nhắc", a.azureWarning(399_999, "vi"), "");
  expect("80% sách tiếng Việt", a.azureWarning(400_000, "vi"), "Azure sắp hết lượt tháng này (còn khoảng 100.000 ký tự). Khi hết sẽ tự chuyển sang giọng Google.");
  expect("80% sách tiếng Anh", a.azureWarning(450_400, "en"), "Azure sắp hết lượt tháng này (còn khoảng 50.000 ký tự).");
  expect("đã hết", a.azureWarning(510_000, "en"), "Azure có lẽ đã hết lượt tháng này.");
  expect("còn rất ít", a.azureWarning(499_500, "en").includes("chưa tới 1.000"), true);
  expect("cho mục Dung lượng", a.readAzureUsage(50_000, NOW), { month: "2026-12", used: 50_000, free: 500_000, percent: 10 });
}

// ---------- 2. Máy chủ ----------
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
    async list({ prefix }) {
      return { keys: [...data.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true };
    },
  };
}

async function call(env, { method = "POST", body, query = "" }, now = NOW) {
  const init = { method, headers: { "Content-Type": "application/json", Origin: BASE } };
  if (method === "POST") init.body = JSON.stringify(body);
  const res = await handlePosition(new Request(`${BASE}/api/position${query}`, init), env, now);
  return { status: res.status, data: await res.json() };
}

async function checkServer(errors) {
  const expect = makeExpect(errors);
  const kv = fakeKv({ "pos:khac": JSON.stringify({ chapter: 0, para: 0, at: 1, azure: { month: "2026-12", chars: 1000, last: "zzz999" } }) });
  const env = { VI_TRI: kv };
  const place = { slug: "sach-a", chapter: 1, para: 2, at: NOW };
  const row = () => JSON.parse(kv.data.get("pos:sach-a"));

  const r1 = await call(env, { body: { ...place, azure: { id: "abc123", chars: 700 } } });
  expect("lưu chỗ + cộng ký tự", [r1.data.saved, r1.data.counted, row().azure], [true, true, { month: "2026-12", chars: 700, last: "abc123" }]);
  expect("không có azure trong câu trả lời position", "azure" in r1.data.position, false);

  const r2 = await call(env, { body: { ...place, azure: { id: "abc123", chars: 700 } } }, NOW + 5000);
  expect("gửi lại cùng mã: không ghi, không cộng", [r2.data.saved, r2.data.counted, row().azure.chars, kv.puts.length], [false, false, 700, 1]);

  const r3 = await call(env, { body: { ...place, azure: { id: "def456", chars: 300 } } }, NOW + 9000);
  expect("chỗ không đổi, ký tự mới: cộng, giữ giờ cũ", [r3.data.saved, r3.data.counted, row().azure.chars, row().at], [true, true, 1000, NOW]);

  const r4 = await call(env, { body: { ...place, chapter: 2, azure: { id: "BAD!", chars: 5 } } }, NOW + 20000);
  expect("azure sai dạng: bỏ qua, chỗ vẫn lưu, giữ số cũ", [r4.status, r4.data.counted, row().chapter, row().azure.chars], [200, false, 2, 1000]);

  const g = await call(env, { method: "GET", query: "?sach=sach-a&azure=1" });
  expect("GET &azure=1: tổng mọi cuốn tháng này", g.data.azure, { month: "2026-12", used: 2000 });
  const plain = await call(env, { method: "GET", query: "?sach=sach-a" });
  expect("GET thường: không có azure", "azure" in plain.data, false);

  // Dòng kiểu cũ (chưa có azure) vẫn đọc và cộng được
  const old = fakeKv({ "pos:cu": JSON.stringify({ chapter: 4, para: 1, at: 5 }) });
  await call({ VI_TRI: old }, { body: { slug: "cu", chapter: 4, para: 1, at: NOW, azure: { id: "abc123", chars: 10 } } });
  expect("dòng kiểu cũ: thêm phần azure", JSON.parse(old.data.get("pos:cu")), { chapter: 4, para: 1, at: 5, azure: { month: "2026-12", chars: 10, last: "abc123" } });
}

// ---------- 3. Trình duyệt ----------
function fakeStorage() {
  const data = new Map();
  return { data, getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k) };
}

async function checkClient(errors) {
  const expect = makeExpect(errors);
  const kv = fakeKv();
  const env = { VI_TRI: kv };
  const clock = { t: NOW };
  let offline = false;
  const posts = [];
  const fetchFn = async (url, init = {}) => {
    if (offline) throw new Error("mất mạng");
    if (init.method === "POST") posts.push(JSON.parse(init.body));
    const full = new URL(url, `${BASE}/dang-doc/doc.html`);
    return handlePosition(new Request(full, { method: init.method ?? "GET", headers: { Origin: BASE, ...(init.headers ?? {}) }, body: init.body }), env, clock.t);
  };
  let n = 0;
  const storage = fakeStorage();
  const sync = createPositionSync("sach-a", { fetchFn, storage, now: () => clock.t, makeId: () => `lan${++n}xxx` });
  const state = { chapter: 0, para: 3, voice: "vi-VN-HoaiMyNeural", rate: 1 };

  await sync.best();
  expect("máy chủ trống: ước tính 0", sync.azureEstimate(), 0);
  sync.note(state, true);
  await settle();
  sync.countAzure(400);
  sync.countAzure(100);
  expect("ước tính gồm phần chưa gửi", sync.azureEstimate(), 500);
  sync.note(state, true); // dừng, chỗ không đổi nhưng còn ký tự chưa báo -> vẫn gửi
  await settle();
  expect("gửi kèm chỗ nghe", posts.at(-1).azure, { id: "lan1xxx", chars: 500 });
  expect("máy chủ đã cộng", JSON.parse(kv.data.get("pos:sach-a")).azure.chars, 500);
  expect("gửi xong: sổ trống", JSON.parse(storage.getItem("dang-doc:azure:sach-a")).batch, null);
  sync.note(state, true);
  await settle();
  expect("không còn gì: không gửi thêm", posts.length, 2);

  // Mất mạng: lần gửi nằm lại trong sổ, có mạng thì gửi lại đúng mã cũ
  sync.countAzure(80);
  offline = true;
  sync.note(state, true);
  await settle();
  expect("mất mạng: lần gửi còn trong sổ", JSON.parse(storage.getItem("dang-doc:azure:sach-a")).batch, { id: "lan2xxx", chars: 80 });
  offline = false;
  sync.countAzure(20);
  sync.note(state, true);
  await settle();
  expect("có mạng: gửi lại đúng mã cũ", posts.at(-1).azure, { id: "lan2xxx", chars: 80 });
  expect("phần mới vẫn còn chờ", JSON.parse(storage.getItem("dang-doc:azure:sach-a")).pending, 20);
  expect("máy chủ: 580", JSON.parse(kv.data.get("pos:sach-a")).azure.chars, 580);

  // Mở lại trang: ước tính = máy chủ + phần chưa gửi
  const again = createPositionSync("sach-a", { fetchFn, storage, now: () => clock.t });
  await again.best();
  expect("mở lại: ước tính", again.azureEstimate(), 600);
  again.forget();
  expect("quên sách: bỏ cả sổ tạm", storage.getItem("dang-doc:azure:sach-a"), null);

  // Chưa hỏi được máy chủ: chưa biết
  const unknown = createPositionSync("sach-b", { fetchFn: async () => { throw new Error("mất mạng"); }, storage: fakeStorage(), now: () => clock.t });
  await unknown.best();
  expect("chưa hỏi được: null", unknown.azureEstimate(), null);
}

// ---------- 4. Trình phát ----------
async function checkPlayer(errors) {
  const expect = makeExpect(errors);
  const paras = [{ text: "Mưa rơi trên mái ngói cũ. ".repeat(10) }, { text: "Gió lật tán bàng. ".repeat(10) }];
  async function run(voice) {
    const counted = [];
    const player = createPlayer({
      audio: new FakeAudio(),
      host: { chapterCount: () => 1, chapterTitle: () => "", paragraphs: async () => paras, showChapter: () => {} },
      fetchAudio: async (text, id) => `blob:thu/${id}`,
      voice,
      sleep: async () => {},
      events: { onPara() {}, onState() {}, onMessage() {}, onAzureChars: (n) => counted.push(n) },
    });
    player.playFrom(0);
    for (let i = 0; i < 5; i++) await settle();
    return counted;
  }
  const azure = await run("vi-VN-HoaiMyNeural");
  const total = paras.reduce((s, p) => s + a.azureChars(p.text), 0);
  expect("giọng Azure: báo ký tự mỗi khúc", [azure.length > 0, azure.reduce((s, x) => s + x, 0) <= total + 10], [true, true]);
  expect("giọng Google: không báo", (await run("vi-VN-Wavenet-A")).length, 0);
}

// ---------- 5. Trang đọc ----------
function checkPage(errors) {
  const html = readText(path.join(ROOT_DIR, "dang-doc", "doc.html"));
  if (!html.includes('id="pl-quota"')) errors.push("Trang đọc thiếu dòng nhắc lượt Azure #pl-quota");
}

export async function checkUsage() {
  const errors = [];
  try {
    checkHelpers(errors);
    await checkServer(errors);
    await checkClient(errors);
    await checkPlayer(errors);
    checkPage(errors);
  } catch (e) {
    errors.push(`Kiểm tra đếm Azure bị lỗi: ${e.stack}`);
  }
  return errors;
}

// Chạy riêng: node tools/check_usage.js
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const errors = await checkUsage();
  console.log(errors.length ? errors.join("\n") : "Đếm Azure: ổn");
  process.exit(errors.length ? 1 : 0);
}
