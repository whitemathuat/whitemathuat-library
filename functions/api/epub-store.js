// Kho file EPUB trên Cloudflare R2 (DECISIONS 28). Không phải một địa chỉ /api (không có onRequest):
// chỉ là các hàm dùng chung cho upload-epub.js, save-reading.js, epub.js và storage.js.
//
// Kho R2 gắn vào trang trong bảng điều khiển Cloudflare (Pages → Settings → Bindings) với tên SACH_EPUB,
// giống cách gắn kho VI_TRI. Mỗi cuốn = một file "<nhánh>/<slug>.epub" (main = sách thật, dev = bản thử).
// Khác GitHub: xóa file trên R2 là mất thật, kho nhẹ đi ngay.

import { UserError } from "./save-book.js";

// Kho R2 đã gắn chưa; chưa -> lỗi dễ hiểu.
export function epubBucket(env) {
  if (!env.SACH_EPUB) throw new UserError("Chưa gắn kho R2 (SACH_EPUB) trên Cloudflare", 503);
  return env.SACH_EPUB;
}

// Cộng dung lượng mọi file trong kho (cả hai nhánh). R2 trả tối đa 1000 file mỗi lần hỏi.
export async function bucketUsage(bucket) {
  let bytes = 0;
  let count = 0;
  let cursor;
  do {
    const page = await bucket.list({ cursor, limit: 1000 });
    for (const obj of page.objects) {
      bytes += obj.size;
      count += 1;
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return { bytes, count };
}
