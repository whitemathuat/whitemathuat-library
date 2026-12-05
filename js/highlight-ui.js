// Highlight + ghi chú trên trang đọc EPUB (DECISIONS 29 bước 2): nối kho highlight (js/highlight-store.js)
// với trang (templates/dang-doc-reader.html).
// - Bôi đen chữ -> thanh nhỏ "Tô · Ghi chú" hiện ngay dưới chữ (điện thoại tự hiện menu riêng phía trên).
// - Câu đã tô = <span class="mk" data-id> nền tím nhạt; có ghi chú thì thêm class "noted" (chấm hồng).
// - Bấm câu đã tô -> thẻ (Nghe từ đây / Sửa ghi chú / Bỏ tô), KHÔNG phát tiếng (js/voice-ui.js bỏ qua .mk).
// - Cột trái: thẻ "Sổ ghi chú" (đếm + trạng thái lưu) và danh sách highlight (bấm = nhảy tới câu đó).
// host = trang đọc: { chapter(), paragraphs(i), chapterTitle(i), showChapter(i, scroll), playFrom(para), onList() }.
import { createHighlightStore } from "./highlight-store.js";
import { newId, trimRange, mergeRange, rangeText, marksInPara, splitPara, countHighlights, groupByChapter, groupLabel, whereLabel } from "./highlight-helpers.js";

const $ = (id) => document.getElementById(id);
const isPhone = () => matchMedia("(max-width: 760px)").matches;

