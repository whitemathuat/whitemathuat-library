// Trang "Thêm sách" (books/add.html): thêm một truyện (file Kindle + ảnh bìa) hoặc một phim
// (thông tin phim + poster), xem trước, rồi lưu. Chọn "Truyện / Phim" ở đầu trang.
// Lưu = gửi lên /api/save-book (functions/api/save-book.js) -> GitHub -> trang tự dựng lại.
// Cả hai loại có: trạng thái (Đang đọc/xem, Đã xong, Drop), ngày bắt đầu – kết thúc,
// khi drop thêm chỗ dừng, ngày drop, lý do (file drop.md) (DECISIONS 24, 26).
// Truyện không có file Kindle (DECISIONS 30): gõ tay tên + tác giả (lưu trong review.md), "chưa có highlight".
// Chế độ "Sửa" (books/add.html?sua=ten-thu-muc, mở từ nút "Sửa" ở trang truyện/phim):
// điền sẵn mọi ô từ review.md + drop.md; loại bị khóa; file Kindle không bắt buộc; chỉ gửi những phần đã đổi.
// Cũng ở chế độ sửa: nút "Xóa sách" (hỏi lại trước, rồi xóa hẳn cả thư mục).
// Mở từ trang đọc EPUB (DECISIONS 29 bước 3): books/add.html?tu-ke=<slug> (thêm mới) hoặc ?sua=<slug>&tu-ke=<slug>
// (đã có trong thư viện, bấm "Drop"): điền sẵn từ gói trang đọc cất tạm (js/shelf-library.js), bước "Từ kệ Đang đọc"
// thay cho file Kindle, lưu thì chép highlight thành notes.json. Mỗi truyện một nguồn ghi chú: Kindle HOẶC EPUB.
import { parseNotebook } from "./notebook.js";
import { parseReviewText } from "./review.js";
import {
  slugify, isValidSlug, bookStats, findExisting, buildPayload, cleanReview, reviewProblem, isValidRating,
  editSlugFromSearch, reviewToForm, sameReview, sameTitle, deletePayload, deleteQuestion,
  cleanDate, isValidDate, dropToSend, phimStats,
} from "./add-book-helpers.js";
import { createCropper } from "./cover-crop.js";
import { readStash, stashKey, stashForm, notesSummary, todayText, syncedKey } from "./shelf-library.js";
import { libraryHighlights } from "./epub-notes.js";

const MAX_NOTEBOOK_BYTES = 5 * 1024 * 1024;

const $ = (id) => document.getElementById(id);
const existing = JSON.parse($("existing-books").textContent);

// Những gì người dùng đã chọn.
// type: "truyen" hoặc "phim".
// coverChanged: bìa đã được chọn mới hoặc căn lại (khi sửa: chưa đổi thì giữ bìa cũ, không gửi).
// epubNotes: highlight từ trang đọc EPUB sẽ chép vào thư viện (notes.json), null = không chép.
const state = { type: "truyen", notebook: null, data: null, epubNotes: null, cover: null, coverPicked: false, coverChanged: false, slugEdited: false, saving: false, saved: false, deleting: false };

// Mở từ trang đọc EPUB: gói dữ liệu trang đọc cất tạm (null nếu không có / đã quá cũ)
const shelfSlug = new URLSearchParams(location.search).get("tu-ke") ?? "";
const shelf = isValidSlug(shelfSlug) ? readStash(localStorage.getItem(stashKey(shelfSlug)), shelfSlug) : null;

// Tên + tác giả gõ tay (không lấy từ file Kindle): truyện chưa có Kindle, hoặc truyện có ghi chú từ EPUB.
const usesTyped = () => !state.data || state.data.source === "epub";

// Khi sửa: { slug, ready, oldData (notes.json, chỉ truyện), original (review cũ đã dọn), originalDrop }. Thêm mới: null.
const editSlug = editSlugFromSearch(location.search);
const edit = editSlug ? { slug: editSlug, ready: false, oldData: null, original: null, originalDrop: "" } : null;
const saveLabel = () => (edit ? "Lưu thay đổi" : state.type === "phim" ? "Lưu phim" : "Lưu sách");

