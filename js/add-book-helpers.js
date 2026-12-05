// Các hàm nhỏ của trang "Thêm sách", không đụng tới trang web (không DOM),
// nên tools/check_add.js thử được bằng Node.

// Tên thư mục sách từ tên sách: bỏ dấu tiếng Việt, chữ thường, dấu cách -> "-".
// Ví dụ "Even Better" -> "even-better", "Đắc Nhân Tâm" -> "dac-nhan-tam".
export function slugify(title) {
  return String(title ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "") // bỏ dấu
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-") // mọi ký tự khác -> gạch ngang
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
}

// Giống luật của functions/api/save-book.js
export const isValidSlug = (slug) => /^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) && slug.length <= 60;

// Đếm chương / highlight / ghi chú (giống countStats trong tools/utils.js).
// Chương có chương con thì mỗi chương con tính là một chương (giống countChapters
// trong tools/books.js), nên danh sách "chapters" liệt kê từng chương con.
export function bookStats(data) {
  let highlights = 0;
  let notes = 0;
  const chapters = [];
  for (const section of data.sections ?? []) {
    const groups = new Map(); // tên chương con (hoặc "" nếu không có) -> số đếm
    for (const entry of section.entries ?? []) {
      const key = entry.chapter ?? "";
      if (!groups.has(key)) groups.set(key, { h: 0, n: 0 });
      const g = groups.get(key);
      if (entry.type === "pair") (g.h++, g.n++);
      else if (entry.type === "highlight") g.h++;
      else if (entry.type === "note") g.n++;
    }
    if (groups.size === 0) groups.set("", { h: 0, n: 0 }); // chương trống vẫn là 1 chương
    for (const [sub, g] of groups) {
      highlights += g.h;
      notes += g.n;
      // Tên chương con chỉ là số (vd "4") thì ghi kèm tên chương cha cho dễ hiểu
      const title = !sub ? section.title : /^\d+$/.test(sub) ? `${section.title} · ${sub}` : sub;
      chapters.push({ title, highlights: g.h, notes: g.n });
    }
  }
  return { chapters, highlights, notes };
}

// Sách/phim đã có trong thư viện trùng tên thư mục, hoặc trùng tên (không phân biệt hoa thường)
// trong cùng loại: một truyện và phim chuyển thể của nó được trùng tên. Thiếu type = truyện.
export function findExisting(existing, slug, title, type = "truyen") {
  const t = String(title ?? "").trim().toLowerCase();
  const sameType = (b) => (b.type ?? "truyen") === type;
  return existing.find((b) => b.slug === slug || (t && sameType(b) && b.title.trim().toLowerCase() === t)) ?? null;
}

// ---------- Link, điểm, review (giống luật của functions/api/save-book.js) ----------
export const MAX_REVIEW_CHARS = 50000;
export const isValidUrl = (url) => /^https?:\/\/\S+$/.test(url);
export const isValidRating = (r) => r === "" || (/^(10|[0-9])(\.[0-9])?$/.test(r) && Number(r) <= 10);

// ---------- Ngày tháng (gõ tay dạng dd/mm/yyyy) ----------
// Dọn ngày: "1/2/2026", "1.2.2026", "1-2-2026" -> "01/02/2026". Không đúng dạng thì để nguyên (đã bỏ khoảng trắng).
export function cleanDate(text) {
  const t = String(text ?? "").trim();
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t);
  return m ? `${m[1].padStart(2, "0")}/${m[2].padStart(2, "0")}/${m[3]}` : t;
}

// Ngày có thật không (trống cũng được). Ví dụ "31/02/2026" là sai.
export function isValidDate(text) {
  if (text === "") return true;
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text);
  if (!m) return false;
  const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(y, mo - 1, d);
  return y >= 1900 && y <= 2100 && date.getMonth() === mo - 1 && date.getDate() === d;
}

// "dd/mm/yyyy" -> số yyyymmdd để so ngày nào trước
const dateNumber = (text) => {
  const [d, m, y] = text.split("/");
  return Number(y + m + d);
};

// ---------- Truyện / phim: trạng thái, ngày, thông tin phim (DECISIONS 24) ----------
export const STATUSES = ["dang-doc", "xong", "drop"];

