// Kiểm tra mục "Dung lượng" (DECISIONS 28): cách viết số (MB/GB), thanh đầy, các dòng ở trang Cài đặt,
// và máy chủ /api/storage với GitHub giả + kho R2 giả + kho KV giả (không gọi Cloudflare/GitHub thật).
// Chạy trong npm run check (tools/check.js).
import fs from "node:fs";
import path from "node:path";
import { ROOT_DIR, readText } from "./utils.js";
import { fakeR2 } from "./check_dang_doc.js";
import * as h from "../js/storage-helpers.js";
import { AZURE_FREE, azureMonth } from "../js/azure-usage.js";
import { googleUsageKey } from "../js/usage-helpers.js";
import { handleStorage } from "../functions/api/storage.js";

const DEV = "https://dev.whitemathuat-library.pages.dev/api/storage";
const NOW = Date.UTC(2026, 11, 6, 12); // 12:00 UTC 6/12/2026

// GitHub giả: cỡ kho (KB) + cây file của nhánh
function fakeGithub() {
  const calls = [];
  const fetchFn = async (url) => {
    const p = url.replace("https://api.github.com/repos/whitemathuat/whitemathuat-library", "");
    calls.push(p);
    const reply = (data) => new Response(JSON.stringify(data));
    if (p === "") return reply({ size: 2048 }); // 2 MB
    if (p.startsWith("/git/trees/")) {
      return reply({ tree: [
        { type: "tree", path: "css" },
        { type: "blob", path: "index.html", size: 1000 },
        { type: "blob", path: "dang-doc/me-muoi/book.epub", size: 934565 },
      ] });
    }
    return new Response("{}", { status: 404 });
  };
  return { calls, fetchFn };
}

// Kho KV giả: list theo tiền tố + đọc từng dòng (values = { khóa: chuỗi })
const fakeKv = (values) => ({
  list: async ({ prefix }) => ({ keys: Object.keys(values).filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }),
  get: async (key) => values[key] ?? null,
});

