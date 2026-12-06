// Bước 2 của "Tải EPUB" (trang Đang đọc): lưu một cuốn lên kệ thành MỘT lần lưu (commit) trên GitHub.
// File EPUB đã nằm trong kho R2 từ bước 1 (functions/api/upload-epub.js, DECISIONS 28).
// Thư mục mỗi cuốn trên GitHub: dang-doc/<slug>/ gồm info.json (tên, tác giả, ngôn ngữ, ngày thêm, bìa,
// storage: "r2", size) và cover.jpg (nếu EPUB có bìa). Sách tải lên trước khi có R2 thì còn book.epub
// ngay trong thư mục này. Sau đó GitHub Action dựng lại trang kệ (.github/workflows/build-books.yml).
//
//   POST /api/save-reading -> thêm sách (file đã có trong R2):
//     { slug, title, author, lang: "vi"|"en"|"zh", cover: "base64 JPEG" (không bắt buộc) }
//   POST /api/save-reading -> xóa sách khỏi kệ: { slug, delete: true } (xóa cả file trong R2, giọng đọc VieNeu "<nhánh>/giong/<slug>/" và highlight "hl:<slug>" trong KV;
//     truyện cùng tên trong thư viện novels/ giữ nguyên)
//   POST /api/save-reading -> đổi ngôn ngữ (lúc tải lên chọn sai): { slug, setLang: "vi"|"en"|"zh" }
// Cùng luật, cùng chìa khóa GITHUB_TOKEN với functions/api/save-book.js.

import { UserError, json, branchForHost, github, commitFiles, readJsonBody, todayVN, checkSlug, listFiles } from "./save-book.js";
import { epubBucket, deletePrefix } from "./epub-store.js";
import { epubKey } from "../../js/storage-helpers.js";
import { bookAudioPrefix } from "../../js/vieneu-helpers.js";

export const LANGS = ["vi", "en", "zh"]; // Việt, Anh, Trung
const MAX_COVER_BYTES = 300 * 1024;
const MAX_TEXT = 200; // tên sách, tác giả

// Một dòng chữ ngắn (tên sách, tác giả).
function shortText(value, name, required) {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  if (required && !text) throw new UserError(`Thiếu ${name}`);
  if (text.length > MAX_TEXT) throw new UserError(`${name} quá dài`);
  return text;
}

// Kiểm tra dữ liệu gửi lên, trả về { slug, dir, files }. size = cỡ file EPUB trong R2 (byte).
export function readingFiles(body, today, size) {
  const slug = checkSlug(body);
  const dir = `dang-doc/${slug}`;
  const title = shortText(body.title, "Tên sách", true);
  const author = shortText(body.author, "Tác giả", false);
  if (!LANGS.includes(body.lang)) throw new UserError("Ngôn ngữ phải là Việt, Anh hoặc Trung");

  const files = [];
  let cover = null;
  if (body.cover != null) {
    let bytes;
    try {
      bytes = Uint8Array.from(atob(String(body.cover)), (c) => c.charCodeAt(0));
    } catch {
      throw new UserError("Ảnh bìa bị hỏng khi gửi lên");
    }
    if (bytes.length > MAX_COVER_BYTES) throw new UserError("Ảnh bìa quá nặng (tối đa 300 KB)");
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) throw new UserError("Ảnh bìa phải là ảnh JPEG");
    files.push({ path: `${dir}/cover.jpg`, content: String(body.cover), encoding: "base64" });
    cover = "cover.jpg";
  }
  const info = { title, author, lang: body.lang, added: today, cover, storage: "r2", size };
  files.push({ path: `${dir}/info.json`, content: `${JSON.stringify(info, null, 2)}\n`, encoding: "utf-8" });
  return { slug, dir, files };
}

// Đổi ngôn ngữ trong info.json đang có trên GitHub, giữ nguyên mọi thứ khác. Trả về mã commit.
async function changeLang(fetchFn, token, branch, body) {
  const slug = checkSlug(body);
  if (!LANGS.includes(body.setLang)) throw new UserError("Ngôn ngữ phải là Việt, Anh hoặc Trung");
  const filePath = `dang-doc/${slug}/info.json`;
  const file = await github(fetchFn, token, "GET", `/contents/${filePath}?ref=${branch}`);
  if (!file) throw new UserError(`Kệ không có sách “${slug}”`, 404);
  let info;
  try {
    // GitHub gửi file dạng base64; giải mã ra chữ UTF-8 (tên sách có dấu)
    const bytes = Uint8Array.from(atob(String(file.content ?? "").replace(/\s/g, "")), (c) => c.charCodeAt(0));
    info = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    info = null;
  }
  if (!info || typeof info !== "object" || !info.title) throw new UserError("Thông tin sách (info.json) bị hỏng", 500);
  info.lang = body.setLang;
  const files = [{ path: filePath, content: `${JSON.stringify(info, null, 2)}\n`, encoding: "utf-8" }];
  return commitFiles(fetchFn, token, branch, `Website: set language of reading book ${slug} to ${body.setLang}`, files);
}

