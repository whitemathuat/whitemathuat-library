// Bước 2 của "Tải EPUB" (trang Đang đọc): lưu một cuốn lên kệ thành MỘT lần lưu (commit) trên GitHub.
// Thư mục mỗi cuốn: dang-doc/<slug>/ gồm book.epub, info.json (tên, tác giả, ngôn ngữ, ngày thêm, bìa)
// và cover.jpg (nếu EPUB có bìa). Sau đó GitHub Action dựng lại trang kệ (.github/workflows/build-books.yml).
//
//   POST /api/save-reading -> thêm sách:
//     { slug, title, author, lang: "vi"|"en"|"zh", blob: "<sha từ /api/upload-epub>", cover: "base64 JPEG" (không bắt buộc) }
//   POST /api/save-reading -> xóa sách khỏi kệ: { slug, delete: true }
//   POST /api/save-reading -> đổi ngôn ngữ (lúc tải lên chọn sai): { slug, setLang: "vi"|"en"|"zh" }
// Cùng luật, cùng chìa khóa GITHUB_TOKEN với functions/api/save-book.js.

import { UserError, json, branchForHost, github, commitFiles, readJsonBody, todayVN, checkSlug, listFiles } from "./save-book.js";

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

// Kiểm tra dữ liệu gửi lên, trả về { slug, dir, files }.
export function readingFiles(body, today) {
  const slug = checkSlug(body);
  const dir = `dang-doc/${slug}`;
  const title = shortText(body.title, "Tên sách", true);
  const author = shortText(body.author, "Tác giả", false);
  if (!LANGS.includes(body.lang)) throw new UserError("Ngôn ngữ phải là Việt, Anh hoặc Trung");
  if (!/^[0-9a-f]{40}$/.test(String(body.blob ?? ""))) throw new UserError("Chưa gửi file EPUB");

  const files = [{ path: `${dir}/book.epub`, sha: body.blob }];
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
  const info = { title, author, lang: body.lang, added: today, cover };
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

    // Xóa khỏi kệ: bỏ cả thư mục dang-doc/<slug> trong một lần lưu (vẫn lấy lại được từ lịch sử Git).
    if (body?.delete === true) {
      const slug = checkSlug(body);
      const paths = await listFiles(fetchFn, token, branch, `dang-doc/${slug}`);
      if (!paths.length) throw new UserError(`Kệ không có sách “${slug}”`, 404);
      const files = paths.map((path) => ({ path, delete: true }));
      const sha = await commitFiles(fetchFn, token, branch, `Website: remove reading book ${slug}`, files);
      return json({ ok: true, message: "Đã xóa. Kệ sẽ cập nhật sau khoảng 1–2 phút.", branch, commit: sha });
    }

    if (body?.setLang !== undefined) {
      const sha = await changeLang(fetchFn, token, branch, body);
      return json({ ok: true, message: "Đã đổi ngôn ngữ. Kệ sẽ cập nhật sau khoảng 1–2 phút.", branch, commit: sha });
    }

    const { slug, dir, files } = readingFiles(body, todayVN());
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
