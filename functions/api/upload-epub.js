// Bước 1 của "Tải EPUB" (trang Đang đọc): gửi file .epub lên GitHub, CHƯA lưu vào kho.
// File EPUB có thể nặng tới 25 MB, nên máy chủ không mở nó ra: dữ liệu từ trình duyệt
// chảy thẳng sang GitHub (máy chủ Cloudflare chỉ có rất ít thời gian tính toán cho mỗi lần gọi).
// GitHub trả về mã của dữ liệu (sha); bước 2 (functions/api/save-reading.js) dùng mã đó để lưu sách.
//
//   POST /api/upload-epub  -> gửi đúng chữ JSON mà GitHub cần:
//     {"encoding":"base64","content":"<file .epub mã hóa base64>"}
//   Trả về { ok: true, blob: "<sha>" }
// Cùng luật với save-book: chỉ từ trang chính/bản thử dev, phải là JSON, không nhận từ trang khác.

import { UserError, json, branchForHost, checkJsonRequest, githubFetch, githubError } from "./save-book.js";

export const MAX_EPUB_BYTES = 25_000_000; // 25 MB (Cloudflare chỉ phục vụ file dưới 25 MiB)
// Đầu dữ liệu bắt buộc; "UEsDB" = 4 chữ đầu của một file zip ("PK\3\4") khi mã hóa base64.
export const BODY_START = '{"encoding":"base64","content":"UEsDB';
// Độ dài lớn nhất của cả chữ gửi lên (base64 dài hơn file gốc 4/3 lần)
export const MAX_BODY_BYTES = BODY_START.length + Math.ceil(MAX_EPUB_BYTES / 3) * 4 + 2;

// Kiểm tra dữ liệu ngay khi nó chảy qua: đầu phải đúng mẫu, tổng không vượt quá độ dài đã báo.
function checker(length, state) {
  const start = new TextEncoder().encode(BODY_START);
  let seen = 0;
  return new TransformStream({
    transform(chunk, controller) {
      for (let i = 0; i < chunk.length && seen + i < start.length; i++) {
        if (chunk[i] !== start[seen + i]) {
          state.error = new UserError("File này không phải EPUB (không đúng dạng zip)");
          throw state.error;
        }
      }
      seen += chunk.length;
      if (seen > length) {
        state.error = new UserError("Dữ liệu gửi lên dài hơn đã báo");
        throw state.error;
      }
      controller.enqueue(chunk);
    },
    flush() {
      if (seen < start.length) {
        state.error = new UserError("File EPUB trống hoặc hỏng");
        throw state.error;
      }
    },
  });
}

// Phần chính, tách riêng để tools/check_dang_doc.js thử được với GitHub giả.
export async function handleUpload(request, env, fetchFn = fetch) {
  try {
    const url = new URL(request.url);
    const branch = branchForHost(url.host);
    if (!branch) throw new UserError("Chỉ lưu được từ trang web chính hoặc bản thử dev", 403);
    if (!env.GITHUB_TOKEN) throw new UserError("Chưa đặt chìa khóa GITHUB_TOKEN trên Cloudflare", 503);
    if (request.method !== "POST") throw new UserError("Cách gọi không được hỗ trợ", 405);
    checkJsonRequest(request, url);

    const length = Number(request.headers.get("Content-Length"));
    if (!Number.isInteger(length) || length <= 0) throw new UserError("Thiếu độ dài dữ liệu", 411);
    if (length > MAX_BODY_BYTES) throw new UserError("File EPUB quá lớn (tối đa 25 MB)", 413);
    if (!request.body) throw new UserError("Chưa có file EPUB");

    // Trên Cloudflare: FixedLengthStream giữ nguyên độ dài để GitHub biết trước cỡ dữ liệu.
    // (Khi thử trong Node không có nó: dùng dòng thường.)
    const pass = typeof FixedLengthStream === "function" ? new FixedLengthStream(length) : new TransformStream();
    const state = { error: null };
    request.body.pipeThrough(checker(length, state)).pipeTo(pass.writable).catch(() => {});

    let res;
    try {
      res = await githubFetch(fetchFn, env.GITHUB_TOKEN, "POST", "/git/blobs", pass.readable);
    } catch (e) {
      throw state.error ?? e;
    }
    if (state.error) throw state.error;
    if (!res.ok) throw githubError(res.status);
    const blob = await res.json();
    return json({ ok: true, blob: blob.sha });
  } catch (e) {
    if (e instanceof UserError) return json({ ok: false, message: e.message }, e.status);
    return json({ ok: false, message: "Lỗi không mong đợi khi gửi file" }, 500);
  }
}

export const onRequest = (context) => handleUpload(context.request, context.env);
