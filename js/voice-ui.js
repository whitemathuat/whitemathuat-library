// Nối trình phát (js/voice-player.js) với các nút trên trang đọc (#player trong templates/dang-doc-reader.html):
// phát/dừng, lùi/tới 15 giây, tốc độ, giọng, chương trước/sau, mục lục, bấm vào đoạn để nghe từ đó,
// tô sáng đoạn đang đọc và giữ nó trong tầm nhìn.
// Giọng (theo ngôn ngữ sách) và tốc độ được nhớ trong trình duyệt này (localStorage).
import { createPlayer } from "./voice-player.js";
import { voicesFor, SPEEDS, nextSpeed, speedLabel, minutesLeft } from "./voice-helpers.js";

const $ = (id) => document.getElementById(id);

// info = sách (slug, lang...), host = trang đọc (xem js/voice-player.js).
export function setupVoice(info, host) {
  const voices = voicesFor(info.lang);
  const voiceKey = `dang-doc:voice:${voices[0].lang}`;
  const savedVoice = localStorage.getItem(voiceKey);
  const voice = voices.some((v) => v.id === savedVoice) ? savedVoice : voices[0].id;
  const savedRate = Number(localStorage.getItem("dang-doc:speed"));
  const rate = SPEEDS.includes(savedRate) ? savedRate : 1;
  let paras = []; // các đoạn của chương đang hiện (để tính tiến độ)
  let current = 0;

  // Chọn giọng
  const select = $("pl-voice");
  for (const v of voices) select.add(new Option(v.label, v.id, false, v.id === voice));
  $("pl-speed").textContent = speedLabel(rate);

  // Tiến độ: "Đoạn x / y", thanh màu vàng, thời gian còn lại ước chừng
  function showProgress() {
    const total = paras.length;
    const i = Math.min(current, Math.max(total - 1, 0));
    $("pl-pos").textContent = total ? `Đoạn ${i + 1} / ${total}` : "";
    $("pl-bar").style.width = `${total ? Math.round(((i + 1) / total) * 100) : 0}%`;
    const chars = paras.slice(i).reduce((sum, p) => sum + p.text.length, 0);
    $("pl-left").textContent = total ? `còn ≈ ${minutesLeft(chars, player.state().rate)} phút` : "";
  }

  // Phần trên màn hình không bị thanh phát che (điện thoại: thanh ở dưới cùng)
  function visibleBottom() {
    const bar = $("player").getBoundingClientRect();
    return getComputedStyle($("player")).position === "fixed" ? bar.top : innerHeight;
  }

  // Tô sáng đoạn i (-1 = tên chương), làm nhạt các đoạn đã nghe, cuộn tới nếu khuất.
  function highlight(i) {
    current = Math.max(i, 0);
    let target = i < 0 ? $("chapter-title") : null;
    $("chapter-title").classList.toggle("speaking", i < 0);
    for (const el of $("chapter-text").querySelectorAll(".para")) {
      const n = Number(el.dataset.i);
      el.classList.toggle("speaking", n === i);
      el.classList.toggle("heard", n < i);
      if (n === i) target = el;
    }
    if (target && player.state().playing) {
      const box = target.getBoundingClientRect();
      if (box.top < 60 || box.bottom > visibleBottom() - 10) target.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    showProgress();
  }

  const player = createPlayer({
    audio: $("pl-audio"),
    host,
    voice,
    rate,
    events: {
      onPara: highlight,
      onState({ playing, loading }) {
        $("player").classList.toggle("playing", playing);
        if (playing && !loading) $("chapter").classList.add("listening"); // từ lúc thật sự có tiếng: hiện đoạn đang nghe
        $("player").classList.toggle("loading", loading && playing);
        $("pl-play").setAttribute("aria-label", playing ? "Tạm dừng" : "Phát");
      },
      onMessage(text) {
        $("pl-msg").textContent = text;
      },
    },
  });

  // Nút
  $("pl-play").addEventListener("click", () => player.toggle());
  $("pl-back").addEventListener("click", () => player.skip(-15));
  $("pl-fwd").addEventListener("click", () => player.skip(15));
  $("pl-prev").addEventListener("click", () => host.showChapter(player.state().chapter - 1, true));
  $("pl-next").addEventListener("click", () => host.showChapter(player.state().chapter + 1, true));
  $("pl-speed").addEventListener("click", () => {
    const r = nextSpeed(player.state().rate);
    player.setRate(r);
    localStorage.setItem("dang-doc:speed", String(r));
    $("pl-speed").textContent = speedLabel(r);
    showProgress();
  });
  select.addEventListener("change", () => {
    localStorage.setItem(voiceKey, select.value);
    player.setVoice(select.value);
  });
  // "Chương": mở mục lục và cuộn tới chương đang nghe
  $("pl-chapters").addEventListener("click", () => {
    $("toc").open = true;
    $("toc").scrollIntoView({ behavior: "smooth", block: "start" });
    $("chapter-list").querySelector('[aria-current="true"]')?.focus({ preventScroll: true });
  });

  // Bấm vào một đoạn: nghe từ đó (trừ khi đang bôi đen chữ để chép)
  $("chapter-text").addEventListener("click", (e) => {
    const para = e.target.closest(".para");
    if (!para || !getSelection().isCollapsed) return;
    player.playFrom(Number(para.dataset.i));
  });

  return {
    player,
    // Trang vừa hiện chương i với các đoạn `list`.
    chapterShown(i, list) {
      paras = list;
      $("pl-prev").disabled = i === 0;
      $("pl-next").disabled = i >= host.chapterCount() - 1;
      player.chapterShown(i);
      highlight(player.state().chapter === i ? player.state().para : 0);
    },
  };
}