// Dọn những gì người dùng gõ: bỏ dòng link trống, bỏ khoảng trắng thừa,
// điểm "8,5" (dấu phẩy kiểu Việt) -> "8.5", ngày "1/2/2026" -> "01/02/2026".
// Không drop thì bỏ chỗ dừng + ngày drop; truyện thì bỏ thông tin phim; phim thì bỏ link + ghi chú ngắn.
// title: tên phim, hoặc tên truyện gõ tay (truyện không có file Kindle); author: tác giả gõ tay (chỉ truyện).
// Truyện có file Kindle thì trang gửi title + author rỗng (tên lấy từ file Kindle).
export function cleanReview({
  links = [], rating = "", note_text = "", text = "",
  type = "truyen", status = "xong", from = "", to = "", stopped_at = "", drop_date = "",
  title = "", author = "", director = "", year = "", episodes = "", minutes = "", genre = "",
}) {
  const phim = type === "phim";
  const drop = status === "drop";
  const t = (v) => String(v ?? "").trim();
  return {
    links: phim
      ? []
      : links.map((l) => ({ url: t(l.url), text: t(l.text) })).filter((l) => l.url || l.text),
    rating: t(rating).replace(",", "."),
    note_text: phim ? "" : t(note_text),
    text: t(text),
    type: phim ? "phim" : "truyen",
    status: STATUSES.includes(status) ? status : "xong",
    from: cleanDate(from),
    to: cleanDate(to),
    stopped_at: drop ? t(stopped_at) : "",
    drop_date: drop ? cleanDate(drop_date) : "",
    title: t(title),
    author: phim ? "" : t(author),
    director: phim ? t(director) : "",
    year: phim ? t(year) : "",
    episodes: phim ? t(episodes) : "",
    minutes: phim ? t(minutes) : "",
    genre: phim ? t(genre) : "",
  };
}

// Phần review còn sai gì? Trả về lời nhắc, hoặc "" nếu ổn. Nhận review đã qua cleanReview.
export function reviewProblem(review) {
  const phim = review.type === "phim";
  if (phim && !review.title) return "Chưa nhập tên phim.";
  for (const link of review.links) {
    if (!link.url) return `Link “${link.text}” chưa có địa chỉ.`;
    if (!isValidUrl(link.url)) return `Địa chỉ link phải bắt đầu bằng https:// (đang là: ${link.url}).`;
  }
  if (phim && review.year && !/^\d{4}$/.test(review.year)) return "Năm phải có 4 chữ số (ví dụ 2024).";
  if (phim && review.episodes && !/^\d{1,5}$/.test(review.episodes)) return "Số tập chỉ gồm chữ số.";
  if (phim && review.minutes && !/^\d{1,5}$/.test(review.minutes)) return "Số phút chỉ gồm chữ số.";
  const dates = [["from", "Ngày bắt đầu"], ["to", "Ngày kết thúc"], ["drop_date", "Ngày drop"]];
  for (const [key, label] of dates) {
    if (!isValidDate(review[key])) return `${label} phải là ngày có thật, dạng dd/mm/yyyy (ví dụ 05/12/2026).`;
  }
  if (review.from && review.to && dateNumber(review.from) > dateNumber(review.to)) return "Ngày bắt đầu đang ở sau ngày kết thúc.";
  const oneLine = ["title", "author", "director", "genre", "stopped_at"].find((k) => review[k].includes("---") || review[k].length > 200);
  if (oneLine) return "Một ô chữ quá dài hoặc có “---”.";
  if (!isValidRating(review.rating)) return "Điểm phải là số từ 0 đến 10 (ví dụ 8 hoặc 8.5).";
  if (review.text.length > MAX_REVIEW_CHARS) return "Bài review quá dài.";
  return "";
}

// Dữ liệu gửi lên /api/save-book. Review trống vẫn gửi: máy chủ tạo review.md có ngày hôm nay,
// để sách mới (hoặc sách vừa sửa) đứng đầu thư viện.
// Khi sửa sách: notebook / coverBase64 / drop để trống (undefined) = giữ file cũ, không gửi.
// drop = lý do drop (file drop.md); chữ rỗng "" = xóa drop.md cũ.
// epubNotes = highlight chép từ trang đọc EPUB (notes.json, js/epub-notes.js); không gửi cùng file Kindle.
export function buildPayload({ slug, notebook, coverBase64, review = {}, drop, epubNotes }) {
  const payload = { slug };
  if (notebook != null) payload.notebook = notebook;
  else if (epubNotes != null) payload.epub_notes = epubNotes;
  if (coverBase64 != null) payload.cover = coverBase64;
  payload.review = cleanReview(review);
  if (drop != null) payload.drop = String(drop).trim();
  return payload;
}

// Lý do drop cần gửi không: chỉ khi khác bản cũ (sách mới: bản cũ là ""). Không drop thì lý do = "".
// Trả về chữ cần gửi, hoặc undefined = không gửi.
export function dropToSend(status, text, original = "") {
  const now = status === "drop" ? String(text ?? "").trim() : "";
  return now === original ? undefined : now;
}

// 3 ô số của phim (trang phim + xem trước ở trang Thêm sách): năm · tập hoặc phút · thể loại.
// Thiếu thì "—". item có year, episodes, minutes, genre.
export function phimStats(item) {
  const length = item.episodes ? [item.episodes, "tập"] : item.minutes ? [item.minutes, "phút"] : ["—", "tập"];
  return [[item.year || "—", "năm"], length, [item.genre || "—", "thể loại"]];
}

