// Highlight + ghi chú của mỗi sách "Đang đọc" cho mọi máy (DECISIONS 29 bước 2). Lưu trong cùng kho
// Cloudflare KV với chỗ nghe (VI_TRI), mỗi sách một dòng "hl:<slug>" = { items: [highlight...] }
// (dạng một highlight: js/highlight-helpers.js).
//
//   GET  /api/highlights?sach=<slug>        -> { ok: true, highlights: [...] }
//   POST /api/highlights  JSON { slug, change }  -> { ok: true, highlights: [...] }  (danh sách sau khi đổi)
//     change = { type: "add", item } | { type: "note", id, note } | { type: "remove", id }
//            | { type: "restore", items } (EPUB tải lên lại: hiện lại câu đã chép vào thư viện, chỉ khi kho trống)
//   Lỗi -> JSON { ok: false, code, message }, code: "setup" (chưa gắn kho VI_TRI), "input" (dữ liệu sai).
//
// Mỗi lần tô / sửa / bỏ gửi một thay đổi nhỏ (không gửi cả danh sách), nên hai máy tô cùng lúc không xóa
// mất câu của nhau. Trang tự quay về chỉ lưu trong máy (localStorage) nếu gặp code "setup". Nằm sau cổng mật khẩu.

import { UserError, json, checkJsonRequest } from "./save-book.js";
import { SLUG_RE, cleanList, applyChange } from "../../js/highlight-helpers.js";

const MAX_BODY = 12_000; // một câu tô + ghi chú, vài nghìn ký tự là cùng
const MAX_RESTORE_BODY = 4_000_000; // "restore" gửi cả danh sách cũ một lần (mỗi câu vẫn bị kiểm tra như thường)

function hlError(code, message, status) {
  const err = new UserError(message, status);
  err.code = code;
  return err;
}

function readSlug(value) {
  const slug = String(value ?? "");
  if (!SLUG_RE.test(slug) || slug.length > 60) throw hlError("input", "Tên sách không đúng dạng", 400);
  return slug;
}

const keyOf = (slug) => `hl:${slug}`;

// Đọc danh sách đã lưu (dòng hỏng coi như chưa có).
async function readSaved(kv, slug) {
  const text = await kv.get(keyOf(slug));
  if (!text) return [];
  try {
    return cleanList(JSON.parse(text).items);
  } catch {
    return [];
  }
}

// Phần chính, tách riêng để tools/check_highlight.js thử được với kho KV giả.
export async function handleHighlights(request, env, now = Date.now()) {
  try {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin");
    if (origin && origin !== url.origin) throw hlError("input", "Yêu cầu đến từ trang khác", 403);
    if (request.method !== "GET" && request.method !== "POST") throw hlError("input", "Cách gọi không được hỗ trợ", 405);
    const kv = env.VI_TRI;
    if (!kv) throw hlError("setup", "Chưa gắn kho KV (VI_TRI) trên Cloudflare: highlight chỉ lưu trong máy này.", 503);

    if (request.method === "GET") {
      const slug = readSlug(url.searchParams.get("sach"));
      return json({ ok: true, highlights: await readSaved(kv, slug) });
    }

    checkJsonRequest(request, url); // chặn trang lạ + chỉ nhận JSON (giống Lưu sách)
    const text = await request.text();
    const restore = text.length > MAX_BODY && text.length <= MAX_RESTORE_BODY && /"type"\s*:\s*"restore"/.test(text);
    if (text.length > MAX_BODY && !restore) throw hlError("input", "Câu tô hoặc ghi chú quá dài", 413);
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      throw hlError("input", "Dữ liệu gửi lên không đọc được", 400);
    }
    if (text.length > MAX_BODY && body?.change?.type !== "restore") throw hlError("input", "Câu tô hoặc ghi chú quá dài", 413);
    const slug = readSlug(body?.slug);
    const saved = await readSaved(kv, slug);
    const next = applyChange(saved, body.change, now);
    if (!next) throw hlError("input", "Highlight không đúng dạng (hoặc sách đã quá nhiều highlight)", 400);
    // Không đổi gì (vd. bỏ một câu đã bị bỏ ở máy khác): không ghi lại, tiết kiệm lượt ghi KV
    if (JSON.stringify(next) !== JSON.stringify(saved)) await kv.put(keyOf(slug), JSON.stringify({ items: next }));
    return json({ ok: true, highlights: next });
  } catch (e) {
    if (e instanceof UserError) return json({ ok: false, code: e.code ?? "input", message: e.message }, e.status);
    return json({ ok: false, code: "error", message: "Lỗi không mong đợi khi lưu highlight" }, 500);
  }
}

export const onRequest = (context) => handleHighlights(context.request, context.env);
