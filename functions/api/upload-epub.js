// Bước 1 của "Tải EPUB" (trang Đang đọc): cất file .epub vào kho R2 (functions/api/epub-store.js),
// CHƯA đưa lên kệ. Bước 2 (functions/api/save-reading.js) ghi info.json + bìa lên GitHub để kệ hiện sách.
// File có thể nặng tới 25 MB, nên máy chủ không mở nó ra: dữ liệu từ trình duyệt chảy thẳng vào R2
// (máy chủ Cloudflare chỉ có rất ít thời gian tính toán cho mỗi lần gọi).
//
//   POST /api/upload-epub?sach=<slug>   Content-Type: application/epub+zip, thân = nguyên file .epub
//   Trả về { ok: true, size }
// Chặn: trang khác gửi thay, file không phải zip, quá 25 MB, trùng sách đã có trên kệ,
// và kho R2 đã dùng tới 9 GB (để không bao giờ vượt 10 GB miễn phí).

import { UserError, json, branchForHost, github, checkSlug } from "./save-book.js";
import { epubBucket, bucketUsage } from "./epub-store.js";
import { epubKey, formatBytes, R2_STOP_BYTES } from "../../js/storage-helpers.js";

export const MAX_EPUB_BYTES = 25_000_000; // 25 MB (giữ như trước; cả cuốn được tải về máy đọc một lần)
export const EPUB_TYPE = "application/epub+zip";
const ZIP_START = [0x50, 0x4b, 0x03, 0x04]; // 4 byte đầu của mọi file zip ("PK\3\4")

// Kiểm tra dữ liệu ngay khi nó chảy qua: đầu phải là zip, tổng không vượt quá độ dài đã báo.
function checker(length, state) {
  let seen = 0;
  return new TransformStream({
    transform(chunk, controller) {
      for (let i = 0; i < chunk.length && seen + i < ZIP_START.length; i++) {
        if (chunk[i] !== ZIP_START[seen + i]) {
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
      if (seen < length) {
        state.error = new UserError("File EPUB gửi lên bị thiếu, thử lại nhé");
        throw state.error;
      }
    },
  });
}

// Phần chính, tách riêng để tools/check_dang_doc.js thử được với GitHub giả + kho R2 giả.
export async function handleUpload(request, env, fetchFn = fetch) {
  try {
    const url = new URL(request.url);
    const branch = branchForHost(url.host);
    if (!branch) throw new UserError("Chỉ lưu được từ trang web chính hoặc bản thử dev", 403);
    if (!env.GITHUB_TOKEN) throw new UserError("Chưa đặt chìa khóa GITHUB_TOKEN trên Cloudflare", 503);
    const bucket = epubBucket(env);
    if (request.method !== "POST") throw new UserError("Cách gọi không được hỗ trợ", 405);
    // Chống trang lạ gửi thay: phải từ chính trang này, và đúng kiểu file EPUB
    // (trình duyệt không cho trang khác gửi kiểu này mà không hỏi trước).
    const origin = request.headers.get("Origin");
    if (origin && origin !== url.origin) throw new UserError("Yêu cầu đến từ trang khác", 403);
    if (request.headers.get("Content-Type") !== EPUB_TYPE) throw new UserError("Chỉ nhận file EPUB", 415);
    const slug = checkSlug({ slug: url.searchParams.get("sach") });

    const length = Number(request.headers.get("Content-Length"));
    if (!Number.isInteger(length) || length <= 0) throw new UserError("Thiếu độ dài dữ liệu", 411);
    if (length > MAX_EPUB_BYTES) throw new UserError("File EPUB quá lớn (tối đa 25 MB)", 413);
    if (!request.body) throw new UserError("Chưa có file EPUB");

    // Không ghi đè sách đã có trên kệ
    if (await github(fetchFn, env.GITHUB_TOKEN, "GET", `/contents/dang-doc/${slug}/info.json?ref=${branch}`)) {
      throw new UserError("Trên kệ đã có sách cùng tên thư mục này", 409);
    }
    // Chốt an toàn: kho R2 không được vượt 9 GB (miễn phí tới 10 GB)
    const usage = await bucketUsage(bucket);
    if (usage.bytes + length > R2_STOP_BYTES) {
      throw new UserError(`Kho R2 đã dùng ${formatBytes(usage.bytes)}, gần hết phần miễn phí. Xóa bớt sách đã đọc xong rồi thử lại.`, 507);
    }

    // Trên Cloudflare: FixedLengthStream báo trước độ dài để R2 nhận dữ liệu chảy thẳng.
    // (Khi thử trong Node không có nó: dùng dòng thường.)
    const pass = typeof FixedLengthStream === "function" ? new FixedLengthStream(length) : new TransformStream();
    const state = { error: null };
    request.body.pipeThrough(checker(length, state)).pipeTo(pass.writable).catch(() => {});
    try {
      await bucket.put(epubKey(branch, slug), pass.readable, { httpMetadata: { contentType: EPUB_TYPE } });
    } catch (e) {
      throw state.error ?? e;
    }
    if (state.error) {
      // File hỏng đã lỡ vào kho: bỏ đi
      await bucket.delete(epubKey(branch, slug)).catch(() => {});
      throw state.error;
    }
    return json({ ok: true, size: length });
  } catch (e) {
    if (e instanceof UserError) return json({ ok: false, message: e.message }, e.status);
    return json({ ok: false, message: "Lỗi không mong đợi khi gửi file" }, 500);
  }
}

export const onRequest = (context) => handleUpload(context.request, context.env);
