// Trang đọc (dang-doc/doc.html?sach=<slug>&chuong=<n>): tải book.epub của cuốn đó, mở ngay trong
// trình duyệt (js/epub-book.js), hiện mục lục và chữ của một chương.
// Mỗi đoạn là một <p class="para" data-i="số thứ tự"> (dòng tiêu đề thêm class "heading"):
// bước B (trình phát) sẽ bấm vào đoạn để nghe từ đó và tô sáng đoạn đang đọc.
// Chương đang xem nằm trên địa chỉ trang (?chuong=). Chỗ đang nghe (chương + đoạn) được nhớ trong máy
// và trên máy chủ cho mọi máy (bước C, js/listen-position.js); mở sách thì hiện nút "Nghe tiếp từ ...".
// Trình phát giọng đọc (bước B): js/voice-ui.js; trang này là "host" của nó (xem js/voice-player.js).
// Highlight + ghi chú (DECISIONS 29 bước 2): js/highlight-ui.js.
// Đưa vào thư viện / cập nhật / drop + hộp hỏi "Xóa khỏi kệ" theo tình hình (bước 3): js/library-sync.js.
// Giọng VieNeu đọc sẵn (DECISIONS 41): js/vieneu-source.js, hỏi cùng lúc với tải sách.
// "Xóa giọng đọc" (giữ sách) + câu nhắc trong hộp "Xóa khỏi kệ" khi sách có giọng đọc sẵn (DECISIONS 42).
import { openEpub } from "./epub-book.js";
import { setupVoice } from "./voice-ui.js";
import { createPositionSync } from "./listen-position.js";
import { resumeLabel } from "./position-helpers.js";
import { azureWarning } from "./azure-usage.js";
import { LANG_LABELS, readerParams, clampChapter, chapterView, epubUrl } from "./dang-doc-helpers.js";
import { setupHighlights } from "./highlight-ui.js";
import { setupLibrarySync } from "./library-sync.js";
import { createVieneuSource } from "./vieneu-source.js";
import { withAudioNote, removeVoiceDialog } from "./shelf-library.js";
import { formatBytes } from "./storage-helpers.js";

const $ = (id) => document.getElementById(id);
const books = JSON.parse($("shelf-books").textContent);
const params = readerParams(location.search);
const info = books.find((b) => b.slug === params.slug);
const reader = { epub: null, chapter: 0, voice: null, notes: null, library: null, vieneu: null, vieneuVoices: [] };
const paraCache = new Map(); // số chương -> Promise<các đoạn> (giữ vài chương gần nhất)
const sync = createPositionSync(params.slug);
let active = false; // người dùng đã nghe hoặc đổi chương trong lần mở này (mới ghi chỗ nghe khi rời trang)

$("offline").hidden = true;

function showMessage(text, kind = "") {
  $("message").textContent = text;
  $("message").className = `message ${kind}`;
}

// Ngôn ngữ vừa đổi trên máy này: kệ dựng lại trang sau 1–2 phút, trong lúc chờ thì nhớ tạm ở đây
// để mở lại trang vẫn đúng. Trang đã có ngôn ngữ mới thì bỏ ghi nhớ.
const langKey = `dang-doc:lang:${params.slug}`;
function applyPendingLang() {
  const pending = localStorage.getItem(langKey);
  if (!pending) return;
  if (pending === info.lang || !LANG_LABELS[pending]) localStorage.removeItem(langKey);
  else info.lang = pending;
}

// Dòng nhỏ dưới tên sách: tác giả · ngôn ngữ
function renderMeta() {
  $("book-meta").textContent = [info.author, LANG_LABELS[info.lang]].filter(Boolean).join(" · ");
}

// Đầu trang: bìa, tên, tác giả · ngôn ngữ
function renderHead() {
  document.title = `${info.title} - white đọc gây`;
  $("book-title").textContent = info.title;
  renderMeta();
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
    button.dataset.depth = c.depth ?? 0; // chương con lùi vào như mục lục Calibre (CSS .toc button[data-depth])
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
    reader.notes?.chapterShown(i, list); // vẽ các câu đã tô
    if (!list.length) text.innerHTML = `<p class="para-empty">Chương này không có chữ (có thể chỉ có hình).</p>`;
  } catch (err) {
    showMessage(`Không đọc được chương này: ${err.message}`, "error");
  }

  history.replaceState(null, "", `?sach=${info.slug}&chuong=${i + 1}`);
  if (scroll) $("chapter").scrollIntoView({ behavior: "smooth", block: "start" });
}

$("prev").addEventListener("click", () => showChapter(reader.chapter - 1, true));
$("next").addEventListener("click", () => showChapter(reader.chapter + 1, true));