// Trang đã chạy được: ẩn dòng "chỉ dùng online", hiện khung nhập
$("offline").hidden = true;
$("add-form").hidden = false;

function showMessage(text, kind = "") {
  $("message").textContent = text;
  $("message").className = `message ${kind}`;
}

// ---------- Truyện / Phim ----------
// Hiện các bước, chữ của loại đang chọn; ẩn phần của loại kia (các phần có data-for="truyen|phim").
function applyType() {
  const phim = state.type === "phim";
  for (const el of document.querySelectorAll("[data-for]")) el.hidden = el.dataset.for !== state.type;
  const what = phim ? "phim" : "sách";
  $("page-title").textContent = `${edit ? "sửa" : "thêm"} ${what}.`;
  $("page-sub").textContent = edit
    ? phim ? "sửa lại poster, ngày xem, điểm hay đôi lời muốn lói." : "sửa lại bìa, ngày đọc, link, điểm hay đôi lời muốn lói."
    : phim ? "thêm một tấm vé phim mới lên kệ." : "thêm một xấp ghi chú mới lên kệ.";
  document.title = `${edit ? "Sửa" : "Thêm"} ${what} - white đọc gây`;
  $("pv-card").classList.toggle("film", phim);
  if (!state.saving && !state.saved) $("save").textContent = saveLabel();
}

for (const radio of document.querySelectorAll('input[name="type"]')) {
  radio.addEventListener("change", () => {
    state.type = radio.value;
    applyType();
    autoSlug();
    renderPreview();
    update(true);
  });
}

// Thêm mới: tên thư mục tự đặt theo tên truyện (từ file Kindle hoặc gõ tay) hoặc tên phim, nếu chưa tự sửa.
function autoSlug() {
  if (edit || state.slugEdited) return;
  const title = state.type === "phim" ? $("film-title").value : state.data?.title ?? $("book-title").value;
  $("slug").value = slugify(title ?? "");
}

// ---------- 1. File Kindle (truyện) ----------
$("notebook-file").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  state.notebook = null;
  state.data = edit?.oldData ?? null; // sửa sách: không chọn được file mới thì giữ ghi chú cũ
  if (file) {
    $("notebook-name").textContent = file.name;
    try {
      if (file.size > MAX_NOTEBOOK_BYTES) throw new Error("File quá lớn (tối đa 5 MB).");
      const html = await file.text();
      if (!html.includes("bookTitle")) throw new Error("File này không giống file notebook xuất từ Kindle.");
      const data = parseNotebook(html);
      state.data = data;
      state.notebook = html;
      autoSlug();
    } catch (err) {
      showMessage(`Không đọc được file: ${err.message}`, "error");
    }
  }
  renderPreview();
  update(Boolean(state.data));
});

// ---------- 2. Ảnh bìa / poster: căn trong khung 2:3, lưu ra JPEG 600 x 900 ----------
const cropper = createCropper({
  frame: $("crop-frame"),
  img: $("crop-img"),
  zoom: $("crop-zoom"),
  onChange: refreshCover,
});

// Vẽ lại ảnh bìa (sau mỗi lần căn) cho phần xem trước
function refreshCover() {
  if (!state.coverPicked) return;
  state.coverChanged = true;
  try {
    state.cover = cropper.toJpeg();
  } catch (err) {
    state.cover = null;
    showMessage(`Ảnh bìa: ${err.message}`, "error");
  }
  renderPreview();
  update(Boolean(state.cover));
}

$("cover-file").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file && edit) return; // sửa sách: bấm chọn rồi bỏ ngang thì giữ bìa đang có
  state.cover = null;
  state.coverPicked = false;
  $("crop").hidden = !file;
  if (file) {
    $("cover-name").textContent = file.name;
    try {
      await cropper.load(file);
      state.coverPicked = true;
    } catch (err) {
      $("crop").hidden = true;
      showMessage(`Ảnh bìa: ${err.message}`, "error");
    }
  }
  if (state.coverPicked) refreshCover();
  else {
    renderPreview();
    update(false);
  }
});

