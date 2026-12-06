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
// audioBytes / audioCount = phần giọng đọc VieNeu ("<nhánh>/giong/...", DECISIONS 40), đã nằm trong bytes / count.
export async function bucketUsage(bucket) {
  let bytes = 0;
  let count = 0;
  let audioBytes = 0;
  let audioCount = 0;
  let cursor;
  do {
    const page = await bucket.list({ cursor, limit: 1000 });
    for (const obj of page.objects) {
      bytes += obj.size;
      count += 1;
      if (isAudioKey(obj.key)) {
        audioBytes += obj.size;
        audioCount += 1;
      }
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return { bytes, count, audioBytes, audioCount };
}

// File giọng đọc VieNeu: "<nhánh>/giong/<slug>/<giọng>/<tệp>"
export const isAudioKey = (key) => /^[^/]+\/giong\//.test(String(key ?? ""));

// Xóa MỌI file có tên bắt đầu bằng prefix (ví dụ "dev/giong/me-muoi/"), mất thật.
// Hỏi danh sách hết các trang trước (R2 trả 1000 file mỗi lần), rồi mới xóa, mỗi lần tối đa 1000 file.
// prefix phải kết thúc bằng "/" để "me-muoi/" không đụng tới "me-muoi-2/".
// Trả về { count, bytes } đã xóa.
export async function deletePrefix(bucket, prefix) {
  if (!/^[^/]+\/.+\/$/.test(prefix)) throw new Error(`Tiền tố không an toàn: ${prefix}`);
  const keys = [];
  let bytes = 0;
  let cursor;
  do {
    const page = await bucket.list({ prefix, cursor, limit: 1000 });
    for (const obj of page.objects) {
      if (!obj.key.startsWith(prefix)) continue; // phòng xa
      keys.push(obj.key);
      bytes += obj.size;
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  for (let i = 0; i < keys.length; i += 1000) await bucket.delete(keys.slice(i, i + 1000));
  return { count: keys.length, bytes };
}
