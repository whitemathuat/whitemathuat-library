// Kiểm tra mục "Dung lượng" (DECISIONS 28): cách viết số (MB/GB), thanh đầy, các dòng ở trang Cài đặt,
// và máy chủ /api/storage với GitHub giả + kho R2 giả + kho KV giả (không gọi Cloudflare/GitHub thật).
// Chạy trong npm run check (tools/check.js).
import fs from "node:fs";
import path from "node:path";
import { ROOT_DIR, readText } from "./utils.js";
import { fakeR2 } from "./check_dang_doc.js";
import * as h from "../js/storage-helpers.js";
import { handleStorage } from "../functions/api/storage.js";

const DEV = "https://dev.whitemathuat-library.pages.dev/api/storage";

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

// Kho KV giả: chỉ cần list theo tiền tố
const fakeKv = (keys) => ({
  list: async ({ prefix }) => ({ keys: keys.filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }),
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
  const r2 = fakeR2({ "dev/a.epub": new Uint8Array(1000), "main/b.epub": new Uint8Array(3000) });
  const env = { GITHUB_TOKEN: "t", SACH_EPUB: r2, VI_TRI: fakeKv(["pos:a", "pos:b", "khac"]) };
  const gh = fakeGithub();
  const res = await handleStorage(new Request(DEV), env, gh.fetchFn);
  const data = await res.json();
  expect("máy chủ trả được", res.status, 200);
  expect("R2: cộng cả hai nhánh, đếm sách nhánh đang xem", data.r2, { bytes: 4000, count: 2, books: 1 });
  expect("GitHub: cỡ kho, số file, file nặng nhất", data.github, { bytes: 2048 * 1024, files: 2, biggest: { path: "dang-doc/me-muoi/book.epub", bytes: 934565 } });
  expect("GitHub: hỏi cây của nhánh dev", gh.calls.includes("/git/trees/dev?recursive=1"), true);
  expect("KV: chỉ đếm chỗ nghe", data.kv, { positions: 2 });

  // Chưa gắn kho: từng phần báo lỗi riêng, trang vẫn chạy
  const bare = await (await handleStorage(new Request(DEV), {}, gh.fetchFn)).json();
  expect("chưa gắn gì: vẫn ok", bare.ok, true);
  expect("chưa gắn R2: có lời giải thích", typeof bare.r2.error, "string");
  expect("chưa có chìa khóa GitHub: có lời giải thích", typeof bare.github.error, "string");
  expect("chưa gắn KV: có lời giải thích", typeof bare.kv.error, "string");
  expect("cách gọi POST bị chặn", (await handleStorage(new Request(DEV, { method: "POST" }), env, gh.fetchFn)).status, 405);

  // Các dòng ở trang Cài đặt
  const rows = h.storageRows(data);
  expect("5 dòng", rows.map((r) => r.title), ["Sách EPUB · kho R2", "Kho GitHub", "Website · Cloudflare", "Nhớ chỗ nghe · KV", "Giọng đọc · Azure"]);
  expect("dòng R2", rows[0].value, "4 KB / 10 GB");
  expect("dòng R2 có số cuốn", rows[0].hint.startsWith("1 cuốn trên kệ"), true);
  expect("dòng website", rows[2].value, "2 / 20.000 file");
  expect("dòng KV không có thanh", rows[3].meter, null);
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
