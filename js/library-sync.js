// Trang đọc EPUB -> Thư viện (DECISIONS 29 bước 3): phần dưới của thẻ "Sổ ghi chú" và hộp hỏi "Xóa khỏi kệ".
// - Chưa có trong thư viện: nút "Thêm vào thư viện" (mở trang Thêm sách điền sẵn) + "Drop truyện này".
// - Đã có: "Cập nhật thư viện (n mới)" = MỘT lần lưu thay ghi chú EPUB trong novels/<slug>/notes.json;
//   khớp rồi thì "Không có gì mới". Truyện dùng ghi chú Kindle thì không chép (mỗi truyện một nguồn).
// - Tải EPUB lên kệ lần nữa mà kho highlight trống: tự hiện lại các câu đã chép vào thư viện.
// Phần chữ / luật nằm ở js/shelf-library.js và js/epub-notes.js (không DOM, có bài kiểm tra).
// host = trang đọc: { notes (từ js/highlight-ui.js), chapter(), chapterTitle(i), showMessage(text, kind) }.
import { buildEpubNotes, libraryHighlights, unsyncedCount, restoreItems } from "./epub-notes.js";
import { notebookCard, removeDialog, makeStash, stashKey, syncedKey } from "./shelf-library.js";

const $ = (id) => document.getElementById(id);

export function setupLibrarySync(info, host) {
  const slug = info.slug;
  let libraryData = null; // notes.json của thư viện (chỉ khi ghi chú từ EPUB)
  let busy = false;

  // Lần "Cập nhật" gần nhất trên máy này: { at, items } (thư viện trên mạng cần 1–2 phút mới dựng lại)
  function readSynced() {
    try {
      const s = JSON.parse(localStorage.getItem(syncedKey(slug)));
      return s && Array.isArray(s.items) ? s : null;
    } catch {
      return null;
    }
  }
  let synced = readSynced();

  // Thư viện có truyện này không: theo trang đã dựng (info.library), hoặc vừa thêm / cập nhật trên máy này.
  const library = () => info.library ?? (synced ? "epub" : null);
  const libraryItems = () => libraryHighlights(libraryData);
  // Bản đã chép để so: bản vừa gửi trên máy này (nếu thư viện trên mạng chưa kịp giống), không thì bản thư viện.
  const baseline = () => (synced ? synced.items : libraryItems());
  const unsynced = () => {
    const lib = library();
    return lib === "epub" || lib === "none" ? unsyncedCount(host.notes.list(), baseline()) : 0;
  };

  // ---------- Vẽ phần thư viện của thẻ ----------
  function render() {
    const list = host.notes.list();
    const card = notebookCard({ library: library(), total: list.length, unsynced: unsynced(), syncedAt: synced?.at });
    $("nb-lib").textContent = card.state;
    $("nb-lib").className = `nb-state ${card.kind}`;
    const main = $("nb-main");
    main.hidden = !card.main;
    if (card.main) {
      main.textContent = busy && card.main.action === "sync" ? "Đang cập nhật…" : card.main.label;
      main.classList.toggle("done", Boolean(card.done));
      main.disabled = Boolean(card.done) || busy || host.notes.status().mode === "loading";
      main.dataset.action = card.main.action ?? "";
    }
    $("nb-links").hidden = false;
    $("nb-page").hidden = !card.links.includes("page");
    $("nb-drop").textContent = library() == null ? "Drop truyện này" : "Drop";
  }

  // ---------- Mở trang Thêm sách / Sửa, điền sẵn ----------
  function notesNow() {
    return buildEpubNotes({ title: info.title, author: info.author, items: host.notes.list(), chapterTitle: host.chapterTitle });
  }
  function openAddPage(drop) {
    const lib = library();
    // Truyện Kindle: không chép highlight (mỗi truyện một nguồn), chỉ điền sẵn phần drop
    const notes = lib === "kindle" ? null : notesNow();
    try {
      localStorage.setItem(stashKey(slug), JSON.stringify(makeStash({ info, chapter: host.chapter(), drop, notes })));
    } catch {
      host.showMessage("Trình duyệt không cho cất tạm dữ liệu (bộ nhớ đầy?), thử lại sau.", "error");
      return;
    }
    location.href = lib == null ? `../books/add.html?tu-ke=${slug}` : `../books/add.html?sua=${slug}&tu-ke=${slug}`;
  }

  // ---------- Cập nhật thư viện: một lần lưu ----------
  async function sync() {
    busy = true;
    render();
    host.showMessage("Đang chép highlight sang thư viện, chờ chút…");
    try {
      const res = await fetch("../api/save-book", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug, epub_notes: notesNow() }),
      });
      const reply = await res.json().catch(() => ({}));
      if (!res.ok || !reply.ok) throw new Error(reply.message || `Máy chủ trả lỗi ${res.status}`);
      synced = { at: Date.now(), items: host.notes.list().map(({ id, text, note }) => ({ id, text, note })) };
      try {
        localStorage.setItem(syncedKey(slug), JSON.stringify(synced));
      } catch {
        // không nhớ được thì thẻ báo "n mới" thêm 1–2 phút, không sao
      }
      host.showMessage("Đã cập nhật thư viện. Trang truyện đổi sau khoảng 1–2 phút.", "ok");
      return true;
    } catch (err) {
      host.showMessage(`Chưa cập nhật được: ${err.message}`, "error");
      return false;
    } finally {
      busy = false;
      render();
    }
  }

  $("nb-main").addEventListener("click", () => {
    const action = $("nb-main").dataset.action;
    if (action === "add") openAddPage(false);
    if (action === "sync") sync();
  });
  $("nb-drop").addEventListener("click", () => openAddPage(true));
  $("nb-page").href = `../novels/${slug}/index.html`;

  // ---------- Mở trang: đọc bản thư viện (ghi chú EPUB) ----------
  async function loadLibrary() {
    if (library() !== "epub") return;
    try {
      const res = await fetch(`../novels/${slug}/notes.json`, { cache: "no-store" });
      if (res.ok) libraryData = await res.json();
    } catch {
      libraryData = null;
    }
    // Thư viện trên mạng đã giống bản vừa gửi: thôi nhớ bản trong máy
    if (synced && libraryData && unsyncedCount(synced.items, libraryItems()) === 0) {
      synced = null;
      localStorage.removeItem(syncedKey(slug));
    }
  }

  // EPUB vừa được tải lên kệ lần nữa: kho highlight trống mà thư viện có câu cũ -> hiện lại
  async function restoreIfEmpty() {
    await host.notes.ready;
    const { mode } = host.notes.status();
    if ((mode === "server" || mode === "local") && !host.notes.list().length && libraryItems().length) {
      host.notes.restore(restoreItems(libraryData));
      host.showMessage(`Đã hiện lại ${libraryItems().length} highlight cũ từ thư viện.`, "ok");
    }
  }

  render();
  loadLibrary().then(() => {
    render();
    return restoreIfEmpty();
  });

  return {
    render, // gọi lại mỗi khi danh sách highlight đổi
    sync,
    // Hộp hỏi "Xóa khỏi kệ" theo tình hình (3 kiểu, js/shelf-library.js removeDialog)
    removeDialog: () =>
      removeDialog({ book: info, library: library(), total: host.notes.list().length, libraryCount: baseline().length, unsynced: unsynced() }),
    // Sách đã rời kệ: quên bản trong máy
    forget() {
      localStorage.removeItem(syncedKey(slug));
      localStorage.removeItem(stashKey(slug));
    },
  };
}
