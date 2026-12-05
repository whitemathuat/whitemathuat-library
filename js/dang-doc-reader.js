// Trang đọc (dang-doc/doc.html?sach=<slug>&chuong=<n>): tải book.epub của cuốn đó, mở ngay trong
// trình duyệt (js/epub-book.js), hiện mục lục và chữ của một chương.
// Mỗi đoạn là một <p class="para" data-i="số thứ tự"> (dòng tiêu đề thêm class "heading"):
// bước B (trình phát) sẽ bấm vào đoạn để nghe từ đó và tô sáng đoạn đang đọc.
// Chương đang xem được nhớ trong máy này (localStorage) và trên địa chỉ trang (?chuong=).
// Trình phát giọng đọc (bước B): js/voice-ui.js; trang này là "host" của nó (xem js/voice-player.js).
import { openEpub } from "./epub-book.js";
import { setupVoice } from "./voice-ui.js";
import { LANG_LABELS, readerParams, clampChapter, chapterView } from "./dang-doc-helpers.js";

const $ = (id) => document.getElementById(id);
const books = JSON.parse($("shelf-books").textContent);
const params = readerParams(location.search);
const info = books.find((b) => b.slug === params.slug);
const reader = { epub: null, chapter: 0, voice: null };
const paraCache = new Map(); // số chương -> Promise<các đoạn> (giữ vài chương gần nhất)
const memoryKey = `dang-doc:${params.slug}`;

$("offline").hidden = true;

function showMessage(text, kind = "") {
  $("message").textContent = text;
  $("message").className = `message ${kind}`;
}

// Đầu trang: bìa, tên, tác giả · ngôn ngữ
function renderHead() {
  document.title = `${info.title} - white đọc gây`;
  $("book-title").textContent = info.title;
  $("book-meta").textContent = [info.author, LANG_LABELS[info.lang]].filter(Boolean).join(" · ");
  const box = $("book-cover");
  if (info.cover) {
    const img = document.createElement("img");
    img.src = `${info.slug}/${info.cover}`;
    img.alt = "";
    box.append(img);
  } else {
    box.textContent = info.title;
  }
}

// Mục lục: mỗi chương một nút
function renderToc() {
  const list = $("chapter-list");
  list.replaceChildren();
  reader.epub.chapters.forEach((c, i) => {
    const li = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.i = i;
    button.innerHTML = `<span class="toc-n"></span><span class="toc-name"></span>`;
    button.firstChild.textContent = String(i + 1).padStart(2, "0");
    button.lastChild.textContent = c.title;
    button.addEventListener("click", () => {
      if (matchMedia("(max-width: 760px)").matches) $("toc").open = false; // điện thoại: gập lại cho thấy chữ
      showChapter(i, true);
    });
    li.append(button);
    list.append(li);
  });
  $("chapter-count").textContent = reader.epub.chapters.length;
}

// Các đoạn của chương i, đúng như hiện trên trang (bỏ dòng tên chương lặp lại).
function paragraphs(i) {
  if (!paraCache.has(i)) {
    const p = reader.epub.readChapter(i).then((list) => chapterView(reader.epub.chapters[i].title, list));
    paraCache.set(i, p);
    p.catch(() => paraCache.delete(i));
    if (paraCache.size > 4) paraCache.delete(paraCache.keys().next().value);
  }
  return paraCache.get(i);
}

