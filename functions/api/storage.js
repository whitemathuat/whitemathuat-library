// Mục "Dung lượng" ở trang Cài đặt (js/storage-panel.js) hỏi đây mỗi lần mở trang. Nằm sau cổng mật khẩu.
//   GET /api/storage -> { ok: true, r2, github, kv }  (mỗi phần là số liệu, hoặc { error: "lời giải thích" })
//     r2:     { bytes, count, audioBytes, audioCount, books, audioBooks }   kho R2 (cả hai nhánh), audio* = giọng VieNeu;
//             books / audioBooks = số cuốn EPUB / số cuốn có giọng đọc sẵn của nhánh đang xem
//     github: { bytes, files, biggest: { path, bytes } }   bytes = cả kho, TÍNH CẢ bản cũ đã xóa
//     kv:     { positions }             số cuốn đang được nhớ chỗ nghe
//     azure:  { month, used }           ƯỚC TÍNH ký tự giọng Azure tháng này (giờ UTC), cộng từ các dòng pos:*
//     google: readGoogleUsage(...)      ký tự giọng Google tháng này (giờ California), đếm chính xác
// Một phần lỗi (chưa gắn kho...) không làm hỏng các phần khác.

import { UserError, json, branchForHost, github } from "./save-book.js";
import { epubBucket, bucketUsage } from "./epub-store.js";
import { azureMonthTotal } from "./position.js";
import { readGoogleUsage, googleUsageKey } from "../../js/usage-helpers.js";

// Chạy một phần; lỗi -> { error } thay vì làm hỏng cả trang.
async function part(fn) {
  try {
    return await fn();
  } catch (e) {
    return { error: e instanceof UserError ? e.message : "Không đọc được số liệu" };
  }
}

async function r2Part(env, branch) {
  const bucket = epubBucket(env);
  const usage = await bucketUsage(bucket);
  // Nhánh đang xem (main = sách thật): số cuốn EPUB ("<nhánh>/<slug>.epub")
  // và số cuốn có giọng đọc VieNeu ("<nhánh>/giong/<slug>/...")
  let books = 0;
  const audioBooks = new Set();
  let cursor;
  do {
    const page = await bucket.list({ prefix: `${branch}/`, cursor, limit: 1000 });
    for (const { key } of page.objects) {
      const rest = key.slice(branch.length + 1);
      if (/^[^/]+\.epub$/.test(rest)) books += 1;
      const audio = rest.match(/^giong\/([^/]+)\//);
      if (audio) audioBooks.add(audio[1]);
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return { ...usage, books, audioBooks: audioBooks.size };
}

async function githubPart(env, branch, fetchFn) {
  if (!env.GITHUB_TOKEN) throw new UserError("Chưa đặt chìa khóa GITHUB_TOKEN trên Cloudflare");
  // Cỡ cả kho (GitHub tính bằng KB, có cả lịch sử; cập nhật chậm vài phút)
  const repo = await github(fetchFn, env.GITHUB_TOKEN, "GET", "");
  // Các file đang có trên nhánh = các file website đang phục vụ
  const tree = await github(fetchFn, env.GITHUB_TOKEN, "GET", `/git/trees/${branch}?recursive=1`);
  const blobs = (tree?.tree ?? []).filter((t) => t.type === "blob");
  const biggest = blobs.reduce((a, b) => (b.size > (a?.size ?? -1) ? b : a), null);
  return {
    bytes: (repo?.size ?? 0) * 1024,
    files: blobs.length,
    biggest: biggest ? { path: biggest.path, bytes: biggest.size } : null,
  };
}

// Kho KV: số cuốn đang được nhớ chỗ nghe + ước tính ký tự Azure tháng này (cùng các dòng pos:*,
// đọc chung một lượt; xem azureMonthTotal ở functions/api/position.js).
async function kvPart(env, now) {
  if (!env.VI_TRI) throw new UserError("Chưa gắn kho nhớ chỗ nghe (KV VI_TRI)");
  const total = await azureMonthTotal(env.VI_TRI, now);
  return { kv: { positions: total.books }, azure: { month: total.month, used: total.used } };
}

// Sổ đếm giọng Google của tháng (đếm chính xác bởi functions/api/google-tts.js).
async function googlePart(env, now) {
  if (!env.VI_TRI) throw new UserError("Chưa gắn kho KV VI_TRI nên chưa đếm được");
  return readGoogleUsage(await env.VI_TRI.get(googleUsageKey(now)), now);
}

export async function handleStorage(request, env, fetchFn = fetch, now = Date.now()) {
  const url = new URL(request.url);
  if (request.method !== "GET") return json({ ok: false, message: "Cách gọi không được hỗ trợ" }, 405);
  const branch = branchForHost(url.host) ?? "main";
  const [r2, gh, kvAll, google] = await Promise.all([
    part(() => r2Part(env, branch)),
    part(() => githubPart(env, branch, fetchFn)),
    part(() => kvPart(env, now)),
    part(() => googlePart(env, now)),
  ]);
  const kv = kvAll.error ? kvAll : kvAll.kv;
  const azure = kvAll.error ? kvAll : kvAll.azure;
  return json({ ok: true, branch, r2, github: gh, kv, azure, google });
}

export const onRequest = (context) => handleStorage(context.request, context.env);