// Dữ liệu gửi lên /api/save-book để xóa hẳn một cuốn (nút "Xóa sách" khi sửa).
export const deletePayload = (slug) => ({ slug, delete: true });

// Câu hỏi lại trước khi xóa
export const deleteQuestion = (title, type = "truyen") =>
  type === "phim"
    ? `Xóa hẳn phim “${title}”? Mất cả poster, review.`
    : `Xóa hẳn cuốn “${title}”? Mất cả ghi chú, bìa, review.`;

// ---------- Sửa sách đã có (trang add.html?sua=ten-thu-muc) ----------
// Tên thư mục sách cần sửa, lấy từ địa chỉ trang. Không có hoặc sai luật -> "".
export function editSlugFromSearch(search) {
  const slug = new URLSearchParams(search).get("sua") ?? "";
  return isValidSlug(slug) ? slug : "";
}

// review.md đã đọc (js/review.js) -> giá trị cho các ô nhập, đã dọn như cleanReview.
// Gồm cả loại, trạng thái, ngày, chỗ dừng, thông tin phim (khóa nào thiếu thì để trống / mặc định).
export function reviewToForm(review) {
  const meta = review?.meta ?? {};
  const keys = ["type", "status", "from", "to", "stopped_at", "drop_date", "title", "author", "director", "year", "episodes", "minutes", "genre"];
  const extra = Object.fromEntries(keys.filter((k) => meta[k] != null).map((k) => [k, meta[k]]));
  return cleanReview({
    links: meta.links ?? [],
    rating: meta.rating ?? "",
    note_text: meta.note_text ?? "",
    text: review?.text ?? "",
    ...extra,
  });
}

// Hai bản review (đã dọn) có giống hệt nhau không
export const sameReview = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// File Kindle mới có đúng là của cuốn đang sửa không (so tên sách, không phân biệt hoa thường)
export const sameTitle = (a, b) => String(a ?? "").trim().toLowerCase() === String(b ?? "").trim().toLowerCase();

// ---------- Khung căn ảnh bìa (chỉ tính toán; phần kéo/chạm nằm ở js/cover-crop.js) ----------
// Khung tính theo cỡ ảnh lưu ra: 600 x 900 (tỉ lệ 2:3 như bìa ở trang sách).
// view = { scale, x, y }: ảnh gốc phóng "scale" lần, góc trên trái của ảnh nằm ở (x, y) trong khung.
export const CROP_W = 600;
export const CROP_H = 900;
export const MAX_ZOOM = 4; // phóng to tối đa 4 lần so với lúc vừa khung

// Cỡ nhỏ nhất mà ảnh vẫn phủ kín khung
export const minScale = (img) => Math.max(CROP_W / img.w, CROP_H / img.h);

// Giữ ảnh luôn phủ kín khung (không lộ chỗ trống) và không phóng quá tay.
export function clampView(img, view) {
  const min = minScale(img);
  const scale = Math.min(Math.max(view.scale, min), min * MAX_ZOOM);
  const x = Math.min(0, Math.max(CROP_W - img.w * scale, view.x));
  const y = Math.min(0, Math.max(CROP_H - img.h * scale, view.y));
  return { scale, x, y };
}

// Lúc mới chọn ảnh: vừa khung, nằm giữa
export function startView(img) {
  const scale = minScale(img);
  return clampView(img, { scale, x: (CROP_W - img.w * scale) / 2, y: (CROP_H - img.h * scale) / 2 });
}

// Phóng to/nhỏ mà điểm (cx, cy) trong khung đứng yên (mặc định: giữa khung)
export function zoomView(img, view, scale, cx = CROP_W / 2, cy = CROP_H / 2) {
  const px = (cx - view.x) / view.scale; // điểm đó nằm ở đâu trên ảnh gốc
  const py = (cy - view.y) / view.scale;
  const next = clampView(img, { ...view, scale });
  return clampView(img, { scale: next.scale, x: cx - px * next.scale, y: cy - py * next.scale });
}

// Kéo ảnh đi (dx, dy) đơn vị khung
export const moveView = (img, view, dx, dy) => clampView(img, { ...view, x: view.x + dx, y: view.y + dy });

// Phần ảnh gốc nằm trong khung (để vẽ ra ảnh 600 x 900)
export const cropRect = (view) => ({ sx: -view.x / view.scale, sy: -view.y / view.scale, sw: CROP_W / view.scale, sh: CROP_H / view.scale });

// Số byte thật của một chuỗi base64 (để so với giới hạn 300 KB của ảnh bìa).
export function base64Bytes(b64) {
  const pad = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  return (b64.length * 3) / 4 - pad;
}
