// Kệ "Đang đọc" (dang-doc/index.html): nút "Tải EPUB" mở khung chọn file + ngôn ngữ.
// Chọn file -> mở EPUB ngay trong trình duyệt để xem trước tên, tác giả, số chương, bìa.
// Lưu = 2 bước: gửi file lên /api/upload-epub (chảy thẳng sang GitHub) rồi /api/save-reading
// (lưu book.epub + info.json + cover.jpg thành một lần lưu). GitHub Action dựng lại kệ sau 1–2 phút.
import { openEpub, guessLang } from "./epub-book.js";
import { slugify } from "./add-book-helpers.js";
import { MAX_EPUB_BYTES, uniqueSlug, UPLOAD_HEAD, UPLOAD_TAIL, base64FromDataUrl } from "./dang-doc-helpers.js";

const MAX_COVER_BYTES = 300 * 1024;
const COVER_WIDTH = 400; // bìa trên kệ nhỏ, 400 px là đủ nét

const $ = (id) => document.getElementById(id);
const existing = JSON.parse($("shelf-books").textContent).map((b) => b.slug);
const state = { file: null, book: null, cover: null, saving: false };

// Trang chạy được (online): hiện nút "Tải EPUB"
$("upload-toggle").hidden = false;
$("upload-toggle").addEventListener("click", () => {
  const open = $("upload").hidden;
  $("upload").hidden = !open;
  $("upload-toggle").setAttribute("aria-expanded", String(open));
});

function showMessage(text, kind = "") {
  $("message").textContent = text;
  $("message").className = `message ${kind}`;
}

// File đọc thành chuỗi base64 (dùng FileReader: nhanh và nhẹ với file lớn)
function readBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(base64FromDataUrl(reader.result));
    reader.onerror = () => reject(new Error("Không đọc được file"));
    reader.readAsDataURL(blob);
  });
}

// Mở một ảnh (Blob) thành thẻ <img> đã tải xong
function loadImage(blob) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Ảnh bìa hỏng"));
    img.src = URL.createObjectURL(blob);
  });
}

// Ảnh bìa trong EPUB -> JPEG rộng 400 px, base64. Không có bìa / ảnh hỏng -> null.
async function makeCover(book) {
  if (!book.coverPath) return null;
  try {
    const bytes = await book.readFile(book.coverPath);
    const image = await loadImage(new Blob([bytes], { type: book.coverType || "image/jpeg" }));
    const scale = Math.min(1, COVER_WIDTH / image.naturalWidth);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(image.naturalWidth * scale);
    canvas.height = Math.round(image.naturalHeight * scale);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff"; // ảnh PNG trong suốt -> nền trắng
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.85, 0.7, 0.5]) {
      const jpeg = await new Promise((r) => canvas.toBlob(r, "image/jpeg", quality));
      if (jpeg && jpeg.size <= MAX_COVER_BYTES) return { blob: jpeg, base64: await readBase64(jpeg) };
    }
  } catch {
    // bìa hỏng: bỏ qua, kệ sẽ hiện bìa màu có tên sách
  }
  return null;
}

function renderPreview() {
  const { book, cover } = state;
  $("upload-preview").hidden = !book;
  if (!book) return;
  $("preview-title").textContent = book.title;
  $("preview-author").textContent = book.author || "Không rõ tác giả";
  $("preview-chapters").textContent = `${book.chapters.length} chương`;
  const box = $("preview-cover");
  box.replaceChildren();
  if (cover) {
    const img = document.createElement("img");
    img.src = URL.createObjectURL(cover.blob);
    img.alt = "";
    box.append(img);
  } else {
    box.textContent = book.title;
  }
}

$("epub-file").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  state.file = null;
  state.book = null;
  state.cover = null;
  $("epub-save").disabled = true;
  renderPreview();
  if (!file) return;
  $("epub-name").textContent = file.name;
  try {
    if (file.size > MAX_EPUB_BYTES) throw new Error("File quá lớn (tối đa 25 MB).");
    showMessage("Đang mở sách…");
    const epub = await openEpub(new Uint8Array(await file.arrayBuffer()));
    const title = epub.title || file.name.replace(/\.epub$/i, "");
    state.book = { ...epub, title };
    state.cover = await makeCover(epub);
    state.file = file;
    const lang = guessLang(epub.language);
    if (lang) $("epub-lang").value = lang;
    renderPreview();
    $("epub-save").disabled = false;
    showMessage("Sẵn sàng. Kiểm tra ngôn ngữ rồi bấm “Lưu lên kệ”.", "ready");
  } catch (err) {
    showMessage(`Không mở được file: ${err.message}`, "error");
  }
});

// Gửi một yêu cầu tới máy chủ, trả về câu trả lời JSON (lỗi -> báo lỗi dễ hiểu).
async function post(url, body) {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body });
  let reply = {};
  try {
    reply = await res.json();
  } catch {
    // máy chủ không trả JSON (ví dụ chưa đăng nhập)
  }
  if (!res.ok || !reply.ok) throw new Error(reply.message || `Máy chủ trả lỗi ${res.status}`);
  return reply;
}

$("upload").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!state.file || state.saving) return;
  state.saving = true;
  $("epub-save").disabled = true;
  $("epub-file").disabled = true;
  try {
    const mb = (state.file.size / 1e6).toFixed(1).replace(".", ",");
    showMessage(`Đang gửi file lên GitHub (${mb} MB), chờ chút…`);
    const base64 = await readBase64(state.file);
    const upload = await post("../api/upload-epub", new Blob([UPLOAD_HEAD, base64, UPLOAD_TAIL], { type: "application/json" }));

    showMessage("Đang lưu lên kệ…");
    const book = state.book;
    const payload = {
      slug: uniqueSlug(slugify(book.title), existing),
      title: book.title,
      author: book.author,
      lang: $("epub-lang").value,
      blob: upload.blob,
      ...(state.cover ? { cover: state.cover.base64 } : {}),
    };
    const reply = await post("../api/save-reading", JSON.stringify(payload));
    existing.push(payload.slug);
    showMessage(reply.message, "ok");
  } catch (err) {
    showMessage(`Chưa lưu được: ${err.message}`, "error");
    $("epub-save").disabled = false;
  } finally {
    state.saving = false;
    $("epub-file").disabled = false;
  }
});