// ---------- Trạng thái + ngày; nguồn đọc, điểm, ghi chú ngắn; review ----------
function addLinkRow() {
  const row = $("link-row").content.firstElementChild.cloneNode(true);
  row.querySelector(".remove").addEventListener("click", () => {
    row.remove();
    if (!$("link-rows").children.length) addLinkRow(); // luôn còn ít nhất một dòng trống
    update(true);
  });
  $("link-rows").append(row);
  return row;
}
addLinkRow();
$("add-link").addEventListener("click", () => addLinkRow().querySelector(".url").focus());

const statusNow = () => document.querySelector('input[name="status"]:checked')?.value ?? "xong";
const setRadio = (name, value) => {
  for (const r of document.querySelectorAll(`input[name="${name}"]`)) r.checked = r.value === value;
};

// Những gì đang gõ (đã dọn khoảng trắng, ngày viết lại dạng dd/mm/yyyy)
function readReview() {
  return cleanReview({
    links: [...$("link-rows").children].map((row) => ({
      url: row.querySelector(".url").value,
      text: row.querySelector(".name").value,
    })),
    rating: $("rating").value,
    note_text: $("note-text").value,
    text: $("review-text").value,
    type: state.type,
    status: statusNow(),
    from: $("from").value,
    to: $("to").value,
    stopped_at: $("stopped-at").value,
    drop_date: $("drop-date").value,
    // Tên: phim = ô tên phim; truyện có file Kindle = "" (tên lấy từ file); truyện không Kindle / ghi chú EPUB = ô gõ tay
    title: state.type === "phim" ? $("film-title").value : usesTyped() ? $("book-title").value : "",
    author: usesTyped() ? $("book-author").value : "",
    director: $("film-director").value,
    year: $("film-year").value,
    episodes: $("film-episodes").value,
    minutes: $("film-minutes").value,
    genre: $("film-genre").value,
  });
}

// Lý do drop đang gõ (không drop thì coi như trống)
const readDrop = () => (statusNow() === "drop" ? $("drop-text").value.trim() : "");

const typingIds = ["link-rows", "rating", "note-text", "review-text", "from", "to", "stopped-at", "drop-date", "drop-text",
  "film-title", "film-director", "film-year", "film-episodes", "film-minutes", "film-genre", "book-title", "book-author"];
for (const id of typingIds) {
  $(id).addEventListener("input", () => {
    if (id === "film-title" || id === "book-title") autoSlug();
    renderPreview();
    update(true);
  });
}
for (const radio of document.querySelectorAll('input[name="status"]')) {
  radio.addEventListener("change", () => {
    $("drop-fields").hidden = statusNow() !== "drop";
    update(true);
  });
}
// Gõ xong một ô ngày: "1/2/2026" -> "01/02/2026" (ngày sai thì để nguyên cho người dùng sửa)
for (const id of ["from", "to", "drop-date"]) {
  $(id).addEventListener("blur", () => {
    const clean = cleanDate($(id).value);
    if (isValidDate(clean)) $(id).value = clean;
  });
}

// ---------- Tên thư mục ----------
$("slug").addEventListener("input", () => {
  state.slugEdited = true;
  update(true);
});

