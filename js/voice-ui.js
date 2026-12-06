// Nối trình phát (js/voice-player.js) với các nút trên trang đọc (#player trong templates/dang-doc-reader.html):
// phát/dừng, lùi/tới 15 giây, tốc độ, giọng, chương trước/sau, mục lục, bấm vào đoạn để nghe từ đó,
// tô sáng đoạn đang đọc; trang tự đi theo giọng đọc + nút "Về chỗ đang đọc" (js/follow-reading.js, DECISIONS 46).
// Giọng (theo ngôn ngữ sách) và tốc độ được nhớ trong trình duyệt này (localStorage).
// Cao độ (giọng cao/trầm, DECISIONS 47): hàng thứ hai trong ô tốc độ, chỉ hiện với giọng Azure / Google WaveNet,
// nhớ riêng từng giọng ("dang-doc:pitch:<giọng>").
// Màn hình khóa (bước C): js/voice-media.js. Nhớ chỗ nghe: trang đọc nhận hooks.onPosition(force)
// mỗi khi đoạn đổi lúc đang nghe (force = false), khi dừng hoặc đổi chương (force = true).
// Giọng VieNeu đọc sẵn (DECISIONS 41): chỉ hiện trong danh sách khi cuốn này có manifest (js/vieneu-source.js);
// giọng thường chọn gần nhất được nhớ riêng ("dang-doc:voice-tts:<ngôn ngữ>") để đọc chương chưa có MP3.
import { createPlayer } from "./voice-player.js";
import { setupMediaSession } from "./voice-media.js";
import { setupFollow } from "./follow-reading.js";
import { voicesFor, isVieneuVoice, SPEED_MIN, SPEED_MAX, SPEED_PRESETS, isSpeed, stepSpeed, speedLabel, timeLeftText, PITCH_MIN, PITCH_MAX, isPitch, canPitch, pitchLabel } from "./voice-helpers.js";

const $ = (id) => document.getElementById(id);

