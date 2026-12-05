// Kiểm tra highlight + ghi chú trên trang đọc EPUB (DECISIONS 29 bước 2), không cần mạng, không cần Cloudflare:
// 1. Phần tính toán (js/highlight-helpers.js): kiểm tra dữ liệu, chồng câu, gộp câu, cắt đoạn để vẽ, nhóm theo chương.
// 2. Máy chủ functions/api/highlights.js với kho KV giả: tô, ghi chú, bỏ tô, chưa gắn kho, dữ liệu sai, trang lạ.
// 3. Kho trên trình duyệt js/highlight-store.js với localStorage + máy chủ giả: lưu cho mọi máy, chưa gắn kho
//    thì chỉ lưu trong máy, mất mạng thì chờ rồi gửi lại.
// 4. Trang đọc có đủ thanh Tô · Ghi chú, thẻ highlight, Sổ ghi chú, danh sách; bấm câu đã tô không phát tiếng.
// Trả về danh sách lỗi (rỗng = ổn). Được gọi từ check.js.
import path from "node:path";
import { ROOT_DIR, readText } from "./utils.js";
import * as h from "../js/highlight-helpers.js";
import { handleHighlights } from "../functions/api/highlights.js";
import { createHighlightStore } from "../js/highlight-store.js";

const BASE = "https://whitemathuat-library.pages.dev";
const NOW = Date.UTC(2026, 11, 5, 12, 0, 0);

function makeExpect(errors) {
  return (name, got, want) => {
    const a = JSON.stringify(got);
    const b = JSON.stringify(want);
    if (a !== b) errors.push(`Highlight, ${name}: ra ${a}, cần ${b}`);
  };
}

const item = (over = {}) => ({ id: "abc123", chapter: 2, para: 1, start: 4, endPara: 1, end: 12, text: "câu tô", note: "", at: NOW - 1000, ...over });