// ---------- Xem trước ----------
function renderPreview() {
  const phim = state.type === "phim";
  const box = $("cover-box");
  box.replaceChildren();
  if (state.cover) {
    const img = document.createElement("img");
    img.src = state.cover.dataUrl;
    img.alt = phim ? "Poster phim" : "Bìa sách";
    box.append(img);
  } else {
    box.append(Object.assign(document.createElement("span"), { textContent: phim ? "Poster" : "Bìa" }));
  }

  // Điểm, giống thẻ ở Thư viện
  const review = readReview();
  const hasRating = review.rating !== "" && isValidRating(review.rating);
  $("pv-rating").textContent = hasRating ? `★ ${review.rating} / 10` : "chưa chấm";
  $("pv-rating").className = hasRating ? "rating" : "rating none";

  // Tên, tác giả/đạo diễn, 3 số (truyện: highlight · ghi chú · chương; phim: năm · tập/phút · thể loại)
  // Truyện chưa có file Kindle: tên + tác giả gõ tay, dòng "chưa có highlight" thay cho 3 số.
  // Ghi chú từ trang đọc EPUB (sắp chép) cũng hiện số và danh sách chương như file Kindle
  const data = phim ? null : state.data ?? state.epubNotes;
  const typed = usesTyped();
  $("manual-fields").hidden = !typed; // có file Kindle thì không cần gõ tay
  const stats = data ? bookStats(data) : { chapters: [], highlights: 0, notes: 0 };
  $("pv-title").textContent = phim ? review.title || "Tên phim" : (typed ? review.title : data?.title) || "Tên sách";
  $("pv-author").textContent = phim ? review.director || "Đạo diễn" : (typed ? review.author : data?.author) || "Tác giả";
  const numbers = phim ? phimStats(review) : data ? [[stats.highlights, "highlight"], [stats.notes, "ghi chú"], [stats.chapters.length, "chương"]] : [];
  const statsBox = $("pv-stats");
  statsBox.replaceChildren();
  if (!numbers.length) statsBox.append(Object.assign(document.createElement("span"), { className: "none-hl", textContent: "chưa có highlight" }));
  for (const [count, label] of numbers) {
    const span = document.createElement("span");
    span.append(Object.assign(document.createElement("b"), { textContent: count }), ` ${label}`);
    statsBox.append(span);
  }

  const list = $("pv-chapter-list");
  list.replaceChildren();
  for (const ch of stats.chapters) {
    const li = document.createElement("li");
    li.append(
      Object.assign(document.createElement("span"), { textContent: ch.title }),
      Object.assign(document.createElement("small"), { textContent: `${ch.highlights} hl · ${ch.notes} gc` })
    );
    list.append(li);
  }
  $("pv-chapters").hidden = stats.chapters.length === 0;
}

// Còn thiếu gì để lưu? Trả về lời nhắc, hoặc "" nếu đã đủ.
function problem() {
  if (edit) return editProblem();
  const phim = state.type === "phim";
  const review = readReview();
  if (phim && !review.title) return "Chưa nhập tên phim.";
  if (!phim && !state.data && !review.title) return "Chọn file Kindle, hoặc gõ tên truyện.";
  if (!state.cover) return phim ? "Chưa chọn poster." : "Chưa chọn ảnh bìa.";
  const slug = $("slug").value.trim();
  if (!isValidSlug(slug)) return "Tên thư mục chỉ gồm chữ thường không dấu, số và dấu gạch ngang (ví dụ: even-better).";
  const same = findExisting(existing, slug, phim ? review.title : state.data?.title ?? review.title, state.type);
  if (same) return `Thư viện đã có “${same.title}” (thư mục ${same.slug}). Muốn sửa thì mở trang đó rồi bấm “Sửa”; muốn thêm bản mới thì đổi tên thư mục.`;
  return reviewProblem(review);
}

// Như problem(), nhưng khi sửa cái đã có
function editProblem() {
  if (!edit.ready) return "Đang mở…";
  // Truyện Kindle: file mới phải đúng cuốn này. (Truyện chưa có Kindle thì file nào cũng được: tên lấy theo file.)
  if (state.notebook && edit.oldData && !sameTitle(state.data.title, edit.oldData.title)) {
    return `File Kindle này là của sách “${state.data.title}”, không phải “${edit.oldData.title}”.`;
  }
  if (!state.cover) return "Chưa chọn ảnh.";
  const r = readReview();
  if (state.type === "truyen" && usesTyped() && !r.title) return "Chưa nhập tên truyện.";
  const p = reviewProblem(r);
  if (p) return p;
  const dropSame = dropToSend(r.status, readDrop(), edit.originalDrop) === undefined;
  if (!state.notebook && !state.epubNotes && !state.coverChanged && sameReview(r, edit.original) && dropSame) return "Chưa sửa gì.";
  return "";
}

// Người dùng đã gõ gì chưa (chưa gõ gì thì chưa cần nhắc)
const hasTyped = () => !sameReview(readReview(), cleanReview({ type: state.type })) || Boolean(readDrop());