export async function checkStorage() {
  const errors = [];
  const expect = (name, got, want) => {
    if (JSON.stringify(got) !== JSON.stringify(want)) errors.push(`Dung lượng, ${name}: ra ${JSON.stringify(got)}, cần ${JSON.stringify(want)}`);
  };

  // Cách viết số
  expect("0 byte", h.formatBytes(0), "0 MB");
  expect("vài KB", h.formatBytes(34919), "35 KB");
  expect("dưới 1 MB", h.formatBytes(934565), "0,9 MB");
  expect("tròn MB", h.formatBytes(25e6), "25 MB");
  expect("GB lẻ", h.formatBytes(1.5e9), "1,5 GB");
  expect("GB tròn", h.formatBytes(9e9), "9 GB");
  expect("10 GB", h.formatBytes(10e9), "10 GB");
  expect("đếm có dấu chấm", h.formatCount(20000), "20.000");
  expect("thanh 50%", h.meter(5, 10), { ratio: 0.5, percent: 50, warn: false });
  expect("thanh 80% thì nhắc", h.meter(8, 10).warn, true);
  expect("thanh không quá 100%", h.meter(30, 10).percent, 100);
  expect("tên file trong R2", h.epubKey("main", "mua-mua"), "main/mua-mua.epub");
  expect("dừng trước mức miễn phí", h.R2_STOP_BYTES < h.R2_FREE_BYTES, true);

  // Máy chủ: đủ ba kho
  // EPUB hai nhánh + giọng đọc VieNeu (DECISIONS 42): 2 cuốn trên dev (một cuốn 2 giọng), 1 cuốn trên main
  const r2 = fakeR2({
    "dev/a.epub": new Uint8Array(1000), "main/b.epub": new Uint8Array(3000),
    "dev/giong/a/ngoc-huyen/ch001.mp3": new Uint8Array(2_000_000), "dev/giong/a/ngoc-huyen/manifest.json": new Uint8Array(500),
    "dev/giong/a/binh-an/ch001.mp3": new Uint8Array(1_000_000), "dev/giong/c/ngoc-huyen/ch002.mp3": new Uint8Array(500_000),
    "main/giong/b/ngoc-huyen/ch001.mp3": new Uint8Array(1_500_000),
  });
  const env = { GITHUB_TOKEN: "t", SACH_EPUB: r2, VI_TRI: fakeKv({
    // Hai cuốn đếm Azure tháng này, một dòng tháng trước (không tính), một dòng kiểu cũ chưa có azure
    "pos:a": JSON.stringify({ chapter: 1, para: 2, at: 1, azure: { month: "2026-12", chars: 30000, last: "abc123" } }),
    "pos:b": JSON.stringify({ chapter: 0, para: 0, at: 1, azure: { month: "2026-12", chars: 12345, last: "def456" } }),
    "pos:c": JSON.stringify({ chapter: 0, para: 0, at: 1, azure: { month: "2026-11", chars: 99999, last: "old111" } }),
    "pos:d": JSON.stringify({ chapter: 3, para: 4, at: 1 }),
    [googleUsageKey(NOW)]: JSON.stringify({ chirp: 1200, wavenet: 0, at: 1 }),
    khac: "x",
  }) };
  const gh = fakeGithub();
  const res = await handleStorage(new Request(DEV), env, gh.fetchFn, NOW);
  const data = await res.json();
  expect("máy chủ trả được", res.status, 200);
  expect("R2: cộng cả hai nhánh (EPUB + giọng đọc), đếm sách nhánh đang xem", data.r2, { bytes: 5_004_500, count: 7, audioBytes: 5_000_500, audioCount: 5, books: 1, audioBooks: 2 });
  expect("GitHub: cỡ kho, số file, file nặng nhất", data.github, { bytes: 2048 * 1024, files: 2, biggest: { path: "dang-doc/me-muoi/book.epub", bytes: 934565 } });
  expect("GitHub: hỏi cây của nhánh dev", gh.calls.includes("/git/trees/dev?recursive=1"), true);
  expect("KV: chỉ đếm chỗ nghe", data.kv, { positions: 4 });
  expect("Azure: cộng các cuốn của tháng này", data.azure, { month: azureMonth(NOW), used: 42345 });
  expect("Google: đọc sổ đếm tháng này", data.google.kinds.map((k) => k.used), [1200, 0]);

  // Chưa gắn kho: từng phần báo lỗi riêng, trang vẫn chạy
  const bare = await (await handleStorage(new Request(DEV), {}, gh.fetchFn, NOW)).json();
  expect("chưa gắn gì: vẫn ok", bare.ok, true);
  expect("chưa gắn R2: có lời giải thích", typeof bare.r2.error, "string");
  expect("chưa có chìa khóa GitHub: có lời giải thích", typeof bare.github.error, "string");
  expect("chưa gắn KV: có lời giải thích", typeof bare.kv.error, "string");
  expect("chưa gắn KV: Azure cũng báo lỗi", typeof bare.azure.error, "string");
  expect("chưa gắn KV: Google cũng báo lỗi", typeof bare.google.error, "string");
  expect("cách gọi POST bị chặn", (await handleStorage(new Request(DEV, { method: "POST" }), env, gh.fetchFn)).status, 405);

  // Các dòng ở trang Cài đặt
  const rows = h.storageRows(data);
  expect("9 dòng", rows.map((r) => r.title), ["Kho R2 · tổng", "Sách EPUB", "Giọng đọc VieNeu", "Kho GitHub", "Website · Cloudflare", "Nhớ chỗ nghe · KV", "Giọng đọc · Azure", "Giọng Google · Chirp 3 HD", "Giọng Google · WaveNet"]);
  expect("dòng R2 tổng = EPUB + giọng đọc", rows[0].value, "5 MB / 10 GB");
  expect("dòng R2 tổng có thanh", rows[0].meter?.ratio > 0, true);
  expect("dòng EPUB", [rows[1].value, rows[1].hint, rows[1].meter], ["4 KB", "1 cuốn trên kệ.", null]);
  expect("dòng giọng đọc VieNeu", [rows[2].value, rows[2].hint.startsWith("MP3 đọc sẵn của 2 cuốn"), rows[2].meter], ["5 MB", true, null]);
  expect("chưa có giọng đọc", h.storageRows({ r2: { bytes: 1000, books: 1, audioBytes: 0, audioBooks: 0 } })[2].value, "0 MB");
  expect("dòng website", rows[4].value, "2 / 20.000 file");
  expect("dòng KV không có thanh", rows[5].meter, null);
  expect("dòng Azure", rows[6].value, "khoảng 42.345 / 500.000 ký tự");
  expect("dòng Azure có thanh", rows[6].meter?.percent, 8);
  expect("dòng Azure ghi tháng", rows[6].hint.includes("tháng 12/2026"), true);
  expect("dòng Google Chirp", rows[7].value, "1.200 / 1.000.000 ký tự");
  expect("dòng Google nói dừng ở 90%", rows[7].hint.includes("900.000"), true);
  expect("mức miễn phí Azure ở hai file bằng nhau", rows[6].value.endsWith(`${h.formatCount(AZURE_FREE)} ký tự`), true);
  expect("chưa gắn KV: một dòng Google báo lỗi", h.storageRows(bare).map((r) => r.title).slice(4), ["Giọng đọc · Azure", "Giọng Google"]);
  expect("chưa gắn R2: chỉ một dòng R2 báo lỗi", h.storageRows(bare)[0].title, "Kho R2 · tổng");
  const bareRows = h.storageRows(bare);
  expect("dòng lỗi hiện lời giải thích", bareRows[0].hint, bare.r2.error);
  expect("dòng lỗi không có thanh", bareRows[0].meter, null);

  // Trang Cài đặt đã có chỗ cho mục này
  const page = path.join(ROOT_DIR, "settings", "index.html");
  if (fs.existsSync(page)) {
    const html = readText(page);
    if (!html.includes('id="storage"')) errors.push("Trang Cài đặt thiếu mục Dung lượng (#storage)");
    if (!html.includes('src="../js/storage-panel.js"')) errors.push("Trang Cài đặt chưa nạp js/storage-panel.js");
  }
  return errors;
}