// ---------- 1. Phần tính toán ----------
function checkHelpers(errors) {
  const expect = makeExpect(errors);
  expect("highlight đúng", h.cleanHighlight(item(), NOW), item());
  expect("bỏ phần lạ + cắt khoảng trắng", h.cleanHighlight({ ...item({ text: "  câu tô \n", note: " hay " }), extra: 1 }, NOW), item({ note: "hay" }));
  const bad = [
    ["mã sai", item({ id: "AB C" })],
    ["chương âm", item({ chapter: -1 })],
    ["đoạn cuối trước đoạn đầu", item({ endPara: 0 })],
    ["cuối trước đầu cùng đoạn", item({ end: 4 })],
    ["qua quá nhiều đoạn", item({ endPara: 1 + h.MAX_SPAN + 1 })],
    ["chữ rỗng", item({ text: "   " })],
    ["chữ quá dài", item({ text: "x".repeat(h.MAX_TEXT + 1) })],
    ["ghi chú quá dài", item({ note: "x".repeat(h.MAX_NOTE + 1) })],
    ["ghi chú không phải chữ", item({ note: 5 })],
    ["giờ ở tương lai", item({ at: NOW + 3600_000 })],
    ["không phải object", [1]],
  ];
  for (const [name, raw] of bad) expect(`chặn ${name}`, h.cleanHighlight(raw, NOW), null);
  expect("mã mới đúng dạng", /^[a-z0-9]{4,32}$/.test(h.newId(NOW, () => 0.5)), true);
  expect("danh sách: bỏ hỏng + trùng, xếp theo sách", h.cleanList([item({ id: "bbbb", chapter: 3 }), "x", item({ id: "aaaa" }), item({ id: "aaaa", chapter: 9 })]).map((x) => x.id), ["aaaa", "bbbb"]);
  expect("danh sách không phải mảng", h.cleanList({}), []);

  // Chồng câu
  const a = { chapter: 0, para: 1, start: 5, endPara: 1, end: 10 };
  expect("chồng: cùng đoạn", h.overlaps(a, { chapter: 0, para: 1, start: 8, endPara: 1, end: 20 }), true);
  expect("không chồng: sát nhau", h.overlaps(a, { chapter: 0, para: 1, start: 10, endPara: 1, end: 20 }), false);
  expect("chồng: qua đoạn", h.overlaps(a, { chapter: 0, para: 0, start: 0, endPara: 2, end: 1 }), true);
  expect("không chồng: chương khác", h.overlaps(a, { ...a, chapter: 1 }), false);

  // Thay đổi
  let list = h.applyChange([], { type: "add", item: item({ at: 1 }) }, NOW);
  expect("tô: giờ máy chủ", list[0].at, NOW);
  list = h.applyChange(list, { type: "add", item: item({ id: "zzzz", para: 3, endPara: 3, start: 0, end: 5, note: "ghi" }) }, NOW);
  expect("tô có ghi chú: noteAt", [list.length, list[1].noteAt], [2, NOW]);
  const merged = h.applyChange(list, { type: "add", item: item({ id: "mmmm", start: 0, end: 30 }) }, NOW);
  expect("tô chồng: câu cũ bị thay", merged.map((x) => x.id), ["mmmm", "zzzz"]);
  list = h.applyChange(list, { type: "note", id: "abc123", note: "  hay quá " }, NOW + 5);
  expect("sửa ghi chú", [list[0].note, list[0].noteAt], ["hay quá", NOW + 5]);
  list = h.applyChange(list, { type: "note", id: "abc123", note: "" }, NOW);
  expect("xóa ghi chú, vẫn tô", [list.length, list[0].note, "noteAt" in list[0]], [2, "", false]);
  expect("bỏ tô", h.applyChange(list, { type: "remove", id: "abc123" }, NOW).map((x) => x.id), ["zzzz"]);
  expect("bỏ câu không có: không đổi", h.applyChange(list, { type: "remove", id: "khong" }, NOW).length, 2);
  expect("thay đổi lạ", [h.applyChange(list, { type: "xoa-het" }, NOW), h.applyChange(list, null, NOW), h.applyChange(list, { type: "add", item: { id: "x" } }, NOW)], [null, null, null]);
  expect("ghi chú quá dài", h.applyChange(list, { type: "note", id: "abc123", note: "x".repeat(h.MAX_NOTE + 1) }, NOW), null);

  // Chữ của khoảng, cắt khoảng trắng, gộp
  const paras = [{ text: "Mưa đến sớm." }, { text: "  Anh cầm ô nghiêng hẳn.  " }, { text: "Cậu đứng đó." }];
  expect("chữ một đoạn", h.rangeText(paras, { para: 1, start: 2, endPara: 1, end: 9 }), "Anh cầm");
  expect("chữ qua đoạn", h.rangeText(paras, { para: 0, start: 4, endPara: 2, end: 3 }), "đến sớm.\n  Anh cầm ô nghiêng hẳn.  \nCậu");
  expect("cắt khoảng trắng", h.trimRange(paras, { chapter: 0, para: 1, start: 0, endPara: 1, end: 26 }), { chapter: 0, para: 1, start: 2, endPara: 1, end: 24 });
  expect("cắt: sang đoạn sau", h.trimRange(paras, { chapter: 0, para: 0, start: 12, endPara: 1, end: 9 }), { chapter: 0, para: 1, start: 2, endPara: 1, end: 9 });
  expect("cắt: lùi về đoạn trước", h.trimRange(paras, { chapter: 0, para: 1, start: 2, endPara: 2, end: 0 }), { chapter: 0, para: 1, start: 2, endPara: 1, end: 24 });
  expect("chỉ có khoảng trắng", h.trimRange(paras, { chapter: 0, para: 1, start: 0, endPara: 1, end: 2 }), null);
  const old = [item({ id: "o1", chapter: 0, para: 1, start: 2, end: 5, note: "một" }), item({ id: "o2", chapter: 0, para: 1, start: 15, end: 20, note: "hai" })];
  expect("gộp câu cũ", h.mergeRange(old, { chapter: 0, para: 1, start: 4, endPara: 1, end: 16 }), { range: { chapter: 0, para: 1, start: 2, endPara: 1, end: 20 }, note: "một\nhai" });
  expect("không chồng thì giữ nguyên", h.mergeRange(old, { chapter: 0, para: 2, start: 0, endPara: 2, end: 3 }).range, { chapter: 0, para: 2, start: 0, endPara: 2, end: 3 });

  // Vẽ trong đoạn
  const span = [item({ id: "s1", chapter: 1, para: 2, start: 3, endPara: 4, end: 2, note: "x" })];
  expect("mẩu tô: đoạn đầu", h.marksInPara(span, 1, 2, 10), [{ start: 3, end: 10, id: "s1", noted: true, last: false }]);
  expect("mẩu tô: đoạn giữa", h.marksInPara(span, 1, 3, 6), [{ start: 0, end: 6, id: "s1", noted: true, last: false }]);
  expect("mẩu tô: đoạn cuối", h.marksInPara(span, 1, 4, 9), [{ start: 0, end: 2, id: "s1", noted: true, last: true }]);
  expect("mẩu tô: chương khác", h.marksInPara(span, 0, 3, 6), []);
  const pieces = h.splitPara("abcdefghij", [{ start: 2, end: 4, id: "p" }, { start: 6, end: 8, id: "q" }]);
  expect("cắt đoạn", pieces.map((p) => [p.text, p.mark?.id ?? null]), [["ab", null], ["cd", "p"], ["ef", null], ["gh", "q"], ["ij", null]]);
  expect("cắt đoạn: chữ giữ nguyên", pieces.map((p) => p.text).join(""), "abcdefghij");

  // Đếm, nhóm, nhãn
  const many = [item({ id: "c1", chapter: 4 }), item({ id: "c2", chapter: 1, note: "n" }), item({ id: "c3", chapter: 4, para: 0, endPara: 0 })];
  expect("đếm", h.countHighlights(many), { highlights: 3, notes: 1 });
  expect("nhóm theo chương", h.groupByChapter(many).map((g) => [g.chapter, g.items.map((x) => x.id)]), [[1, ["c2"]], [4, ["c3", "c1"]]]);
  expect("tên nhóm", [h.groupLabel(3, "Mưa đầu mùa"), h.groupLabel(3, "Chương 4: Mưa"), h.groupLabel(0, undefined)], ["Chương 4 · Mưa đầu mùa", "Chương 4: Mưa", "Chương 1"]);
  expect("nhãn", [h.whereLabel(item()), h.whereLabel(item({ endPara: 3 }))], ["Chương 3 · đoạn 2", "Chương 3 · đoạn 2–4"]);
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

async function call({ method = "POST", body, query = "", env, headers = {}, now = NOW }) {
  const init = { method, headers: { "Content-Type": "application/json", Origin: BASE, ...headers } };
  if (method === "POST") init.body = typeof body === "string" ? body : JSON.stringify(body);
  const res = await handleHighlights(new Request(`${BASE}/api/highlights${query}`, init), env, now);
  return { status: res.status, data: await res.json() };
}

async function checkServer(errors) {
  const expect = makeExpect(errors);
  const kv = fakeKv({ "pos:me-muoi": "{}" });
  const env = { VI_TRI: kv };
  const add = { slug: "me-muoi", change: { type: "add", item: item() } };

  const empty = await call({ method: "GET", query: "?sach=me-muoi", env, headers: { "Content-Type": "" } });
  expect("máy chủ: chưa có gì", [empty.status, empty.data], [200, { ok: true, highlights: [] }]);
  const saved = await call({ body: add, env });
  expect("máy chủ: tô", [saved.status, saved.data.highlights.map((x) => [x.id, x.at])], [200, [["abc123", NOW]]]);
  expect("máy chủ: dòng riêng hl:, không đụng chỗ nghe", [JSON.parse(kv.data.get("hl:me-muoi")).items.length, kv.data.get("pos:me-muoi")], [1, "{}"]);
  // Máy khác tô câu khác cùng lúc: cả hai câu còn
  await call({ body: { slug: "me-muoi", change: { type: "add", item: item({ id: "khac1", para: 5, endPara: 5 }) } }, env });
  const noted = await call({ body: { slug: "me-muoi", change: { type: "note", id: "abc123", note: "trời ơi cái vai áo" } }, env, now: NOW + 9 });
  expect("máy chủ: ghi chú + giữ câu máy khác", noted.data.highlights.map((x) => [x.id, x.note]), [["abc123", "trời ơi cái vai áo"], ["khac1", ""]]);
  const read = await call({ method: "GET", query: "?sach=me-muoi", env });
  expect("máy chủ: đọc lại", read.data.highlights.length, 2);
  const putsBefore = kv.puts.length;
  await call({ body: { slug: "me-muoi", change: { type: "remove", id: "khong-co" } }, env });
  expect("máy chủ: không đổi gì thì không ghi", kv.puts.length, putsBefore);
  const removed = await call({ body: { slug: "me-muoi", change: { type: "remove", id: "khac1" } }, env });
  expect("máy chủ: bỏ tô", removed.data.highlights.map((x) => x.id), ["abc123"]);
  const broken = await call({ method: "GET", query: "?sach=hong", env: { VI_TRI: fakeKv({ "hl:hong": "{hỏng" }) } });
  expect("máy chủ: dòng hỏng coi như chưa có", broken.data, { ok: true, highlights: [] });

  const puts = kv.puts.length;
  const cases = [
    ["chưa gắn kho (GET)", await call({ method: "GET", query: "?sach=me-muoi", env: {} }), 503, "setup"],
    ["chưa gắn kho (POST)", await call({ body: add, env: {} }), 503, "setup"],
    ["tên sách sai", await call({ body: { ...add, slug: "../x" }, env }), 400, "input"],
    ["thiếu tên sách (GET)", await call({ method: "GET", env }), 400, "input"],
    ["highlight sai", await call({ body: { slug: "me-muoi", change: { type: "add", item: item({ end: 1 }) } }, env }), 400, "input"],
    ["thay đổi lạ", await call({ body: { slug: "me-muoi", change: { type: "replace-all" } }, env }), 400, "input"],
    ["trang lạ gửi tới", await call({ body: add, env, headers: { Origin: "https://evil.example" } }), 403, "input"],
    ["không phải JSON", await call({ body: add, env, headers: { "Content-Type": "text/plain" } }), 415, "input"],
    ["JSON hỏng", await call({ body: "{hỏng", env }), 400, "input"],
    ["quá lớn", await call({ body: { ...add, pad: "x".repeat(13_000) }, env }), 413, "input"],
    ["gọi bằng PUT", await call({ method: "PUT", env }), 405, "input"],
  ];
  for (const [name, r, status, code] of cases) {
    if (r.status !== status || r.data?.code !== code || r.data?.ok !== false || !r.data?.message) {
      errors.push(`Highlight, máy chủ (${name}): ra ${r.status} ${JSON.stringify(r.data)}, cần ${status} code ${code}`);
    }
  }
  expect("máy chủ: lỗi không ghi kho", kv.puts.length, puts);
}

// ---------- 3. Kho trên trình duyệt ----------
function fakeStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return { data, getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k) };
}

