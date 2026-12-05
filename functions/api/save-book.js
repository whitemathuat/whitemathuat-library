// Chức năng "Lưu sách" của trang web: nhận file sách từ trình duyệt rồi ghi lên GitHub
// thành MỘT lần lưu (commit). Sau đó GitHub tự dựng trang (.github/workflows/build-books.yml)
// và Cloudflare tự đưa lên mạng.
//
// Nằm sau cổng mật khẩu (functions/_middleware.js chặn mọi đường dẫn, kể cả /api).
// Cần biến bí mật GITHUB_TOKEN trên Cloudflare (chìa khóa chỉ mở được kho sách này).
//
//   GET  /api/save-book  -> kiểm tra chìa khóa có dùng được không (không ghi gì)
//   POST /api/save-book  -> lưu sách. Gửi JSON:
//     { slug: "ten-sach",
//       notebook: "<html...>"            (file Kindle; không bắt buộc: truyện không Kindle thì gõ tên tay; phim thì không có)
//       cover: "base64 của ảnh JPEG"      (không bắt buộc; phim mới thì bắt buộc = poster)
//       review: { links: [{url, text}], rating: "10", note_text: "", text: "bài review",
//                 type, status, from, to, stopped_at, drop_date,          (DECISIONS 24, đều không bắt buộc)
//                 title, director, year, episodes, minutes, genre }       (phim; phim bắt buộc có title)
//                 title, author                                            (truyện không có file Kindle, bắt buộc có title; DECISIONS 30)
//       drop: "lý do drop" (ghi file drop.md; chữ rỗng "" = xóa drop.md) (không bắt buộc)
//       epub_notes: { title, author, source: "epub", sections }  (highlight chép từ trang đọc EPUB -> notes.json;
//                   không bắt buộc; DECISIONS 29 bước 3, dạng ở js/epub-notes.js) }
//     Mỗi truyện chỉ một nguồn ghi chú: Kindle (notebook.html) HOẶC EPUB (notes.json không có notebook.html).
//     Gửi lẫn hai nguồn, hoặc đổi nguồn của truyện đã có, đều bị từ chối kèm lời giải thích.
//     Khóa nào không gửi thì giữ giá trị cũ trong review.md (sửa sách không làm mất ngày, trạng thái...).
//   POST /api/save-book  -> xóa hẳn một cuốn: { slug: "ten-sach", delete: true }
//     (xóa cả thư mục novels/ten-sach trong một lần lưu; vẫn lấy lại được từ lịch sử Git)

import { cleanEpubNotes, MAX_NOTES_BYTES } from "../../js/epub-notes.js";

const REPO = "whitemathuat/whitemathuat-library";
const PRODUCTION_HOST = "whitemathuat-library.pages.dev"; // trang chính -> nhánh main (lên mạng)
const DEV_HOST = "dev.whitemathuat-library.pages.dev"; // bản thử của nhánh dev -> nhánh dev
const AUTHOR = { name: "whitemathuat", email: "294406544+whitemathuat@users.noreply.github.com" };

const MAX_NOTEBOOK_BYTES = 5 * 1024 * 1024; // file Kindle lớn nhất ~5 MB
const MAX_COVER_BYTES = 300 * 1024; // giống giới hạn của npm run check
const MAX_REVIEW_CHARS = 50000;

// Lỗi có lời giải thích cho người dùng (hiện ra trên trang web).
export class UserError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8" } });

// Trang nào thì lưu vào nhánh đó. Địa chỉ lạ (chạy trên máy, bản thử khác) -> không cho lưu.
export function branchForHost(host) {
  if (host === PRODUCTION_HOST) return "main";
  if (host === DEV_HOST) return "dev";
  return null;
}