// Hiện chữ của chương i (đếm từ 0)
async function showChapter(i, scroll) {
  const { chapters } = reader.epub;
  i = clampChapter(i, chapters.length);
  reader.chapter = i;
  const title = chapters[i].title;
  $("chapter-num").textContent = `Chương ${i + 1} / ${chapters.length}`;
  $("chapter-title").textContent = title;
  for (const b of $("chapter-list").querySelectorAll("button")) {
    if (Number(b.dataset.i) === i) b.setAttribute("aria-current", "true");
    else b.removeAttribute("aria-current");
  }
  $("prev").disabled = i === 0;
  $("next").disabled = i === chapters.length - 1;

  const text = $("chapter-text");
  text.replaceChildren();
  try {
    const list = await paragraphs(i);
    if (reader.chapter !== i) return; // người dùng đã bấm chương khác trong lúc chờ
    list.forEach((p, n) => {
      const el = document.createElement("p");
      el.className = p.heading ? "para heading" : "para";
      el.dataset.i = n;
      el.textContent = p.text;
      text.append(el);
    });
    reader.voice.chapterShown(i, list);
    if (!list.length) text.innerHTML = `<p class="para-empty">Chương này không có chữ (có thể chỉ có hình).</p>`;
  } catch (err) {
    showMessage(`Không đọc được chương này: ${err.message}`, "error");
  }

  // Nhớ chỗ đang đọc
  localStorage.setItem(memoryKey, String(i));
  history.replaceState(null, "", `?sach=${info.slug}&chuong=${i + 1}`);
  if (scroll) $("chapter").scrollIntoView({ behavior: "smooth", block: "start" });
}

$("prev").addEventListener("click", () => showChapter(reader.chapter - 1, true));
$("next").addEventListener("click", () => showChapter(reader.chapter + 1, true));

// ---------- Xóa khỏi kệ (hỏi lại trước) ----------
$("remove").addEventListener("click", () => {
  $("confirm-text").textContent = `Xóa hẳn “${info.title}” khỏi kệ? Mất cả file EPUB.`;
  $("confirm").hidden = false;
  $("remove").hidden = true;
});
$("confirm-no").addEventListener("click", () => {
  $("confirm").hidden = true;
  $("remove").hidden = false;
});
$("confirm-yes").addEventListener("click", async () => {
  $("confirm-yes").disabled = true;
  $("confirm-no").disabled = true;
  showMessage("Đang xóa trên GitHub, chờ chút…");
  try {
    const res = await fetch("../api/save-reading", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slug: info.slug, delete: true }),
    });
    const reply = await res.json().catch(() => ({}));
    if (!res.ok || !reply.ok) throw new Error(reply.message || `Máy chủ trả lỗi ${res.status}`);
    localStorage.removeItem(memoryKey);
    $("confirm").hidden = true;
    showMessage(reply.message, "ok");
  } catch (err) {
    showMessage(`Chưa xóa được: ${err.message}`, "error");
    $("confirm-yes").disabled = false;
    $("confirm-no").disabled = false;
  }
});

// ---------- Mở sách ----------
async function start() {
  if (!info) {
    showMessage("Không thấy cuốn sách này trên kệ (có thể vừa bị xóa).", "error");
    return;
  }
  renderHead();
  $("reader").hidden = false;
  $("remove").hidden = false;
  $("toc").open = !matchMedia("(max-width: 760px)").matches; // máy tính: mở sẵn mục lục
  $("chapter-num").textContent = "Đang tải sách…";
  try {
    const res = await fetch(`${info.slug}/book.epub`);
    if (!res.ok) throw new Error(`máy chủ trả lỗi ${res.status}`);
    reader.epub = await openEpub(new Uint8Array(await res.arrayBuffer()));
  } catch (err) {
    $("chapter-num").textContent = "";
    showMessage(`Không mở được sách: ${err.message}`, "error");
    return;
  }
  const lang = { vi: "vi", en: "en", zh: "zh" }[info.lang];
  if (lang) $("chapter-text").lang = lang; // để trình duyệt chọn đúng kiểu chữ (nhất là tiếng Trung)
  renderToc();
  reader.voice = setupVoice(info, {
    chapterCount: () => reader.epub.chapters.length,
    chapterTitle: (i) => reader.epub.chapters[i].title,
    paragraphs,
    showChapter,
  });
  const remembered = Number(localStorage.getItem(memoryKey));
  await showChapter(params.chapter ?? (Number.isInteger(remembered) ? remembered : 0), false);
}

start();