// Máy chủ giả nối thẳng vào functions/api/highlights.js; down = true -> giả mất mạng.
function fakeServer(env, net = { down: false }) {
  const posts = [];
  const fetchFn = async (url, init = {}) => {
    if (net.down) throw new Error("mất mạng");
    if (init.method === "POST") posts.push(JSON.parse(init.body));
    const headers = { Origin: BASE, ...(init.headers ?? {}) };
    return handleHighlights(new Request(new URL(url, `${BASE}/dang-doc/doc.html`), { method: init.method ?? "GET", headers, body: init.body }), env, NOW);
  };
  return { fetchFn, posts };
}

async function checkStore(errors) {
  const expect = makeExpect(errors);
  const now = () => NOW;

  // Có kho: máy A tô, máy B mở ra thấy
  const kv = fakeKv();
  const net = { down: false };
  const server = fakeServer({ VI_TRI: kv }, net);
  const storageA = fakeStorage();
  let seen = 0;
  const a = createHighlightStore("sach-a", { fetchFn: server.fetchFn, storage: storageA, now, onChange: () => seen++ });
  await a.load();
  expect("kho: mở trang", [a.status().mode, a.list()], ["server", []]);
  expect("kho: thay đổi sai bị bỏ", a.change({ type: "add", item: { id: "x" } }), false);
  a.change({ type: "add", item: item({ id: "aaaa1" }) });
  expect("kho: hiện ngay trên máy", a.list().length, 1);
  await a.settled();
  expect("kho: đã gửi", [server.posts.length, a.status()], [1, { mode: "server", waiting: 0, error: "" }]);
  expect("kho: có bản trong máy", JSON.parse(storageA.getItem("dang-doc:hl:sach-a")).length, 1);
  expect("kho: đã báo trang vẽ lại", seen > 2, true);
  const b = createHighlightStore("sach-a", { fetchFn: server.fetchFn, storage: fakeStorage(), now });
  await b.load();
  expect("kho: máy B thấy câu của máy A", b.list().map((x) => x.id), ["aaaa1"]);
  b.change({ type: "note", id: "aaaa1", note: "ghi ở máy B" });
  await b.settled();

  // Mất mạng: thay đổi chờ trong máy (nhớ cả khi tắt trang), có mạng lại thì gửi
  net.down = true;
  a.change({ type: "add", item: item({ id: "bbbb2", para: 7, endPara: 7 }) });
  await a.settled();
  expect("mất mạng: chờ", [a.status().mode, a.status().waiting, a.list().length], ["offline", 1, 2]);
  expect("mất mạng: hàng chờ nhớ trong máy", JSON.parse(storageA.getItem("dang-doc:hl-wait:sach-a")).length, 1);
  net.down = false;
  const a2 = createHighlightStore("sach-a", { fetchFn: server.fetchFn, storage: storageA, now });
  await a2.load();
  expect("có mạng lại: gửi nốt + thấy ghi chú máy B", [a2.status().waiting, a2.list().map((x) => [x.id, x.note])], [0, [["aaaa1", "ghi ở máy B"], ["bbbb2", ""]]]);
  expect("có mạng lại: hết hàng chờ", storageA.getItem("dang-doc:hl-wait:sach-a"), null);
  a2.change({ type: "remove", id: "bbbb2" });
  await a2.settled();
  expect("bỏ tô lưu lên máy chủ", JSON.parse(kv.data.get("hl:sach-a")).items.map((x) => x.id), ["aaaa1"]);

  // Thử lại bằng nút
  net.down = true;
  a2.change({ type: "note", id: "aaaa1", note: "sửa lúc mất mạng" });
  await a2.settled();
  net.down = false;
  await a2.retry();
  expect("nút Thử lại", [a2.status().mode, JSON.parse(kv.data.get("hl:sach-a")).items[0].note], ["server", "sửa lúc mất mạng"]);

  // Chưa gắn kho: chỉ lưu trong máy, không gửi nữa
  const noKv = fakeServer({});
  const storageC = fakeStorage();
  const c = createHighlightStore("sach-c", { fetchFn: noKv.fetchFn, storage: storageC, now });
  await c.load();
  c.change({ type: "add", item: item({ id: "cccc3" }) });
  await c.settled();
  expect("chưa gắn kho: chỉ trong máy", [c.status().mode, noKv.posts.length, c.list().length], ["local", 0, 1]);
  const c2 = createHighlightStore("sach-c", { fetchFn: noKv.fetchFn, storage: storageC, now });
  await c2.load();
  expect("chưa gắn kho: mở lại vẫn còn", c2.list().map((x) => x.id), ["cccc3"]);
  c2.forget();
  expect("xóa sách: quên bản trong máy", storageC.getItem("dang-doc:hl:sach-c"), null);
}

