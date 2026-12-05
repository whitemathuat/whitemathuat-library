// Trang đọc lấy file EPUB của một cuốn từ kho R2 (DECISIONS 28). Nằm sau cổng mật khẩu.
//   GET /api/epub?sach=<slug>  -> nguyên file .epub (hoặc JSON { ok: false, message } nếu lỗi)
// Sách tải lên trước khi có R2 thì trang đọc lấy thẳng dang-doc/<slug>/book.epub, không qua đây.

import { UserError, json, branchForHost, checkSlug } from "./save-book.js";
import { epubBucket } from "./epub-store.js";
import { epubKey } from "../../js/storage-helpers.js";

export async function handleEpub(request, env) {
  try {
    const url = new URL(request.url);
    const branch = branchForHost(url.host);
    if (!branch) throw new UserError("Chỉ đọc được trên trang web chính hoặc bản thử dev", 403);
    if (request.method !== "GET") throw new UserError("Cách gọi không được hỗ trợ", 405);
    const slug = checkSlug({ slug: url.searchParams.get("sach") });
    const file = await epubBucket(env).get(epubKey(branch, slug));
    if (!file) throw new UserError("Không thấy file EPUB của cuốn này (có thể vừa bị xóa)", 404);
    return new Response(file.body, {
      headers: {
        "Content-Type": "application/epub+zip",
        "Content-Length": String(file.size),
        "Cache-Control": "private, max-age=3600", // máy này giữ 1 giờ, mở lại không tải lại
      },
    });
  } catch (e) {
    if (e instanceof UserError) return json({ ok: false, message: e.message }, e.status);
    return json({ ok: false, message: "Lỗi không mong đợi khi lấy sách" }, 500);
  }
}

export const onRequest = (context) => handleEpub(context.request, context.env);