// info = sách (slug, lang...), host = trang đọc (xem js/voice-player.js),
// hooks = { onPosition(force), onPlaying(playing), onAzureChars(n) } (không bắt buộc).
// vieneu = { source, voices: [{ id, label }] } giọng VieNeu của cuốn này (không bắt buộc).
export function setupVoice(info, host, hooks = {}, vieneu = null) {
  let voiceKey = "";
  let ttsKey = "";
  const select = $("pl-voice");
  // Điền danh sách giọng của một ngôn ngữ (giọng VieNeu của cuốn này đứng đầu, nếu có).
  // Trả về { chosen, fallback }: giọng được chọn (đã nhớ, hoặc giọng thường đầu tiên) + giọng thường dự phòng.
  function fillVoices(lang) {
    const voices = voicesFor(lang);
    const extra = vieneu?.voices ?? [];
    voiceKey = `dang-doc:voice:${voices[0].lang}`;
    ttsKey = `dang-doc:voice-tts:${voices[0].lang}`;
    const saved = localStorage.getItem(voiceKey);
    const isTts = (id) => voices.some((v) => v.id === id);
    const fallback = isTts(saved) ? saved : isTts(localStorage.getItem(ttsKey)) ? localStorage.getItem(ttsKey) : voices[0].id;
    const chosen = isTts(saved) || extra.some((v) => v.id === saved) ? saved : fallback;
    select.replaceChildren();
    for (const v of [...extra, ...voices]) select.add(new Option(v.label, v.id, false, v.id === chosen));
    return { chosen, fallback };
  }
  const { chosen: voice, fallback } = fillVoices(info.lang);
  const savedRate = Number(localStorage.getItem("dang-doc:speed"));
  const rate = isSpeed(savedRate) ? savedRate : 1;
  let paras = []; // các đoạn của chương đang hiện (để tính tiến độ)
  let current = 0;
  let shownChapter = null; // chương đang hiện (null = chưa hiện chương nào)
  let wasPlaying = false;
  let media = null; // màn hình khóa (tạo sau trình phát)
  let follow = null; // trang đi theo giọng đọc (tạo sau trình phát)

  // Hiện tốc độ r trên nút, trong ô chọn, và đánh dấu nút nhanh trùng với nó
  function showSpeed(r) {
    $("pl-speed").textContent = speedLabel(r);
    $("pl-speed-now").textContent = speedLabel(r);
    $("pl-slower").disabled = r <= SPEED_MIN;
    $("pl-faster").disabled = r >= SPEED_MAX;
    for (const b of $("pl-presets").children) b.setAttribute("aria-pressed", String(Number(b.dataset.rate) === r));
  }

  // Tiến độ: "Đoạn x / y", thanh màu vàng, thời gian còn lại ước chừng
  // Giọng VieNeu đọc sẵn: thanh và số phút theo giây thật của MP3 (player.clock()).
  function showProgress() {
    const total = paras.length;
    const i = Math.min(current, Math.max(total - 1, 0));
    const rate = player.state().rate;
    const real = player.clock();
    $("pl-pos").textContent = total ? `Đoạn ${i + 1} / ${total}` : "";
    const share = real ? real.position / real.duration : total ? (i + 1) / total : 0;
    $("pl-bar").style.width = `${Math.round(share * 100)}%`;
    const chars = paras.slice(i).reduce((sum, p) => sum + p.text.length, 0);
    const seconds = real ? (real.duration - real.position) / rate : chars / 15 / rate; // ~15 ký tự mỗi giây (như minutesLeft)
    $("pl-left").textContent = total ? timeLeftText(seconds, Boolean(real)) : "";
  }

  // Tô sáng đoạn i (-1 = tên chương), làm nhạt các đoạn đã nghe, báo cho phần "đi theo" để trang trượt theo.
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
    follow?.paraChanged(target, i < 0 ? 0 : paras[i]?.text.length ?? 0);
    showProgress();
  }

  // Cao độ đã nhớ của một giọng (chưa chỉnh -> 0)
  function pitchOf(id) {
    const p = Number(localStorage.getItem(`dang-doc:pitch:${id}`) ?? 0);
    return isPitch(p) ? p : 0;
  }
  // Hàng "Giọng cao / trầm": chỉ hiện khi giọng đang chọn đổi được cao độ
  function showPitch() {
    const id = player.state().voice;
    const p = pitchOf(id);
    $("pl-pitch").hidden = !canPitch(id);
    $("pl-pitch-now").textContent = pitchLabel(p);
    $("pl-lower").disabled = p <= PITCH_MIN;
    $("pl-higher").disabled = p >= PITCH_MAX;
  }
  function stepPitch(dir) {
    const id = player.state().voice;
    const p = Math.min(PITCH_MAX, Math.max(PITCH_MIN, pitchOf(id) + dir));
    if (p) localStorage.setItem(`dang-doc:pitch:${id}`, String(p));
    else localStorage.removeItem(`dang-doc:pitch:${id}`);
    showPitch();
    player.pitchChanged(); // đang nghe: đọc lại từ đoạn hiện tại với cao độ mới
  }

  const player = createPlayer({
    audio: $("pl-audio"),
    host,
    voice,
    fallback,
    vieneu: vieneu?.source ?? null,
    rate,
    pitchOf,
    events: {
      onPara(i) {
        highlight(i);
        media?.position(current, player.state().rate);
        if (player.state().playing) hooks.onPosition?.(false);
      },
      onState({ playing, loading }) {
        media?.state(playing);
        if (playing !== wasPlaying) {
          wasPlaying = playing;
          hooks.onPlaying?.(playing);
          if (!playing) hooks.onPosition?.(true); // vừa dừng: nhớ chỗ ngay
        }
        $("player").classList.toggle("playing", playing);
        if (playing && !loading) $("chapter").classList.add("listening"); // từ lúc thật sự có tiếng: hiện đoạn đang nghe
        $("player").classList.toggle("loading", loading && playing);
        $("pl-play").setAttribute("aria-label", playing ? "Tạm dừng" : "Phát");
        follow?.stateChanged(playing, loading);
      },
      onMessage(text) {
        $("pl-msg").textContent = text;
      },
      onAzureChars: (n) => hooks.onAzureChars?.(n),
    },
  });

  media = setupMediaSession({ info, host, player, paras: () => paras });
  follow = setupFollow(player);
  // MP3 VieNeu vừa bắt đầu phát / vừa tua: cập nhật thanh tiến độ (trang + màn hình khóa) theo giây thật
  for (const type of ["playing", "seeked"]) {
    $("pl-audio").addEventListener(type, () => {
      if (!player.clock()) return;
      showProgress();
      media.position(current, player.state().rate);
    });
  }

  // Nút
  $("pl-play").addEventListener("click", () => player.toggle());
  $("pl-back").addEventListener("click", () => player.skip(-15));
  $("pl-fwd").addEventListener("click", () => player.skip(15));
  $("pl-prev").addEventListener("click", () => host.showChapter(player.state().chapter - 1, true));
  $("pl-next").addEventListener("click", () => host.showChapter(player.state().chapter + 1, true));
  // Tốc độ: bấm nút mở ô nhỏ có − / + (mỗi bước 0.05) và các nút nhanh; chạm ra ngoài hoặc Esc để đóng.
  const speedBox = $("pl-speed-box");
  function setSpeed(r) {
    player.setRate(r);
    localStorage.setItem("dang-doc:speed", String(r));
    showSpeed(r);
    showProgress();
    media.position(current, r);
  }
  function openSpeed(open) {
    speedBox.hidden = !open;
    $("pl-speed").setAttribute("aria-expanded", String(open));
  }
  for (const p of SPEED_PRESETS) {
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.rate = String(p);
    b.textContent = speedLabel(p);
    b.addEventListener("click", () => setSpeed(p));
    $("pl-presets").append(b);
  }
  showSpeed(rate);
  showPitch();
  $("pl-lower").addEventListener("click", () => stepPitch(-1));
  $("pl-higher").addEventListener("click", () => stepPitch(1));
  $("pl-speed").addEventListener("click", () => openSpeed(speedBox.hidden));
  $("pl-slower").addEventListener("click", () => setSpeed(stepSpeed(player.state().rate, -1)));
  $("pl-faster").addEventListener("click", () => setSpeed(stepSpeed(player.state().rate, 1)));
  document.addEventListener("pointerdown", (e) => {
    if (!speedBox.hidden && !e.target.closest(".pl-speed-wrap")) openSpeed(false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !speedBox.hidden) { openSpeed(false); $("pl-speed").focus(); }
  });
  select.addEventListener("change", () => {
    localStorage.setItem(voiceKey, select.value);
    if (!isVieneuVoice(select.value)) localStorage.setItem(ttsKey, select.value); // giọng dự phòng cho chương chưa có MP3
    player.setVoice(select.value);
    showPitch();
  });
  // "Chương": mở mục lục và cuộn tới chương đang nghe
  $("pl-chapters").addEventListener("click", () => {
    const toc = $("toc");
    const list = $("chapter-list");
    toc.open = true;
    // Máy tính: mục lục dính sẵn bên trái, cuộn cả trang chỉ làm chữ trượt đi -> chỉ cuộn trang trên điện thoại
    if (matchMedia("(max-width: 760px)").matches) toc.scrollIntoView({ behavior: "smooth", block: "start" });
    // Cuộn riêng danh sách chương (không cuộn trang) để chương đang đọc nằm giữa khung
    const item = list.querySelector('[aria-current="true"]');
    if (item) {
      const gap = item.getBoundingClientRect().top - list.getBoundingClientRect().top;
      list.scrollTo({ top: list.scrollTop + gap - (list.clientHeight - item.offsetHeight) / 2, behavior: "smooth" });
      item.focus({ preventScroll: true });
    }
    // Khung mục lục sáng lên một chút cho dễ thấy
    toc.classList.remove("toc-flash");
    void toc.offsetWidth; // để bấm lần nữa vẫn sáng lại
    toc.classList.add("toc-flash");
  });

  // Bấm vào một đoạn: nghe từ đó (trừ khi đang bôi đen chữ, hoặc bấm vào câu đã tô: câu đó mở thẻ highlight)
  $("chapter-text").addEventListener("click", (e) => {
    const para = e.target.closest(".para");
    if (!para || e.target.closest(".mk") || !getSelection().isCollapsed) return;
    follow.attach();
    player.playFrom(Number(para.dataset.i));
  });

  return {
    player,
    // Sách vừa được đổi ngôn ngữ: đổi danh sách giọng và đọc tiếp bằng giọng mới.
    setLanguage(lang) {
      const { chosen, fallback } = fillVoices(lang);
      player.setVoice(chosen, fallback);
      showPitch();
    },
    // Giọng VieNeu của cuốn này vừa bị xóa ("Xóa giọng đọc", DECISIONS 42): bỏ khỏi danh sách;
    // đang chọn giọng VieNeu thì đọc tiếp bằng giọng thường gần nhất.
    dropVieneu() {
      if (vieneu) vieneu.voices = [];
      const wasVieneu = isVieneuVoice(player.state().voice);
      const { chosen, fallback } = fillVoices(info.lang);
      if (wasVieneu) {
        localStorage.setItem(voiceKey, chosen);
        player.setVoice(chosen, fallback);
        showPitch();
      }
    },
    // Trang vừa hiện chương i với các đoạn `list`.
    chapterShown(i, list) {
      paras = list;
      $("pl-prev").disabled = i === 0;
      $("pl-next").disabled = i >= host.chapterCount() - 1;
      player.chapterShown(i);
      highlight(player.state().chapter === i ? player.state().para : 0);
      media.chapter(i);
      media.position(current, player.state().rate);
      if (shownChapter !== null && shownChapter !== i) hooks.onPosition?.(true); // đổi chương: nhớ ngay
      shownChapter = i;
    },
  };
}