// Phần chính, tách riêng để tools/check_dang_doc.js thử được với GitHub giả.
export async function handleReading(request, env, fetchFn = fetch) {
  try {
    const url = new URL(request.url);
    const branch = branchForHost(url.host);
    if (!branch) throw new UserError("Chỉ lưu được từ trang web chính hoặc bản thử dev", 403);
    if (!env.GITHUB_TOKEN) throw new UserError("Chưa đặt chìa khóa GITHUB_TOKEN trên Cloudflare", 503);
    if (request.method !== "POST") throw new UserError("Cách gọi không được hỗ trợ", 405);
    const token = env.GITHUB_TOKEN;
    const body = await readJsonBody(request, url);

    // Xóa khỏi kệ: bỏ cả thư mục dang-doc/<slug> trong một lần lưu, rồi xóa file EPUB trong R2 (mất thật).
    // Sách cũ không có file trong R2 thì chỉ xóa trên GitHub; file R2 sót lại (lưu bước 2 lỗi) thì chỉ xóa file đó.
    if (body?.delete === true) {
      const slug = checkSlug(body);
      const key = epubKey(branch, slug);
      const bucket = env.SACH_EPUB;
      const inR2 = bucket ? Boolean(await bucket.head(key)) : false;
      const paths = await listFiles(fetchFn, token, branch, `dang-doc/${slug}`);
      // Giọng đọc VieNeu đọc sẵn của cuốn này (DECISIONS 42): "<nhánh>/giong/<slug>/..." cũng xóa theo
      const audio = bucket ? await bucket.list({ prefix: bookAudioPrefix(branch, slug), limit: 1 }) : null;
      const hasAudio = Boolean(audio?.objects?.length);
      if (!paths.length && !inR2 && !hasAudio) throw new UserError(`Kệ không có sách “${slug}”`, 404);
      let sha = null;
      if (paths.length) {
        const files = paths.map((path) => ({ path, delete: true }));
        sha = await commitFiles(fetchFn, token, branch, `Website: remove reading book ${slug}`, files);
      }
      if (inR2) await bucket.delete(key);
      if (hasAudio) await deletePrefix(bucket, bookAudioPrefix(branch, slug));
      // Highlight trên trang đọc (kho KV, DECISIONS 31) cũng bỏ đi. Truyện trong thư viện (novels/) không bị đụng tới.
      if (env.VI_TRI) await env.VI_TRI.delete(`hl:${slug}`);
      return json({ ok: true, message: "Đã xóa. Kệ sẽ cập nhật sau khoảng 1–2 phút.", branch, commit: sha });
    }

    if (body?.setLang !== undefined) {
      const sha = await changeLang(fetchFn, token, branch, body);
      return json({ ok: true, message: "Đã đổi ngôn ngữ. Kệ sẽ cập nhật sau khoảng 1–2 phút.", branch, commit: sha });
    }

    // File EPUB phải đã nằm trong R2 (bước 1); cỡ file lấy từ kho, không tin số trình duyệt gửi.
    const slug = checkSlug(body);
    const stored = await epubBucket(env).head(epubKey(branch, slug));
    if (!stored) throw new UserError("Chưa gửi file EPUB (hoặc gửi bị lỗi), thử lại nhé");
    const { dir, files } = readingFiles(body, todayVN(), stored.size);
    // Không ghi đè sách đã có trên kệ
    if (await github(fetchFn, token, "GET", `/contents/${dir}/info.json?ref=${branch}`)) {
      throw new UserError("Trên kệ đã có sách cùng tên thư mục này", 409);
    }
    const sha = await commitFiles(fetchFn, token, branch, `Website: add reading book ${slug}`, files);
    return json({ ok: true, message: "Đã lưu. Kệ sẽ cập nhật sau khoảng 1–2 phút.", branch, commit: sha });
  } catch (e) {
    if (e instanceof UserError) return json({ ok: false, message: e.message }, e.status);
    return json({ ok: false, message: "Lỗi không mong đợi khi lưu" }, 500);
  }
}

export const onRequest = (context) => handleReading(context.request, context.env);
