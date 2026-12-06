// Nhớ chỗ đang nghe của mỗi sách "Đang đọc" cho mọi máy (bước C). Lưu trong Cloudflare KV
// (kho nhỏ miễn phí của Cloudflare, gắn vào trang với tên VI_TRI; mỗi sách một dòng "pos:<slug>").
//
//   GET  /api/position?sach=<slug>  -> { ok: true, position: { chapter, para, voice?, rate?, at } | null }
//        thêm &azure=1 -> có cả azure: { month, used } = ước tính ký tự Azure tháng này của mọi cuốn (bước D)
//   POST /api/position  JSON { slug, chapter, para, voice?, rate?, at, azure?: { id, chars } }
//        -> { ok: true, saved: true|false, counted: true|false, position }
//     (at được thay bằng giờ máy chủ khi lưu; trang ghi lại giờ đó để so "mới hơn" cho đúng)
//     azure = số ký tự Azure trình duyệt đã tải về mà chưa báo (js/azure-usage.js): cộng vào CHÍNH dòng
//     pos:<slug> này, không tốn thêm lần ghi KV. Phần azure sai dạng thì bỏ qua (chỗ nghe vẫn lưu).
//   Lỗi -> JSON { ok: false, code, message }, code: "setup" (chưa gắn kho VI_TRI), "input" (dữ liệu sai).
//
// Trang tự quay về chỉ nhớ trong máy (localStorage) nếu gặp code "setup". Nằm sau cổng mật khẩu.

import { UserError, json, checkJsonRequest } from "./save-book.js";
import { SLUG_RE, cleanPosition, samePlace } from "../../js/position-helpers.js";
import { cleanAzureBatch, addAzure, sumAzure, azureMonth } from "../../js/azure-usage.js";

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

// Đọc nguyên dòng đã lưu (object), hỏng/chưa có -> null.
async function readRaw(kv, slug) {
  const text = await kv.get(keyOf(slug));
  if (!text) return null;
  try {
    const data = JSON.parse(text);
    return data && typeof data === "object" ? data : null;
  } catch {
    return null;
  }
}

// Chỗ đã lưu (dòng hỏng coi như chưa có). Dòng cũ không có phần azure vẫn đọc bình thường.
const readSaved = async (kv, slug) => cleanPosition(await readRaw(kv, slug), Number.MAX_SAFE_INTEGER);

// Ước tính ký tự Azure tháng này của mọi cuốn: liệt kê các dòng pos:* rồi đọc từng dòng.
// Tốn 1 lần "list" + mỗi cuốn 1 lần đọc (KV miễn phí: 1.000 lần list và 100.000 lần đọc mỗi ngày;
// thư viện riêng vài chục cuốn, mỗi lần mở trang đọc / trang Cài đặt mới hỏi một lần -> rất dư).
export async function azureMonthTotal(kv, now = Date.now()) {
  const names = [];
  let cursor;
  do {
    const page = await kv.list({ prefix: "pos:", cursor, limit: 1000 });
    names.push(...page.keys.map((k) => k.name));
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  const values = await Promise.all(names.map((name) => kv.get(name)));
  return { month: azureMonth(now), used: sumAzure(values, now), books: names.length };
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
      const reply = { ok: true, position: await readSaved(kv, slug) };
      if (url.searchParams.get("azure") === "1") {
        // Đếm lỗi không làm hỏng việc lấy chỗ nghe
        try {
          const { month, used } = await azureMonthTotal(kv, now);
          reply.azure = { month, used };
        } catch {
          reply.azure = null;
        }
      }
      return json(reply);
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
    const raw = await readRaw(kv, slug);
    const saved = cleanPosition(raw, Number.MAX_SAFE_INTEGER);
    const { azure, counted } = addAzure(raw?.azure, cleanAzureBatch(body.azure), now);
    const same = samePlace(saved, pos);
    // Cùng chỗ như đã lưu và không có ký tự Azure mới: không ghi lại (tiết kiệm lượt ghi KV)
    if (same && !counted) return json({ ok: true, saved: false, counted: false, position: saved });
    // Giờ lưu lấy theo đồng hồ máy chủ (đồng hồ các máy có thể lệch nhau); máy lưu sau cùng thắng.
    // Chỉ cộng ký tự (chỗ không đổi) thì giữ nguyên giờ cũ.
    const position = same ? saved : { ...pos, at: now };
    await kv.put(keyOf(slug), JSON.stringify(azure ? { ...position, azure } : position));
    return json({ ok: true, saved: true, counted, position });
  } catch (e) {
    if (e instanceof UserError) return json({ ok: false, code: e.code ?? "input", message: e.message }, e.status);
    return json({ ok: false, code: "error", message: "Lỗi không mong đợi khi nhớ chỗ nghe" }, 500);
  }
}

export const onRequest = (context) => handlePosition(context.request, context.env);