// Nút "Lưu" chỉ bấm được khi đủ. ok = false: thao tác vừa rồi bị lỗi, giữ lời báo lỗi đó.
function update(ok) {
  if (state.saved) return; // đã lưu xong: giữ nguyên lời báo
  const p = problem();
  $("save").disabled = Boolean(p) || state.saving || state.deleting;
  if (!ok && $("message").classList.contains("error")) return;
  if (p) showMessage(state.data || state.cover || hasTyped() ? p : "", "warn");
  else showMessage(`Sẵn sàng. Bấm “${saveLabel()}”.`, "ready");
}

// ---------- Gửi lên máy chủ (dùng cho cả Lưu và Xóa) ----------
// Trả về lời đáp của máy chủ, hoặc báo lỗi có lời giải thích.
async function postBook(payload) {
  const res = await fetch("../api/save-book", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  let reply = {};
  try {
    reply = await res.json();
  } catch {
    // máy chủ không trả JSON (ví dụ chưa đăng nhập)
  }
  if (!res.ok || !reply.ok) throw new Error(reply.message || `Máy chủ trả lỗi ${res.status}`);
  return reply;
}

// ---------- Lưu ----------
$("add-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (problem() || state.saving || state.deleting) return;
  state.saving = true;
  $("save").disabled = true;
  $("save").textContent = "Đang lưu…";
  $("delete").disabled = true;
  for (const r of document.querySelectorAll('input[name="type"]')) r.disabled = true;
  showMessage("Đang gửi lên GitHub, chờ chút…");
  const slug = $("slug").value.trim();
  try {
    // Bìa: lấy đúng chỗ đang căn lúc bấm lưu. Sửa mà chưa đổi bìa thì không gửi (giữ bìa cũ).
    const coverBase64 = !edit || state.coverChanged ? cropper.toJpeg().base64 : undefined;
    const review = readReview();
    const drop = dropToSend(review.status, readDrop(), edit?.originalDrop ?? "");
    const notebook = state.type === "truyen" ? state.notebook ?? undefined : undefined;
    const epubNotes = state.type === "truyen" ? state.epubNotes ?? undefined : undefined;
    const reply = await postBook(buildPayload({ slug, notebook, coverBase64, review, drop, epubNotes }));
    state.saved = true;
    if (epubNotes) rememberSynced(slug, epubNotes);
    $("save").textContent = "Đã lưu";
    showMessage("", "ok");
    const link = Object.assign(document.createElement("a"), {
      href: `../novels/${slug}/index.html`,
      textContent: state.type === "phim" ? "Mở trang phim" : "Mở trang sách",
    });
    $("message").replaceChildren(`${reply.message} `, link, " (bấm sau 1–2 phút).");
  } catch (err) {
    showMessage(`Chưa lưu được: ${err.message}`, "error");
    $("save").textContent = saveLabel();
    $("save").disabled = false;
    $("delete").disabled = false;
    if (!edit) for (const r of document.querySelectorAll('input[name="type"]')) r.disabled = false;
  } finally {
    state.saving = false;
  }
});

// ---------- Xóa (chỉ khi sửa) ----------
// Bấm "Xóa sách" chỉ mở hộp hỏi lại; phải bấm "Xóa hẳn" mới xóa.
function showConfirm(open) {
  $("delete-confirm").hidden = !open;
  $("delete").hidden = open;
  if (open) $("delete-no").focus();
  else $("delete").focus();
}
$("delete").addEventListener("click", () => {
  if (!state.saving) showConfirm(true);
});
$("delete-no").addEventListener("click", () => showConfirm(false));

