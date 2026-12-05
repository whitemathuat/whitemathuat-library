// Nhớ chỗ đang nghe của mỗi sách "Đang đọc" cho mọi máy (bước C). Lưu trong Cloudflare KV
// (kho nhỏ miễn phí của Cloudflare, gắn vào trang với tên VI_TRI; mỗi sách một dòng "pos:<slug>").
//
//   GET  /api/position?sach=<slug>  -> { ok: true, position: { chapter, para, voice?, rate?, at } | null }
//   POST /api/position  JSON { slug, chapter, para, voice?, rate?, at }  -> { ok: true, saved: true|false, position }
//     (at được thay bằng giờ máy chủ khi lưu; trang ghi lại giờ đó để so "mới hơn" cho đúng)
//   Lỗi -> JSON { ok: false, code, message }, code: "setup" (chưa gắn kho VI_TRI), "input" (dữ liệu sai).
//
// Trang tự quay về chỉ nhớ trong máy (localStorage) nếu gặp code "setup". Nằm sau cổng mật khẩu.

import { UserError, json, checkJsonRequest } from "./save-book.js";
import { SLUG_RE, cleanPosition, samePlace } from "../../js/position-helpers.js";

const MAX_BODY = 1000; // một chỗ nghe chỉ vài chục ký tự

function positionError(code, message, status) {
  const err = new UserError(message, status);
  err.code = code;
  return err;
}

function readSlug(value) {
  const slug = String(value ?? "");
  if (!SLUG_RE.test(slug) || slug.length > 60) throw positionError("input", "Tên sách không đúng dạng", 400);
  return slug;
}

const keyOf = (slug) => `pos:${slug}`;

// Đọc chỗ đã lưu (dòng hỏng coi như chưa có).
async function readSaved(kv, slug) {
  const text = await kv.get(keyOf(slug));
  if (!text) return null;
  try {
    return cleanPosition(JSON.parse(text), Number.MAX_SAFE_INTEGER);
  } catch {
    return null;
  }
}

// Phần chính, tách riêng để tools/check_position.js thử được với kho KV giả.
export async function handlePosition(request, env, now = Date.now()) {
  try {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin");
    if (origin && origin !== url.origin) throw positionError("input", "Yêu cầu đến từ trang khác", 403);
    if (request.method !== "GET" && request.method !== "POST") throw positionError("input", "Cách gọi không được hỗ trợ", 405);
    const kv = env.VI_TRI;
    if (!kv) throw positionError("setup", "Chưa gắn kho nhớ chỗ nghe (KV VI_TRI) trên Cloudflare: chỉ nhớ trong máy này.", 503);

    if (request.method === "GET") {
      const slug = readSlug(url.searchParams.get("sach"));
      return json({ ok: true, position: await readSaved(kv, slug) });
    }

    checkJsonRequest(request, url); // chặn trang lạ + chỉ nhận JSON (giống Lưu sách)
    const text = await request.text();
    if (text.length > MAX_BODY) throw positionError("input", "Dữ liệu quá lớn", 413);
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      throw positionError("input", "Dữ liệu gửi lên không đọc được", 400);
    }
    const slug = readSlug(body?.slug);
    const pos = cleanPosition({ chapter: body.chapter, para: body.para, voice: body.voice, rate: body.rate, at: body.at }, now);
    if (!pos) throw positionError("input", "Chỗ nghe không đúng dạng", 400);
    // Cùng chỗ như đã lưu: không ghi lại (tiết kiệm lượt ghi KV)
    const saved = await readSaved(kv, slug);
    if (samePlace(saved, pos)) return json({ ok: true, saved: false, position: saved });
    // Giờ lưu lấy theo đồng hồ máy chủ (đồng hồ các máy có thể lệch nhau); máy lưu sau cùng thắng
    const stored = { ...pos, at: now };
    await kv.put(keyOf(slug), JSON.stringify(stored));
    return json({ ok: true, saved: true, position: stored });
  } catch (e) {
    if (e instanceof UserError) return json({ ok: false, code: e.code ?? "input", message: e.message }, e.status);
    return json({ ok: false, code: "error", message: "Lỗi không mong đợi khi nhớ chỗ nghe" }, 500);
  }
}

export const onRequest = (context) => handlePosition(context.request, context.env);
