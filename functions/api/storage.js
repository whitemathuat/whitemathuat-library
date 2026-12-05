// Mục "Dung lượng" ở trang Cài đặt (js/storage-panel.js) hỏi đây mỗi lần mở trang. Nằm sau cổng mật khẩu.
//   GET /api/storage -> { ok: true, r2, github, kv }  (mỗi phần là số liệu, hoặc { error: "lời giải thích" })
//     r2:     { bytes, count, books }   kho EPUB (cả hai nhánh); books = số cuốn của nhánh đang xem
//     github: { bytes, files, biggest: { path, bytes } }   bytes = cả kho, TÍNH CẢ bản cũ đã xóa
//     kv:     { positions }             số cuốn đang được nhớ chỗ nghe
// Một phần lỗi (chưa gắn kho...) không làm hỏng các phần khác.

import { UserError, json, branchForHost, github } from "./save-book.js";
import { epubBucket, bucketUsage } from "./epub-store.js";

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
  // Số cuốn của nhánh đang xem (main = sách thật)
  let books = 0;
  let cursor;
  do {
    const page = await bucket.list({ prefix: `${branch}/`, cursor, limit: 1000 });
    books += page.objects.length;
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return { ...usage, books };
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

async function kvPart(env) {
  if (!env.VI_TRI) throw new UserError("Chưa gắn kho nhớ chỗ nghe (KV VI_TRI)");
  let positions = 0;
  let cursor;
  do {
    const page = await env.VI_TRI.list({ prefix: "pos:", cursor, limit: 1000 });
    positions += page.keys.length;
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return { positions };
}

export async function handleStorage(request, env, fetchFn = fetch) {
  const url = new URL(request.url);
  if (request.method !== "GET") return json({ ok: false, message: "Cách gọi không được hỗ trợ" }, 405);
  const branch = branchForHost(url.host) ?? "main";
  const [r2, gh, kv] = await Promise.all([
    part(() => r2Part(env, branch)),
    part(() => githubPart(env, branch, fetchFn)),
    part(() => kvPart(env)),
  ]);
  return json({ ok: true, branch, r2, github: gh, kv });
}

export const onRequest = (context) => handleStorage(context.request, context.env);