$("delete-yes").addEventListener("click", async () => {
  if (!edit?.ready || state.saving || state.deleting) return;
  state.deleting = true;
  $("delete-yes").disabled = true;
  $("delete-no").disabled = true;
  $("delete-yes").textContent = "Đang xóa…";
  $("save").disabled = true;
  showMessage("Đang xóa trên GitHub, chờ chút…");
  try {
    const reply = await postBook(deletePayload(edit.slug));
    state.saved = true; // khóa trang: không còn gì để lưu nữa
    $("delete-zone").hidden = true;
    $("save").textContent = "Đã xóa";
    $("back").textContent = "← Thư viện";
    $("back").href = "index.html";
    showMessage("", "ok");
    const link = Object.assign(document.createElement("a"), { href: "index.html", textContent: "Về Thư viện" });
    $("message").replaceChildren(`${reply.message} `, link, " (biến mất khỏi thư viện sau 1–2 phút).");
  } catch (err) {
    showMessage(`Chưa xóa được: ${err.message}`, "error");
    $("delete-yes").textContent = "Xóa hẳn";
    $("delete-yes").disabled = false;
    $("delete-no").disabled = false;
    update(false);
  } finally {
    state.deleting = false;
  }
});

// ---------- Sửa: mở truyện/phim cũ và điền sẵn ----------
// Đọc một file trên trang web (không lấy bản cũ trong bộ nhớ trình duyệt). Không có -> null.
async function fetchBookFile(name) {
  const res = await fetch(`../novels/${edit.slug}/${name}`, { cache: "no-store" });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`không mở được ${name} (lỗi ${res.status})`);
  return res;
}

// Điền các ô từ review.md đã đọc (đã qua reviewToForm)
function fillForm(form) {
  $("link-rows").replaceChildren();
  for (const link of form.links) {
    const row = addLinkRow();
    row.querySelector(".url").value = link.url;
    row.querySelector(".name").value = link.text;
  }
  if (!form.links.length) addLinkRow();
  $("rating").value = form.rating;
  $("note-text").value = form.note_text;
  $("review-text").value = form.text;
  setRadio("status", form.status);
  $("drop-fields").hidden = form.status !== "drop";
  $("from").value = form.from;
  $("to").value = form.to;
  $("stopped-at").value = form.stopped_at;
  $("drop-date").value = form.drop_date;
  $("film-title").value = form.type === "phim" ? form.title : "";
  $("book-title").value = form.type === "phim" ? "" : form.title; // truyện không Kindle: tên gõ tay
  $("book-author").value = form.author;
  $("film-director").value = form.director;
  $("film-year").value = form.year;
  $("film-episodes").value = form.episodes;
  $("film-minutes").value = form.minutes;
  $("film-genre").value = form.genre;
}

