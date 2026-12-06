// "Đi theo giọng đọc" (DECISIONS 46): lúc đang nghe, trang tự trượt để đoạn đang đọc luôn nằm ở khoảng 1/3 phía trên màn hình.
// Bạn tự trượt trang (lăn chuột, vuốt, phím, kéo thanh cuộn) mà đoạn đang đọc khuất đi -> trang thôi đi theo,
// nút "Về chỗ đang đọc" (#pl-follow, trong #player) hiện ra, mũi tên chỉ lên/xuống. Bấm nút, hoặc tự trượt về
// tới đoạn đang đọc -> nút ẩn, trang lại đi theo. Đoạn rất dài: trang trượt dần trong đoạn theo thời gian đọc ước tính.
// Phép tính: js/follow-helpers.js. Được js/voice-ui.js gọi.
import { whereIs, readShare, scrollDelta } from "./follow-helpers.js";

const $ = (id) => document.getElementById(id);
const USER_QUIET_MS = 1500; // vừa tự trượt trong khoảng này thì trang không tự cuộn (khỏi giành với ngón tay)
const NAV_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);

// player = trình phát (state().playing / rate). Trả về { paraChanged(el, chars), stateChanged(playing, loading), attach() }.
export function setupFollow(player) {
  const button = $("pl-follow");
  let target = null; // phần tử đang đọc (đoạn hoặc tên chương)
  let chars = 0; // số chữ của nó (để ước chỗ đang đọc trong đoạn dài)
  let heardSeconds = 0; // số giây đã nghe đoạn này (chỉ đếm lúc thật sự có tiếng)
  let detached = false; // bạn đã tự trượt đi chỗ khác
  let userAt = 0; // lần cuối bạn tự trượt
  let sounding = false; // đang phát và đã có tiếng

  // Phần màn hình nhìn thấy: trừ thanh phát ở dưới (điện thoại: cố định; máy tính: dính ở đáy cột chữ)
  function view() {
    const bar = $("player").getBoundingClientRect();
    const bottom = bar.top > innerHeight * 0.4 && bar.top < innerHeight ? bar.top : innerHeight;
    return { top: 8, bottom: bottom - 8 };
  }

  function showButton() {
    const where = target && detached && player.state().playing ? whereIs(target.getBoundingClientRect(), view()) : "visible";
    button.hidden = where === "visible";
    button.dataset.dir = where;
  }

  // Trượt tới chỗ đang đọc (smooth = trượt êm; lúc tự đi theo trong đoạn dài cũng trượt êm từng chút)
  function follow(smooth = true) {
    if (!target) return;
    const share = readShare(heardSeconds, chars, player.state().rate);
    const delta = scrollDelta(target.getBoundingClientRect(), view(), share);
    if (delta) scrollBy({ top: delta, behavior: smooth ? "smooth" : "auto" });
  }

  // Có nên tự cuộn bây giờ không: đang nghe, bạn không trượt đi chỗ khác, và không vừa chạm vào trang
  const canFollow = () => player.state().playing && !detached && Date.now() - userAt > USER_QUIET_MS;

  // Dấu hiệu bạn tự trượt trang. Trang chỉ tính là "đã trượt" khi sau đó cả trang thật sự cuộn
  // (lăn chuột trong mục lục chỉ cuộn mục lục, không tính).
  const mark = () => { userAt = Date.now(); };
  addEventListener("wheel", mark, { passive: true });
  addEventListener("touchmove", mark, { passive: true });
  addEventListener("keydown", (e) => {
    if (NAV_KEYS.has(e.key) && !e.target.closest("input, textarea, select, button, [contenteditable]")) mark();
  });
  addEventListener("pointerdown", (e) => { if (e.target === document.documentElement) mark(); }); // kéo thanh cuộn
  addEventListener("scroll", () => {
    if (!target) return;
    if (Date.now() - userAt < 400) detached = true;
    // Đã trượt đi mà đoạn đang đọc lại ló ra trên màn hình: đi theo tiếp
    if (detached && whereIs(target.getBoundingClientRect(), view()) === "visible") detached = false;
    showButton();
  }, { passive: true });

  button.addEventListener("click", () => {
    detached = false;
    userAt = 0;
    follow(true);
    showButton();
  });

  // Mỗi giây lúc đang có tiếng: đếm giây đã nghe đoạn này; đoạn dài thì trượt dần theo
  setInterval(() => {
    if (!sounding) return;
    heardSeconds += 1;
    if (canFollow()) follow(true);
  }, 1000);

  return {
    // Giọng đọc sang đoạn mới (el = đoạn hoặc tên chương, chars = số chữ)
    paraChanged(el, n) {
      target = el;
      chars = n;
      heardSeconds = 0;
      // Đoạn mới đang hiện trên màn hình (vd. bạn vừa bấm vào nó): đi theo tiếp
      if (detached && el && whereIs(el.getBoundingClientRect(), view()) === "visible") detached = false;
      if (canFollow()) follow(true);
      showButton();
    },
    stateChanged(playing, loading) {
      sounding = playing && !loading;
      showButton();
    },
    // Bạn vừa chọn một chỗ để nghe (bấm vào đoạn, "Nghe từ đây"): đi theo từ đó
    attach() {
      detached = false;
      userAt = 0;
      showButton();
    },
  };
}