// Gửi một yêu cầu lưu lên máy chủ (functions/api/save-reading.js, hoặc /api/giong để xóa giọng đọc),
// trả về câu trả lời hoặc báo lỗi.
async function saveReading(body, api = "save-reading") {
  const res = await fetch(`../api/${api}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const reply = await res.json().catch(() => ({}));
  if (!res.ok || !reply.ok) throw new Error(reply.message || `Máy chủ trả lỗi ${res.status}`);
  return reply;
}

// Mở một hộp nhỏ dưới các nút (hộp đổi ngôn ngữ hoặc hộp hỏi xóa); null = đóng hết.
function openBox(id) {
  $("lang-box").hidden = id !== "lang-box";
  $("confirm").hidden = id !== "confirm";
  $("side-actions").hidden = Boolean(id);
}

// ---------- Đổi ngôn ngữ (nếu lúc tải lên chọn sai) ----------
$("change-lang").addEventListener("click", () => {
  $("lang-select").value = info.lang;
  openBox("lang-box");
});
$("lang-cancel").addEventListener("click", () => openBox(null));
$("lang-save").addEventListener("click", async () => {
  const lang = $("lang-select").value;
  if (lang === info.lang) return openBox(null);
  $("lang-save").disabled = true;
  $("lang-cancel").disabled = true;
  showMessage("Đang lưu ngôn ngữ mới, chờ chút…");
  try {
    await saveReading({ slug: info.slug, setLang: lang });
    localStorage.setItem(langKey, lang);
    info.lang = lang;
    renderMeta();
    $("chapter-text").lang = lang;
    reader.voice?.setLanguage(lang);
    showQuota(); // lời nhắc Azure đổi theo ngôn ngữ (chỉ sách tiếng Việt có giọng Google dự phòng)
    openBox(null);
    showMessage(`Đã đổi sang ${LANG_LABELS[lang]}, giọng đọc đã đổi theo.`, "ok");
  } catch (err) {
    showMessage(`Chưa đổi được: ${err.message}`, "error");
  }
  $("lang-save").disabled = false;
  $("lang-cancel").disabled = false;
});

// ---------- Xóa khỏi kệ (hỏi lại trước) ----------
// Lời hỏi đổi theo tình hình (DECISIONS 29): chưa vào thư viện = highlight mất theo; đã vào = thư viện giữ nguyên;
// còn highlight chưa chép = thêm nút "Cập nhật rồi xóa". Xóa EPUB không bao giờ đụng tới truyện trong thư viện.
const confirmButtons = ["confirm-sync", "confirm-yes", "confirm-no"];
const lockConfirm = (locked) => confirmButtons.forEach((id) => ($(id).disabled = locked));

let confirmAction = "shelf"; // hộp hỏi đang hỏi gì: "shelf" = xóa khỏi kệ, "voice" = xóa giọng đọc
const audioBytes = () => reader.vieneuVoices.reduce((sum, v) => sum + (v.bytes || 0), 0);

function showConfirm(dialog, action) {
  confirmAction = action;
  $("confirm-text").textContent = dialog.text;
  $("confirm-hint").textContent = dialog.hint;
  $("confirm-hint").hidden = !dialog.hint;
  $("confirm-yes").textContent = dialog.yes;
  $("confirm-sync").hidden = !dialog.sync;
  openBox("confirm");
}

$("remove").addEventListener("click", () => {
  const dialog = reader.library?.removeDialog() ?? { text: `Xóa hẳn “${info.title}” khỏi kệ? Mất cả file EPUB.`, hint: "", yes: "Xóa hẳn", sync: false };
  showConfirm(withAudioNote(dialog, audioBytes()), "shelf");
});
$("remove-voice").addEventListener("click", () => showConfirm(removeVoiceDialog(info.title, reader.vieneuVoices), "voice"));
$("confirm-no").addEventListener("click", () => openBox(null));

async function removeFromShelf() {
  showMessage("Đang xóa trên GitHub, chờ chút…");
  try {
    const reply = await saveReading({ slug: info.slug, delete: true });
    sync.forget();
    reader.notes?.forget();
    reader.library?.forget();
    localStorage.removeItem(langKey);
    $("confirm").hidden = true;
    showMessage(reply.message, "ok");
  } catch (err) {
    showMessage(`Chưa xóa được: ${err.message}`, "error");
    lockConfirm(false);
  }
}
// "Xóa giọng đọc": bỏ MP3 VieNeu của cuốn này trong R2, giữ sách + highlight + chỗ đang nghe.
async function removeVoices() {
  showMessage("Đang xóa giọng đọc, chờ chút…");
  try {
    const reply = await saveReading({ slug: info.slug, delete: true }, "giong");
    reader.vieneuVoices = [];
    reader.vieneu?.forget();
    reader.voice?.dropVieneu();
    $("remove-voice").hidden = true;
    openBox(null);
    showMessage(`${reply.message} (${formatBytes(reply.bytes)})`, "ok");
  } catch (err) {
    showMessage(`Chưa xóa được: ${err.message}`, "error");
  }
  lockConfirm(false);
}
$("confirm-yes").addEventListener("click", () => {
  lockConfirm(true);
  if (confirmAction === "voice") removeVoices();
  else removeFromShelf();
});
// "Cập nhật rồi xóa": chép highlight mới sang thư viện trước; chép không được thì không xóa
$("confirm-sync").addEventListener("click", async () => {
  lockConfirm(true);
  if (await reader.library.sync()) await removeFromShelf();
  else lockConfirm(false);
});

// ---------- Mở sách ----------
async function start() {
  if (!info) {
    showMessage("Không thấy cuốn sách này trên kệ (có thể vừa bị xóa).", "error");
    return;
  }
  applyPendingLang();
  renderHead();
  $("reader").hidden = false;
  $("side-actions").hidden = false;
  $("toc").open = !matchMedia("(max-width: 760px)").matches; // máy tính: mở sẵn mục lục
  $("chapter-num").textContent = "Đang tải sách…";
  // Hỏi giọng VieNeu (MP3 đọc sẵn) trong lúc tải sách: không phải chờ thêm
  const vieneu = createVieneuSource(info.slug);
  reader.vieneu = vieneu;
  const vieneuVoices = vieneu.load().catch(() => []);
  vieneuVoices.then((list) => {
    reader.vieneuVoices = list;
    $("remove-voice").hidden = !list.length; // nút "Xóa giọng đọc" chỉ khi cuốn này có giọng đọc sẵn
  });
  try {
    const res = await fetch(epubUrl(info));
    if (!res.ok) {
      const reply = await res.json().catch(() => ({}));
      throw new Error(reply.message || `máy chủ trả lỗi ${res.status}`);
    }
    reader.epub = await openEpub(new Uint8Array(await res.arrayBuffer()));
  } catch (err) {
    $("chapter-num").textContent = "";
    showMessage(`Không mở được sách: ${err.message}`, "error");
    return;
  }
  $("chapter-text").lang = info.lang; // để trình duyệt chọn đúng kiểu chữ (nhất là tiếng Trung)
  renderToc();
  const host = {
    chapterCount: () => reader.epub.chapters.length,
    chapterTitle: (i) => reader.epub.chapters[i].title,
    paragraphs,
    showChapter,
  };
  reader.voice = setupVoice(info, host, {
    onPosition(force) {
      active = true;
      $("resume").hidden = true; // đã nghe / đổi chương: thôi nhắc
      sync.note(reader.voice.player.state(), force);
    },
    onAzureChars: (n) => sync.countAzure(n),
  }, { source: vieneu, voices: await vieneuVoices });
  reader.notes = setupHighlights(info, {
    chapter: () => reader.chapter,
    chapterTitle: (i) => reader.epub.chapters[i]?.title,
    showChapter,
    playFrom: (para) => reader.voice.player.playFrom(para),
    onList: () => reader.library?.render(),
  });
  reader.library = setupLibrarySync(info, {
    notes: reader.notes,
    chapter: () => reader.chapter,
    chapterTitle: (i) => reader.epub.chapters[i]?.title ?? "",
    showMessage,
  });
  $("hl-list").open = !matchMedia("(max-width: 760px)").matches;
  const local = sync.local();
  await showChapter(params.chapter ?? local?.chapter ?? 0, false);
  offerResume(local);
  // Máy khác có thể đã nghe xa hơn: hỏi máy chủ, chỗ mới hơn thắng
  const best = await sync.best();
  if (best && best !== local && !active) offerResume(best);
  showQuota();
}

// Dòng nhắc nhỏ trong trình phát khi lượt Azure tháng này đã dùng từ 80% (ước tính, bước D).
// Số lấy một lần lúc mở trang (cùng lần hỏi chỗ nghe), không hỏi lại khi đang nghe.
function showQuota() {
  const used = sync.azureEstimate();
  const text = used == null ? "" : azureWarning(used, info.lang);
  $("pl-quota").textContent = text;
  $("pl-quota").hidden = !text;
}

// Nút "Nghe tiếp từ ...": cùng chương thì đặt sẵn đoạn (bấm phát là nghe từ đó); bấm nút là nghe luôn.
function offerResume(pos) {
  const label = resumeLabel(pos, reader.chapter);
  $("resume").hidden = !label;
  if (!label) return;
  $("resume-text").textContent = label;
  if (pos.chapter === reader.chapter) reader.voice.player.cue(pos.para);
  $("resume").onclick = () => {
    $("resume").hidden = true;
    reader.voice.player.goTo(pos.chapter, pos.para, true);
  };
}

// Rời trang / tắt màn hình: nhớ chỗ nghe ngay (gửi kiểu keepalive, trang đóng vẫn gửi xong)
function saveNow() {
  if (active && reader.voice) sync.note(reader.voice.player.state(), true);
}
document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && saveNow());
addEventListener("pagehide", saveNow);

start();