async function openForEdit() {
  const entry = existing.find((b) => b.slug === edit.slug);
  state.type = entry?.type === "phim" ? "phim" : "truyen";
  setRadio("type", state.type);
  for (const r of document.querySelectorAll('input[name="type"]')) r.disabled = true; // không đổi loại khi sửa
  applyType();
  $("back").textContent = state.type === "phim" ? "← Trang phim" : "← Trang sách";
  $("back").href = `../novels/${edit.slug}/index.html`;
  $("notebook-hint").textContent = "Không bắt buộc. Chỉ chọn khi có file Kindle mới (ví dụ đọc thêm, có highlight mới): ghi chú cũ sẽ được thay bằng file mới.";
  $("notebook-name").textContent = "Giữ ghi chú cũ (bấm để chọn file mới)";
  $("cover-hint").textContent = "Ảnh hiện tại nằm sẵn trong khung. Kéo / phóng để căn lại, hoặc chọn ảnh khác. Không đụng vào thì giữ nguyên ảnh cũ.";
  $("cover-name").textContent = "Chọn ảnh khác";
  $("slug-hint").textContent = "Tên thư mục, không đổi được khi sửa.";
  $("slug").value = edit.slug;
  $("slug").readOnly = true;
  showMessage("Đang mở…");

  try {
    if (!entry) throw new Error(`thư viện không có “${edit.slug}”`);

    // Truyện: ghi chú cũ (cho phần xem trước). Không có notes.json = truyện không có file Kindle (gõ tay tên).
    if (state.type === "truyen") {
      const notes = await fetchBookFile("notes.json");
      edit.oldData = notes ? await notes.json() : null;
      if (!state.notebook) state.data = edit.oldData;
      if (!edit.oldData) {
        $("notebook-hint").textContent = "Truyện này chưa có file Kindle. Có thì chọn ở đây: tên, tác giả và highlight lấy theo file. Không thì sửa tên, tác giả ở dưới.";
        $("notebook-name").textContent = "Chọn file Kindle .html (không bắt buộc)";
      }
      // Mỗi truyện một nguồn ghi chú: truyện có ghi chú EPUB không chọn file Kindle.
      // Mở từ trang đọc (bấm "Drop"): truyện chưa có ghi chú / ghi chú EPUB thì chép luôn highlight mới.
      if (shelf?.notes && (!edit.oldData || edit.oldData.source === "epub")) state.epubNotes = shelf.notes;
      if (edit.oldData?.source === "epub" || state.epubNotes) showEpubStep(entry);
    }

    // Review cũ + lý do drop cũ -> điền vào các ô
    const reviewRes = await fetchBookFile("review.md");
    fillForm(reviewToForm(reviewRes ? parseReviewText(await reviewRes.text()) : null));
    const dropRes = await fetchBookFile("drop.md");
    edit.originalDrop = dropRes ? (await dropRes.text()).trim() : "";
    $("drop-text").value = edit.originalDrop;
    if (!$("book-title").value && edit.oldData?.source === "epub") $("book-title").value = edit.oldData.title;
    edit.original = readReview();
    if (shelf?.drop) fillFromShelf(); // bấm "Drop" trên trang đọc: điền sẵn phần drop (vẫn là một chỗ sửa)

    // Bìa / poster cũ -> vào khung căn (phần xem trước hiện ảnh gốc cho tới khi căn lại)
    const coverRes = await fetchBookFile("cover.jpg");
    if (coverRes) {
      const blob = await coverRes.blob();
      $("crop").hidden = false;
      await cropper.load(blob);
      state.coverPicked = true;
      state.cover = { dataUrl: URL.createObjectURL(blob) };
    }

    edit.ready = true;
    const title = state.type === "phim" || usesTyped() ? edit.original.title : edit.oldData?.title ?? edit.original.title;
    $("delete-question").textContent = deleteQuestion(title || edit.slug, state.type);
    $("delete").textContent = state.type === "phim" ? "Xóa phim" : "Xóa sách";
    $("delete-zone").hidden = false;
    renderPreview();
    update(true);
  } catch (err) {
    showMessage(`Không mở được để sửa: ${err.message}`, "error");
  }
}

// ---------- Từ kệ Đang đọc (DECISIONS 29 bước 3) ----------
// Lưu xong mà có chép highlight: nhớ trong máy để trang đọc báo "đã khớp" ngay, bỏ gói cất tạm.
function rememberSynced(slug, notes) {
  try {
    const items = libraryHighlights(notes).map(({ id, text, note }) => ({ id, text, note }));
    localStorage.setItem(syncedKey(slug), JSON.stringify({ at: Date.now(), items }));
    localStorage.removeItem(stashKey(slug));
  } catch {
    // bộ nhớ trình duyệt đầy: trang đọc tự biết sau khi thư viện dựng lại
  }
}