export function setupHighlights(info, host) {
  let shown = null; // { chapter, paras } của chương đang hiện
  let picked = null; // khoảng chữ vừa bôi đen { chapter, para, start, endPara, end }
  let card = null; // thẻ đang mở: { mode: "view" | "edit", id?, range? }
  let usingBar = false; // đang bấm vào thanh Tô · Ghi chú (đừng ẩn thanh vì chữ bôi đen mất)

  const store = createHighlightStore(info.slug, { onChange: refresh });
  const text = $("chapter-text");
  const article = document.querySelector(".reader-main"); // thanh + thẻ đặt theo khung này (position: relative)
  const find = (id) => store.list().find((h) => h.id === id);

  // ---------- Vẽ câu đã tô trong chương đang hiện ----------
  function paint() {
    if (!shown) return;
    for (const el of text.querySelectorAll(".para")) {
      const n = Number(el.dataset.i);
      const para = shown.paras[n];
      if (!para) continue;
      const marks = marksInPara(store.list(), shown.chapter, n, para.text.length);
      if (!marks.length && !el.querySelector(".mk")) continue; // đoạn không tô: để nguyên
      el.replaceChildren(
        ...splitPara(para.text, marks).map((piece) => {
          if (!piece.mark) return document.createTextNode(piece.text);
          const span = document.createElement("span");
          span.className = piece.mark.noted && piece.mark.last ? "mk noted" : "mk";
          span.dataset.id = piece.mark.id;
          span.textContent = piece.text;
          return span;
        }),
      );
    }
  }

  // ---------- Cột trái: Sổ ghi chú + danh sách ----------
  function renderNotebook() {
    const { highlights, notes } = countHighlights(store.list());
    $("nb-count").innerHTML = `<b>${highlights}</b> highlight · <b>${notes}</b> ghi chú`;
    const { mode, waiting, error } = store.status();
    const states = {
      loading: ["", "Đang tải highlight…"],
      server: ["ok", "Đã lưu cho mọi máy"],
      local: ["", "Chỉ lưu trong máy này (chưa gắn kho KV trên Cloudflare)"],
      offline: ["new", waiting ? `Chưa gửi được ${waiting} thay đổi lên mạng` : "Chưa kết nối được máy chủ"],
    };
    const [kind, label] = states[mode];
    $("nb-state").className = `nb-state ${error ? "new" : kind}`;
    $("nb-state").textContent = error ? `${label}. ${error}` : label;
    $("nb-retry").hidden = mode !== "offline";
  }

  function renderList() {
    const list = store.list();
    $("hl-count").textContent = list.length;
    const box = $("hl-items");
    box.replaceChildren();
    if (!list.length) {
      box.innerHTML = `<p class="hl-empty">Chưa tô câu nào. Bôi đen chữ trong chương để tô hoặc ghi chú.</p>`;
      return;
    }
    for (const group of groupByChapter(list)) {
      const head = document.createElement("p");
      head.className = "grp";
      head.textContent = groupLabel(group.chapter, host.chapterTitle(group.chapter));
      box.append(head);
      for (const h of group.items) {
        const button = document.createElement("button");
        button.type = "button";
        button.innerHTML = `<span class="snip"></span>`;
        button.firstChild.textContent = h.text;
        if (h.note) {
          const nt = document.createElement("span");
          nt.className = "nt";
          nt.textContent = h.note;
          button.append(nt);
        }
        button.addEventListener("click", () => jumpTo(h.id));
        box.append(button);
      }
    }
  }

  function refresh() {
    paint();
    renderNotebook();
    renderList();
    if (card?.id && !find(card.id)) closeCard(); // câu vừa bị bỏ tô (ở máy khác)
    host.onList?.(); // phần thư viện của thẻ (js/library-sync.js) đếm lại "n mới"
  }

  // Bấm một dòng trong danh sách: sang đúng chương, cuộn tới câu, câu sáng lên một chút.
  async function jumpTo(id) {
    const h = find(id);
    if (!h) return;
    if (h.chapter !== host.chapter()) await host.showChapter(h.chapter, false);
    if (isPhone()) $("hl-list").open = false;
    const mark = text.querySelector(`.mk[data-id="${id}"]`);
    if (!mark) return;
    mark.scrollIntoView({ behavior: "smooth", block: "center" });
    for (const m of text.querySelectorAll(`.mk[data-id="${id}"]`)) {
      m.classList.remove("mk-flash");
      void m.offsetWidth; // bấm lần nữa vẫn sáng lại
      m.classList.add("mk-flash");
    }
  }

  // ---------- Chữ đang bôi đen -> khoảng chữ ----------
  // Một điểm (node, offset) -> { para, offset } (vị trí chữ trong đoạn), hoặc null nếu không nằm trong đoạn nào.
  function pointOf(node, offset) {
    const el = node.nodeType === 1 ? node : node.parentElement;
    const para = el?.closest(".para");
    if (!para || !text.contains(para) || para.dataset.i == null) return null;
    const r = document.createRange();
    r.setStart(para, 0);
    r.setEnd(node, offset);
    return { para: Number(para.dataset.i), offset: r.toString().length };
  }

  function selectedRange() {
    const sel = getSelection();
    if (!shown || !sel.rangeCount || sel.isCollapsed) return null;
    const r = sel.getRangeAt(0);
    const a = pointOf(r.startContainer, r.startOffset);
    const b = pointOf(r.endContainer, r.endOffset);
    if (!a || !b) return null; // bôi đen lan ra ngoài chữ của chương: không tô
    return trimRange(shown.paras, { chapter: shown.chapter, para: a.para, start: a.offset, endPara: b.para, end: b.offset });
  }

  // ---------- Thanh Tô · Ghi chú ----------
  // Đặt một khung (thanh / thẻ) ngay dưới các ô chữ `rects`; điện thoại: nếu bị thanh nghe che thì đặt phía trên.
  function placeUnder(box, rects) {
    const art = article.getBoundingClientRect();
    const first = rects[0];
    const last = rects[rects.length - 1];
    const width = box.offsetWidth;
    const left = Math.min(Math.max(last.left - art.left, 8), art.width - width - 8);
    let top = last.bottom - art.top + 10;
    const player = $("player").getBoundingClientRect();
    const bottomLimit = getComputedStyle($("player")).position === "fixed" ? player.top : innerHeight;
    if (last.bottom + 10 + box.offsetHeight > bottomLimit) top = first.top - art.top - box.offsetHeight - 10;
    box.style.left = `${Math.max(left, 8)}px`;
    box.style.top = `${top}px`;
  }

  function hideBar() {
    $("hl-bar").hidden = true;
    picked = null;
  }

  function showBar() {
    if (card?.mode === "edit") return;
    const range = selectedRange();
    if (!range) return hideBar();
    picked = range;
    const rects = [...getSelection().getRangeAt(0).getClientRects()].filter((r) => r.width > 0);
    if (!rects.length) return hideBar();
    $("hl-bar").hidden = false;
    placeUnder($("hl-bar"), rects);
  }

  let barTimer = 0;
  document.addEventListener("selectionchange", () => {
    if (usingBar) return;
    clearTimeout(barTimer);
    barTimer = setTimeout(showBar, 180); // chờ ngón tay / chuột kéo xong
  });
  // Bấm vào thanh không làm mất chữ đang bôi đen
  for (const type of ["pointerdown", "mousedown"]) {
    $("hl-bar").addEventListener(type, (e) => {
      usingBar = true;
      e.preventDefault();
    });
  }
  addEventListener("pointerup", () => setTimeout(() => (usingBar = false), 300));

  // Khoảng vừa chọn -> highlight mới (gộp với câu đã tô chồng lên nó).
  function newItem(range, note) {
    const merged = mergeRange(store.list(), range);
    const all = [merged.note, note].filter(Boolean).join("\n");
    return { id: newId(), ...merged.range, text: rangeText(shown.paras, merged.range), note: all };
  }

  $("hl-mark").addEventListener("click", () => {
    if (!picked) return;
    store.change({ type: "add", item: newItem(picked, "") });
    getSelection().removeAllRanges();
    hideBar();
  });
  $("hl-note").addEventListener("click", () => {
    if (!picked) return;
    const range = picked;
    const rects = [...getSelection().getRangeAt(0).getClientRects()].filter((r) => r.width > 0);
    hideBar();
    openCard({ mode: "edit", range }, rects);
    getSelection().removeAllRanges();
  });

  // ---------- Thẻ highlight ----------
  // view: câu + ghi chú + 3 nút; edit: câu + ô viết + Lưu / Thôi (range = câu mới, id = câu đã tô).
  function openCard(next, rects) {
    card = next;
    const h = next.id ? find(next.id) : null;
    const quote = h ? h.text : rangeText(shown.paras, next.range);
    $("hl-where").textContent = next.mode === "edit" ? `Ghi chú · Chương ${shown.chapter + 1}` : whereLabel(h);
    $("hl-quote").textContent = quote;
    $("hl-mine").textContent = h?.note ?? "";
    $("hl-mine").hidden = next.mode === "edit" || !h?.note;
    $("hl-view").hidden = next.mode === "edit";
    $("hl-edit").hidden = next.mode !== "edit";
    $("hl-edit-note").textContent = h?.note ? "Sửa ghi chú" : "Thêm ghi chú";
    $("hl-text").value = h?.note ?? "";
    $("hl-card").hidden = false;
    $("hl-dim").hidden = !isPhone();
    if (!isPhone() && rects?.length) placeUnder($("hl-card"), rects);
    if (next.mode === "edit") $("hl-text").focus({ preventScroll: !isPhone() });
  }

  function closeCard() {
    card = null;
    $("hl-card").hidden = true;
    $("hl-dim").hidden = true;
  }

  const markRects = (id) => [...text.querySelectorAll(`.mk[data-id="${id}"]`)].flatMap((m) => [...m.getClientRects()]);

  // Bấm vào câu đã tô: mở thẻ (không phát tiếng)
  text.addEventListener("click", (e) => {
    const mark = e.target.closest(".mk");
    if (!mark || !getSelection().isCollapsed) return;
    hideBar();
    openCard({ mode: "view", id: mark.dataset.id }, markRects(mark.dataset.id));
  });

  $("hl-play").addEventListener("click", () => {
    const h = find(card?.id);
    closeCard();
    if (h) host.playFrom(h.para);
  });
  $("hl-edit-note").addEventListener("click", () => openCard({ mode: "edit", id: card.id }, markRects(card.id)));
  $("hl-remove").addEventListener("click", () => {
    store.change({ type: "remove", id: card.id });
    closeCard();
  });
  $("hl-save").addEventListener("click", () => {
    const note = $("hl-text").value;
    if (card.id) store.change({ type: "note", id: card.id, note });
    else store.change({ type: "add", item: newItem(card.range, note.trim()) });
    closeCard();
  });
  $("hl-cancel").addEventListener("click", closeCard);
  $("hl-dim").addEventListener("click", closeCard);
  // Bấm ra ngoài thẻ (máy tính) hoặc phím Esc: đóng thẻ
  document.addEventListener("click", (e) => {
    if (card?.mode === "view" && !e.target.closest("#hl-card, .mk")) closeCard();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    closeCard();
    hideBar();
  });

  $("nb-retry").addEventListener("click", () => store.retry());

  const ready = store.load();

  return {
    ready, // xong lần tải đầu (hỏi máy chủ)
    list: () => store.list(),
    status: () => store.status(),
    // Hiện lại câu cũ từ thư viện (kho đang trống, EPUB vừa tải lên lại)
    restore: (items) => store.change({ type: "restore", items }),
    // Trang vừa hiện chương i với các đoạn `paras` (như js/dang-doc-helpers.js chapterView).
    chapterShown(i, paras) {
      shown = { chapter: i, paras };
      closeCard();
      hideBar();
      paint();
    },
    forget: () => store.forget(),
  };
}
