// Phần tính toán của trang "Đang đọc" (kệ + trang đọc), không đụng tới trang web (DOM),
// nên tools/check_dang_doc.js thử được trong Node. Dùng ở js/dang-doc-upload.js và js/dang-doc-reader.js.

export const MAX_EPUB_BYTES = 25_000_000; // giống functions/api/upload-epub.js
export const LANG_LABELS = { vi: "Tiếng Việt", en: "Tiếng Anh", zh: "Tiếng Trung" };

// Tên thư mục chưa trùng: "ten-sach", nếu đã có thì "ten-sach-2", "ten-sach-3"...
export function uniqueSlug(base, existing) {
  const taken = new Set(existing);
  const root = base || "sach";
  if (!taken.has(root)) return root;
  for (let n = 2; ; n++) {
    const slug = `${root.slice(0, 56)}-${n}`;
    if (!taken.has(slug)) return slug;
  }
}

// Địa chỉ file EPUB của một cuốn (tính từ trang dang-doc/doc.html): kho R2 qua /api/epub,
// hoặc book.epub ngay trong thư mục sách (sách tải lên trước khi có R2, DECISIONS 28).
export const epubUrl = (book) => (book.storage === "r2" ? `../api/epub?sach=${book.slug}` : `${book.slug}/book.epub`);

// "data:image/jpeg;base64,/9j/..." -> "/9j/..." (ảnh bìa gửi lên dạng base64)
export const base64FromDataUrl = (dataUrl) => String(dataUrl).slice(String(dataUrl).indexOf(",") + 1);

// Địa chỉ gửi file EPUB lên kho R2 (bước 1 của "Tải EPUB", tính từ trang dang-doc/index.html).
export const uploadUrl = (slug) => `../api/upload-epub?sach=${encodeURIComponent(slug)}`;

// Địa chỉ trang đọc: "?sach=ten-sach&chuong=3" -> { slug: "ten-sach", chapter: 2 } (chương đếm từ 0; không ghi -> null)
export function readerParams(search) {
  const params = new URLSearchParams(search);
  const slug = params.get("sach") ?? "";
  const n = Number(params.get("chuong"));
  return {
    slug: /^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) ? slug : "",
    chapter: Number.isInteger(n) && n >= 1 ? n - 1 : null,
  };
}

// Giữ số chương trong khoảng có thật.
export const clampChapter = (i, count) => Math.min(Math.max(Number.isInteger(i) ? i : 0, 0), Math.max(count - 1, 0));

// Đoạn đầu chương thường lặp lại tên chương (dòng tiêu đề): bỏ đi để tên không hiện hai lần.
export function chapterView(title, paragraphs) {
  const same = (a, b) => a.replace(/\s+/g, " ").trim().toLowerCase() === b.replace(/\s+/g, " ").trim().toLowerCase();
  const first = paragraphs[0];
  if (first?.heading && same(first.text, title)) return paragraphs.slice(1);
  return paragraphs;
}