// Bước đầu của truyện đổi thành "Từ kệ Đang đọc" (thêm mới) hoặc "Ghi chú từ EPUB" (sửa): không chọn file Kindle.
// entry = truyện trong thư viện (khi sửa), null khi thêm mới.
function showEpubStep(entry) {
  const notes = state.epubNotes ?? edit?.oldData;
  const count = notesSummary(notes);
  $("notebook-pick").hidden = true;
  $("from-shelf").hidden = false;
  $("from-shelf-title").textContent = shelf?.title ?? entry?.title ?? "";
  $("from-shelf-author").textContent = shelf?.author ?? notes?.author ?? "";
  const numbers = `${count.highlights} highlight · ${count.notes} ghi chú · ${count.chapters} chương`;
  const onShelf = Boolean(shelf || entry?.onShelf);
  let line = "Chưa tô câu nào: truyện vào thư viện với dòng “chưa có highlight”.";
  if (state.epubNotes) line = `${numbers} sẽ được chép vào`;
  else if (count.highlights) line = `${count.highlights} highlight · ${count.notes} ghi chú đã chép`;
  $("from-shelf-count").textContent = line;
  if (onShelf) {
    $("from-shelf-link").hidden = false;
    $("from-shelf-link").href = `../dang-doc/doc.html?sach=${shelf?.slug ?? entry.slug}`;
  }
  if (shelf?.cover) {
    $("from-shelf-cover").hidden = false;
    $("from-shelf-cover").src = `../${shelf.cover}`;
  }
  if (!edit) {
    $("truyen-step-name").textContent = "Từ kệ Đang đọc";
    $("notebook-hint").textContent = "Highlight và ghi chú lấy từ trang đọc, không cần file Kindle.";
  } else {
    $("truyen-step-name").textContent = "Ghi chú từ EPUB";
    $("notebook-hint").textContent = onShelf
      ? "Tô thêm trên trang đọc rồi bấm “Cập nhật thư viện”. Không chọn file Kindle cho truyện này (mỗi truyện một nguồn ghi chú)."
      : `EPUB không còn trên kệ, nên không tô thêm được. ${count.highlights} highlight đã chép vẫn giữ nguyên. Muốn đọc lại: tải EPUB lên kệ lần nữa (cùng tên thư mục), highlight cũ sẽ tự hiện lại trên trang đọc.`;
  }
  $("manual-or").textContent = "Tên & tác giả (sửa nếu cần)";
}

// Điền sẵn từ gói trang đọc: thêm mới = tên, tác giả, ngày; bấm "Drop" = trạng thái drop, dừng ở chương đang đọc.
function fillFromShelf() {
  const form = stashForm(shelf, todayText());
  if (!edit) {
    $("book-title").value = form.title;
    $("book-author").value = form.author;
    $("from").value = form.from;
  }
  setRadio("status", form.status);
  $("drop-fields").hidden = form.status !== "drop";
  if (!edit) $("to").value = form.to;
  if (form.status === "drop") {
    $("stopped-at").value = form.stopped_at;
    $("drop-date").value = form.drop_date;
  }
}

// Thêm mới từ kệ: loại khóa ở Truyện, tên thư mục = tên trên kệ (để trang đọc và trang truyện nối với nhau), bìa của EPUB.
async function openFromShelf() {
  for (const r of document.querySelectorAll('input[name="type"]')) r.disabled = true;
  state.epubNotes = shelf.notes;
  $("back").textContent = "← Trang đọc";
  $("back").href = `../dang-doc/doc.html?sach=${shelf.slug}`;
  $("page-sub").textContent = `${shelf.drop ? "drop" : "đưa"} “${shelf.title}” từ kệ đang đọc ${shelf.drop ? "và ghi lại vì sao" : "lên thư viện"}.`;
  $("slug").value = shelf.slug;
  $("slug").readOnly = true;
  state.slugEdited = true;
  $("slug-hint").textContent = "Giống tên trên kệ Đang đọc, để trang đọc và trang truyện nối với nhau.";
  showEpubStep(null);
  fillFromShelf();
  renderPreview();
  update(true);
  if (!shelf.cover) return;
  // Bìa của EPUB vào khung căn (vẫn kéo / phóng lại hoặc chọn ảnh khác được)
  try {
    const res = await fetch(`../${shelf.cover}`);
    if (!res.ok) throw new Error(`lỗi ${res.status}`);
    $("crop").hidden = false;
    await cropper.load(await res.blob());
    state.coverPicked = true;
    $("cover-name").textContent = "Đang dùng bìa của EPUB (bấm để chọn ảnh khác)";
    refreshCover();
  } catch (err) {
    $("crop").hidden = true;
    showMessage(`Không lấy được bìa của EPUB (${err.message}), chọn ảnh khác nhé.`, "error");
  }
}

applyType();
renderPreview();
if (edit) openForEdit();
else if (shelf) openFromShelf();
else if (shelfSlug) showMessage("Không thấy dữ liệu từ trang đọc (có thể đã quá 1 ngày). Mở lại trang đọc rồi bấm “Thêm vào thư viện” lần nữa.", "error");