// Gửi một yêu cầu tới GitHub, trả về câu trả lời thô (Response).
// rawBody = chữ JSON đã sẵn, hoặc dòng dữ liệu chảy thẳng (file EPUB lớn: functions/api/upload-epub.js).
export function githubFetch(fetchFn, token, method, apiPath, rawBody) {
  return fetchFn(`https://api.github.com/repos/${REPO}${apiPath}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "reading-library-site",
      ...(rawBody ? { "Content-Type": "application/json" } : {}),
    },
    body: rawBody,
    ...(rawBody && typeof rawBody !== "string" ? { duplex: "half" } : {}), // dữ liệu chảy thẳng
  });
}

// Mã lỗi của GitHub -> lỗi dễ hiểu.
export function githubError(status) {
  const hint = status === 401 || status === 403 ? " (chìa khóa GitHub sai, hết hạn hoặc thiếu quyền)" : "";
  const err = new UserError(`GitHub trả lỗi ${status}${hint}`, 502);
  err.githubStatus = status;
  return err;
}

// Gọi GitHub. Trả về dữ liệu JSON, hoặc báo lỗi dễ hiểu.
export async function github(fetchFn, token, method, apiPath, body) {
  const res = await githubFetch(fetchFn, token, method, apiPath, body ? JSON.stringify(body) : undefined);
  if (res.status === 404 && method === "GET") return null; // không có (file chưa tồn tại...)
  if (!res.ok) throw githubError(res.status);
  return res.status === 204 ? {} : res.json();
}

// Một dòng thông tin trong review.md không được chứa xuống dòng (sẽ làm hỏng file).
function oneLine(value, name) {
  const text = String(value ?? "").trim();
  if (/[\r\n]/.test(text)) throw new UserError(`${name} không được xuống dòng`);
  return text;
}

// Ngày hôm nay theo giờ Việt Nam, dạng dd/mm/yyyy
export function todayVN(now = new Date()) {
  return now.toLocaleDateString("en-GB", { timeZone: "Asia/Ho_Chi_Minh" });
}

// Các khóa mới của review.md (truyện + phim, DECISIONS 24), theo thứ tự ghi vào file.
export const ITEM_KEYS = ["type", "status", "from", "to", "stopped_at", "drop_date"];
export const PHIM_KEYS = ["title", "director", "year", "episodes", "minutes", "genre"];
// Truyện không có file Kindle: tên + tác giả gõ tay (truyện có Kindle thì lấy tên trong file Kindle, không ghi 2 dòng này).
export const TRUYEN_KEYS = ["title", "author"];
const DATE_KEYS = ["from", "to", "drop_date"];
const MAX_DROP_CHARS = 20000;

// Kiểm tra một khóa mới, trả về giá trị đã dọn (chữ rỗng = không ghi dòng đó).
function itemValue(key, value) {
  const text = oneLine(value, key);
  if (!text) return "";
  if (text.includes("---") || text.length > 200) throw new UserError(`Ô ${key} không hợp lệ`);
  if (key === "type" && !["truyen", "phim"].includes(text)) throw new UserError("Loại phải là truyện hoặc phim");
  if (key === "status" && !["dang-doc", "xong", "drop"].includes(text)) throw new UserError("Trạng thái không hợp lệ");
  if (DATE_KEYS.includes(key) && !/^\d{2}\/\d{2}\/\d{4}$/.test(text)) throw new UserError("Ngày phải dạng dd/mm/yyyy");
  if (key === "year" && !/^\d{4}$/.test(text)) throw new UserError("Năm phải có 4 chữ số");
  if ((key === "episodes" || key === "minutes") && !/^\d{1,5}$/.test(text)) throw new UserError("Số tập / số phút phải là số");
  return text;
}

// Các dòng khóa mới. Mặc định (truyện, đã xong) thì không ghi, để file của sách cũ giữ y như trước.
// kindle = truyện có file Kindle (tên lấy từ file đó). false = truyện gõ tên tay: ghi title + author.
function itemLines(review, kindle) {
  const type = itemValue("type", review.type) || "truyen";
  const lines = [];
  if (type === "phim") lines.push("type: phim");
  const status = itemValue("status", review.status);
  if (status && status !== "xong") lines.push(`status: ${status}`);
  for (const key of ITEM_KEYS.slice(2)) {
    const value = itemValue(key, review[key]);
    if (value) lines.push(`${key}: ${value}`);
  }
  if (type === "phim") {
    if (!itemValue("title", review.title)) throw new UserError("Phim cần có tên");
    for (const key of PHIM_KEYS) {
      const value = itemValue(key, review[key]);
      if (value) lines.push(`${key}: ${value}`);
    }
  }
  if (type === "truyen" && !kindle) {
    if (!itemValue("title", review.title)) throw new UserError("Truyện không có file Kindle cần có tên truyện");
    for (const key of TRUYEN_KEYS) {
      const value = itemValue(key, review[key]);
      if (value) lines.push(`${key}: ${value}`);
    }
  }
  return lines;
}

// Tạo nội dung review.md đúng mẫu mà tools/books.js đọc.
// date = ngày cập nhật (hôm nay); added = ngày thêm sách (sách mới: cũng là hôm nay).
// opts.kindle: truyện có file Kindle (mặc định có). Không có: phải có title, ghi thêm title + author.
export function makeReviewMd(review, date, added = date, { kindle = true } = {}) {
  const lines = [];
  for (const link of review.links ?? []) {
    const url = oneLine(link.url, "Link");
    if (!/^https?:\/\/\S+$/.test(url)) throw new UserError(`Link không hợp lệ: ${url}`);
    const text = oneLine(link.text, "Tên link").replace(/\|/g, "/");
    lines.push(`link: ${url}${text ? ` | ${text}` : ""}`);
  }
  const noteText = oneLine(review.note_text, "Ghi chú ngắn");
  if (noteText) lines.push(`note_text: ${noteText}`);
  const rating = oneLine(review.rating, "Điểm");
  if (rating) {
    if (!/^(10|[0-9])(\.[0-9])?$/.test(rating) || Number(rating) > 10) throw new UserError("Điểm phải từ 0 đến 10");
    lines.push(`rating: ${rating}`);
  }
  lines.push(...itemLines(review, kindle));
  lines.push(`added: ${added}`);
  lines.push(`date: ${date}`);
  const text = String(review.text ?? "").trim();
  if (text.length > MAX_REVIEW_CHARS) throw new UserError("Bài review quá dài");
  return `${lines.join("\n")}\n---\n${text}\n`;
}

// Tên thư mục sách phải đúng luật (chặn cả kiểu "../functions").
export function checkSlug(body) {
  if (!body || typeof body !== "object") throw new UserError("Dữ liệu gửi lên không đúng dạng");
  const slug = String(body.slug ?? "");
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) || slug.length > 60) {
    throw new UserError("Tên thư mục sách chỉ gồm chữ thường không dấu, số và dấu gạch ngang (ví dụ: even-better)");
  }
  return slug;
}

// Lời giải thích khi trộn hai nguồn ghi chú (DECISIONS 29)
const ONE_SOURCE = "Mỗi truyện chỉ một nguồn ghi chú: file Kindle HOẶC highlight từ trang đọc EPUB, không trộn hai nguồn.";

// Kiểm tra dữ liệu gửi lên, trả về danh sách file cần ghi: [{ path, content, encoding }]
function filesFromBody(body) {
  const slug = checkSlug(body);
  const dir = `novels/${slug}`;
  const files = [];

  if (body.notebook != null) {
    const html = String(body.notebook);
    if (new TextEncoder().encode(html).length > MAX_NOTEBOOK_BYTES) throw new UserError("File notebook quá lớn (tối đa 5 MB)");
    if (!html.includes("bookTitle")) throw new UserError("File này không giống file notebook xuất từ Kindle");
    files.push({ path: `${dir}/notebook.html`, content: html, encoding: "utf-8" });
  }

  // Highlight + ghi chú chép từ trang đọc EPUB -> notes.json (cùng dạng trang truyện đã đọc)
  let epubNotes = null;
  if (body.epub_notes != null) {
    if (body.notebook != null) throw new UserError(ONE_SOURCE);
    if (new TextEncoder().encode(JSON.stringify(body.epub_notes)).length > MAX_NOTES_BYTES) throw new UserError("Ghi chú EPUB quá lớn (tối đa 5 MB)");
    epubNotes = cleanEpubNotes(body.epub_notes);
    if (!epubNotes) throw new UserError("Ghi chú từ EPUB không đúng dạng");
  }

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
  }

  if (body.review != null) {
    if (typeof body.review !== "object") throw new UserError("Phần review không đúng dạng");
    files.push({ path: `${dir}/review.md`, content: makeReviewMd(body.review, todayVN()), encoding: "utf-8" });
  }

  // Lý do drop (drop.md): có chữ = ghi file; chữ rỗng = xóa file (xử lý trong handleSave).
  let dropText = null;
  if (body.drop != null) {
    if (typeof body.drop !== "string") throw new UserError("Lý do drop không đúng dạng");
    dropText = body.drop.trim();
    if (dropText.length > MAX_DROP_CHARS) throw new UserError("Lý do drop quá dài");
    if (dropText) files.push({ path: `${dir}/drop.md`, content: `${dropText}\n`, encoding: "utf-8" });
  }

  if (!files.length && dropText === null && !epubNotes) throw new UserError("Chưa có gì để lưu");
  return { slug, dir, files, dropText, epubNotes };
}

// Đọc review.md cũ trên GitHub: { added: "dd/mm/yyyy" hoặc null, meta: { khóa: giá trị } }.
// Chưa có file -> null. Dùng khi sửa: giữ ngày thêm sách và các khóa mới mà trang không gửi.
export async function readOldReview(fetchFn, token, branch, dir) {
  const file = await github(fetchFn, token, "GET", `/contents/${dir}/review.md?ref=${branch}`);
  if (!file) return null;
  let text = "";
  try {
    // GitHub gửi file dạng base64; giải mã ra chữ UTF-8 (tên phim có dấu tiếng Việt)
    const bytes = Uint8Array.from(atob(String(file.content ?? "").replace(/\s/g, "")), (c) => c.charCodeAt(0));
    text = new TextDecoder().decode(bytes);
  } catch {
    text = "";
  }
  const meta = {};
  for (const line of text.split("---")[0].split("\n")) {
    const colon = line.indexOf(":");
    if (colon > 0) meta[line.slice(0, colon).trim()] = line.slice(colon + 1).trim();
  }
  const added = /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(meta.added ?? "") ? meta.added : null;
  return { added, meta };
}

// Khóa mới của review: khóa nào trang gửi lên thì dùng giá trị mới, không gửi thì giữ giá trị cũ.
function mergeReview(review, oldMeta) {
  const merged = { ...review };
  for (const key of new Set([...ITEM_KEYS, ...PHIM_KEYS, ...TRUYEN_KEYS])) {
    if (!(key in review) && oldMeta?.[key] != null) merged[key] = oldMeta[key];
  }
  return merged;
}

// GitHub có file này không (để biết có cần xóa drop.md cũ không)
async function fileExists(fetchFn, token, branch, filePath) {
  return Boolean(await github(fetchFn, token, "GET", `/contents/${filePath}?ref=${branch}`));
}

// Liệt kê mọi file trong một thư mục trên GitHub (kể cả thư mục con). Không có thư mục -> [].
export async function listFiles(fetchFn, token, branch, dir) {
  const items = await github(fetchFn, token, "GET", `/contents/${dir}?ref=${branch}`);
  if (!Array.isArray(items)) return [];
  const paths = [];
  for (const item of items) {
    if (item.type === "dir") paths.push(...(await listFiles(fetchFn, token, branch, item.path)));
    else paths.push(item.path);
  }
  return paths;
}

// Ghi các file lên nhánh thành một lần lưu. File có delete: true thì bị xóa;
// file có sha = dùng lại dữ liệu đã gửi lên GitHub từ trước (file EPUB lớn, functions/api/upload-epub.js). Nếu đúng lúc đó nhánh vừa đổi, thử lại một lần.
export async function commitFiles(fetchFn, token, branch, message, files) {
  for (let attempt = 1; ; attempt++) {
    const ref = await github(fetchFn, token, "GET", `/git/ref/heads/${branch}`);
    if (!ref) throw new UserError(`Không thấy nhánh ${branch} trên GitHub`, 502);
    const parentSha = ref.object.sha;
    const parent = await github(fetchFn, token, "GET", `/git/commits/${parentSha}`);

    const tree = [];
    for (const f of files) {
      if (f.delete) {
        tree.push({ path: f.path, mode: "100644", type: "blob", sha: null }); // sha null = xóa file này
        continue;
      }
      if (f.sha) {
        tree.push({ path: f.path, mode: "100644", type: "blob", sha: f.sha });
        continue;
      }
      const blob = await github(fetchFn, token, "POST", "/git/blobs", { content: f.content, encoding: f.encoding });
      tree.push({ path: f.path, mode: "100644", type: "blob", sha: blob.sha });
    }
    const newTree = await github(fetchFn, token, "POST", "/git/trees", { base_tree: parent.tree.sha, tree });
    const when = new Date().toISOString();
    const commit = await github(fetchFn, token, "POST", "/git/commits", {
      message,
      tree: newTree.sha,
      parents: [parentSha],
      author: { ...AUTHOR, date: when },
      committer: { ...AUTHOR, date: when },
    });
    try {
      await github(fetchFn, token, "PATCH", `/git/refs/heads/${branch}`, { sha: commit.sha, force: false });
      return commit.sha;
    } catch (e) {
      // 422 = nhánh vừa có lần lưu khác chen vào -> làm lại từ đầu một lần
      if (e.githubStatus === 422 && attempt < 2) continue;
      throw e;
    }
  }
}

// Đọc dữ liệu gửi lên. Chống trang lạ gửi lệnh lưu thay bạn: phải gửi JSON, và (nếu có) từ chính trang này.
// Dùng chung với functions/api/save-settings.js.
export function checkJsonRequest(request, url) {
  const origin = request.headers.get("Origin");
  if (origin && origin !== url.origin) throw new UserError("Yêu cầu đến từ trang khác", 403);
  if (!(request.headers.get("Content-Type") || "").startsWith("application/json")) {
    throw new UserError("Dữ liệu phải gửi dạng JSON", 415);
  }
}

export async function readJsonBody(request, url) {
  checkJsonRequest(request, url);
  try {
    return await request.json();
  } catch {
    throw new UserError("Dữ liệu gửi lên không đọc được");
  }
}

// Phần chính, tách riêng để tools/check_save.js thử được với GitHub giả.
export async function handleSave(request, env, fetchFn = fetch) {
  try {
    const url = new URL(request.url);
    const branch = branchForHost(url.host);
    if (!branch) throw new UserError("Chỉ lưu được từ trang web chính hoặc bản thử dev", 403);
    if (!env.GITHUB_TOKEN) throw new UserError("Chưa đặt chìa khóa GITHUB_TOKEN trên Cloudflare", 503);
    const token = env.GITHUB_TOKEN;

    // Kiểm tra chìa khóa: đọc thử nhánh, không ghi gì.
    if (request.method === "GET") {
      const ref = await github(fetchFn, token, "GET", `/git/ref/heads/${branch}`);
      if (!ref) throw new UserError(`Chìa khóa không đọc được kho sách (nhánh ${branch})`, 502);
      return json({ ok: true, message: `Chìa khóa dùng được. Sách sẽ lưu vào nhánh ${branch}.`, branch });
    }
    if (request.method !== "POST") throw new UserError("Cách gọi không được hỗ trợ", 405);

    const body = await readJsonBody(request, url);

    // Xóa hẳn một cuốn sách: bỏ cả thư mục của nó trong một lần lưu.
    if (body?.delete === true) {
      const slug = checkSlug(body);
      const paths = await listFiles(fetchFn, token, branch, `novels/${slug}`);
      if (!paths.length) throw new UserError(`Thư viện không có sách “${slug}”`, 404);
      const files = paths.map((path) => ({ path, delete: true }));
      const sha = await commitFiles(fetchFn, token, branch, `Website: delete book ${slug}`, files);
      return json({ ok: true, message: "Đã xóa. Thư viện sẽ cập nhật sau khoảng 1–2 phút.", branch, commit: sha });
    }

    const { slug, dir, files, dropText, epubNotes } = filesFromBody(body);
    const hasFile = (name) => files.some((f) => f.path.endsWith(`/${name}`));

    // Truyện hay phim: theo review gửi lên, không gửi thì theo review.md cũ.
    const old = await readOldReview(fetchFn, token, branch, dir);
    const oldType = old?.meta.type === "phim" ? "phim" : "truyen";
    const type = body.review && "type" in body.review ? (body.review.type === "phim" ? "phim" : "truyen") : oldType;
    if (old && type !== oldType) throw new UserError("Không đổi được truyện thành phim (hoặc ngược lại)");
    const notebookOnGithub = hasFile("notebook.html") || (await fileExists(fetchFn, token, branch, `${dir}/notebook.html`));

    if (type === "phim") {
      // Phim: không có file Kindle; phim mới cần review (tên phim) + poster.
      if (notebookOnGithub) throw new UserError("Phim không có file notebook Kindle (thư mục này là một cuốn truyện)");
      if (!old && (!body.review || !hasFile("cover.jpg"))) throw new UserError("Phim mới cần có tên phim và poster");
    } else if (!notebookOnGithub && !old && (!body.review || !hasFile("cover.jpg"))) {
      // Truyện mới không có file Kindle (DECISIONS 30): cần tên truyện (trong review) + ảnh bìa.
      throw new UserError(epubNotes && !body.review ? "Truyện này chưa có trong thư viện: bấm “Thêm vào thư viện” trước" : "Truyện mới cần file Kindle, hoặc tên truyện gõ tay + ảnh bìa");
    }

    // Mỗi truyện một nguồn ghi chú (DECISIONS 29): truyện Kindle không nhận highlight EPUB,
    // truyện đã có highlight EPUB (notes.json mà không có notebook.html) không nhận file Kindle.
    if (epubNotes) {
      if (type === "phim") throw new UserError("Phim không có highlight");
      if (notebookOnGithub) throw new UserError(`${ONE_SOURCE} Truyện này đã có ghi chú từ file Kindle.`, 409);
    } else if (hasFile("notebook.html") && old && !(await fileExists(fetchFn, token, branch, `${dir}/notebook.html`))) {
      if (await fileExists(fetchFn, token, branch, `${dir}/notes.json`)) {
        throw new UserError(`${ONE_SOURCE} Truyện này đã có highlight từ trang đọc EPUB.`, 409);
      }
    }

    // Sửa: giữ ngày thêm sách cũ (để nút "Mới thêm" không đẩy cuốn vừa sửa lên đầu)
    // và giữ các khóa mới (loại, trạng thái, ngày, thông tin phim) mà trang không gửi.
    const reviewFile = files.find((f) => f.path.endsWith("/review.md"));
    if (reviewFile) {
      // Truyện không có notebook trên GitHub: tên + tác giả gõ tay nằm trong review.md
      const kindle = type === "phim" || notebookOnGithub;
      reviewFile.content = makeReviewMd(mergeReview(body.review, old?.meta), todayVN(), old?.added ?? undefined, { kindle });
    }

    // notes.json từ EPUB: tên + tác giả theo review (gõ ở trang Thêm/Sửa, hoặc review.md cũ) nếu có
    if (epubNotes) {
      const merged = mergeReview(body.review ?? {}, old?.meta);
      if (merged.title) epubNotes.title = String(merged.title).trim();
      if (merged.author != null) epubNotes.author = String(merged.author).trim();
      files.push({ path: `${dir}/notes.json`, content: JSON.stringify(epubNotes, null, 2), encoding: "utf-8" });
    }

    // Lý do drop để trống: xóa drop.md cũ (nếu có)
    if (dropText === "" && (await fileExists(fetchFn, token, branch, `${dir}/drop.md`))) {
      files.push({ path: `${dir}/drop.md`, delete: true });
    }
    if (!files.length) throw new UserError("Chưa có gì để lưu");

    const names = files.map((f) => f.path.split("/").pop()).join(", ");
    const sha = await commitFiles(fetchFn, token, branch, `Website: save book ${slug} (${names})`, files);
    return json({ ok: true, message: "Đã lưu. Trang sẽ cập nhật sau khoảng 1–2 phút.", branch, commit: sha });
  } catch (e) {
    if (e instanceof UserError) return json({ ok: false, message: e.message }, e.status);
    return json({ ok: false, message: "Lỗi không mong đợi khi lưu" }, 500);
  }
}

export const onRequest = (context) => handleSave(context.request, context.env);
