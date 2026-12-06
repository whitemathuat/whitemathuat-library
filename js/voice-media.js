// Điều khiển trên màn hình khóa / thanh thông báo (bước C), qua "Media Session" của trình duyệt
// (Chrome Android, Safari iPhone): tên chương, tên sách, tác giả, ảnh bìa; nút phát/dừng,
// lùi/tới 15 giây, chương trước/sau, kéo thanh tiến độ (ước chừng theo số chữ của chương).
// Trình duyệt không có Media Session thì mọi hàm ở đây không làm gì.
//
// Giới hạn đã biết: iPhone thường chỉ hiện MỘT cặp nút hai bên (lùi/tới 15 giây, không có nút chương);
// thanh tiến độ là ước chừng (giọng đọc thật nhanh/chậm hơn một chút). Riêng giọng VieNeu đọc sẵn
// (DECISIONS 41) có MP3 cả chương: thanh dùng giây thật (player.clock()) và kéo thanh = tua đúng chỗ.
import { chapterClock, paraAtSecond } from "./position-helpers.js";

// info = sách (title, author, slug, cover); host = trang đọc; player = js/voice-player.js;
// paras() = các đoạn của chương đang hiện.
export function setupMediaSession({ info, host, player, paras }) {
  const ms = typeof navigator !== "undefined" ? navigator.mediaSession : null;
  if (!ms || typeof MediaMetadata === "undefined") return { chapter() {}, state() {}, position() {} };

  const art = info.cover ? new URL(`${info.slug}/${info.cover}`, location.href).href : new URL("../assets/icon.png", location.href).href;
  const set = (action, fn) => {
    try {
      ms.setActionHandler(action, fn);
    } catch {
      // trình duyệt này không có nút đó
    }
  };

  set("play", () => player.play());
  set("pause", () => player.pause());
  set("stop", () => player.pause());
  set("seekbackward", (d) => player.skip(-(d?.seekOffset || 15)));
  set("seekforward", (d) => player.skip(d?.seekOffset || 15));
  // Kéo thanh tiến độ tới giây nào -> nghe từ đoạn ở đó (đang dừng thì chỉ đặt sẵn chỗ)
  set("seekto", (d) => {
    if (player.seekTo?.(d?.seekTime ?? 0)) return; // MP3 VieNeu: tua đúng giây
    const i = paraAtSecond(paras(), d?.seekTime ?? 0);
    if (player.state().playing) player.playFrom(i);
    else player.cue(i);
  });

  return {
    // Chương i vừa hiện: đổi tên trên màn hình khóa, bật/tắt nút chương trước/sau.
    chapter(i) {
      ms.metadata = new MediaMetadata({
        title: host.chapterTitle(i) || `Chương ${i + 1}`,
        artist: info.author || "",
        album: info.title,
        artwork: [{ src: art }],
      });
      set("previoustrack", i > 0 ? () => host.showChapter(player.state().chapter - 1, false) : null);
      set("nexttrack", i + 1 < host.chapterCount() ? () => host.showChapter(player.state().chapter + 1, false) : null);
    },
    state(playing) {
      ms.playbackState = playing ? "playing" : "paused";
    },
    // Vị trí trên thanh tiến độ: đầu đoạn đang nghe (trình duyệt tự chạy tiếp theo tốc độ).
    position(para, rate) {
      if (!ms.setPositionState) return;
      const list = paras();
      try {
        const real = player.clock?.(); // MP3 VieNeu: độ dài và giây thật
        if (real) return ms.setPositionState({ ...real, playbackRate: rate });
        if (!list.length) return ms.setPositionState();
        const { duration, position } = chapterClock(list, para);
        ms.setPositionState({ duration, position, playbackRate: rate });
      } catch {
        // số không hợp lệ: bỏ qua, không ảnh hưởng tới việc nghe
      }
    },
  };
}