// ---------- 4. Trang đọc ----------
function checkPage(errors) {
  const html = readText(path.join(ROOT_DIR, "dang-doc", "doc.html"));
  const ids = ["hl-bar", "hl-mark", "hl-note", "hl-card", "hl-where", "hl-quote", "hl-mine", "hl-play", "hl-edit-note", "hl-remove", "hl-text", "hl-save", "hl-cancel", "hl-dim", "nb", "nb-count", "nb-state", "nb-retry", "hl-list", "hl-count", "hl-items"];
  for (const id of ids) {
    if (!html.includes(`id="${id}"`)) errors.push(`Trang đọc thiếu phần highlight #${id}`);
  }
  // Bấm vào câu đã tô không được phát tiếng (js/voice-ui.js bỏ qua .mk)
  const voiceUi = readText(path.join(ROOT_DIR, "js", "voice-ui.js"));
  if (!voiceUi.includes('e.target.closest(".mk")')) errors.push("js/voice-ui.js: bấm câu đã tô lại phát tiếng (thiếu bỏ qua .mk)");
}

export async function checkHighlight() {
  const errors = [];
  try {
    checkHelpers(errors);
    await checkServer(errors);
    await checkStore(errors);
    checkPage(errors);
  } catch (e) {
    errors.push(`Kiểm tra highlight bị lỗi: ${e.stack}`);
  }
  return errors;
}

// Chạy riêng: node tools/check_highlight.js
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const errors = await checkHighlight();
  console.log(errors.length ? errors.join("\n") : "Highlight: ổn");
  process.exit(errors.length ? 1 : 0);
}
