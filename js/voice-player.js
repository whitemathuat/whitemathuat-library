// Bộ phát giọng đọc của trang đọc (bước B). Không vẽ giao diện: js/voice-ui.js nối nó với các nút.
//
// Cách chạy: chương được chia thành các khúc (js/voice-helpers.js makeChunks), mỗi khúc là một file MP3
// lấy từ /api/voice. Chỉ có MỘT thẻ <audio>, đổi src liên tục từ khúc này sang khúc sau
// (cần để nghe khi khóa màn hình). Luôn tải trước 2 khúc kế tiếp (gần cuối chương thì cả khúc đầu
// chương sau), để máy đang khóa không phải chờ mạng ở chỗ nối. File MP3 nằm trong bộ nhớ (object URL)
// và được bỏ khi không cần.
// Khóa màn hình (bước C): chuyển khúc / chuyển chương chỉ dựa vào sự kiện "ended" của <audio>
// (không dùng hẹn giờ, không dựa vào cuộn trang). Nếu khúc sau chưa tải xong, <audio> phát tiếng
// im lặng lặp lại ("cầu nối") cho tới khi có, vì iPhone có thể không cho phát tiếp khi <audio> đứng yên.
//
// host = trang đọc, cho biết:
//   host.chapterCount(), host.chapterTitle(i), host.paragraphs(i) -> Promise<[{ text, heading }]>,
//   host.showChapter(i) -> hiện chương i trên trang (trang sẽ gọi lại player.chapterShown(i)).
// events: onPara(i) đoạn đang đọc (-1 = tên chương), onState({ playing, loading }), onMessage(text),
//   onAzureChars(n) (không bắt buộc) = vừa tải về một khúc giọng Azure dài n ký tự (để ước tính lượt dùng).
// Dự phòng (bước D): giọng Azure tiếng Việt báo "hết lượt" (quota) hai lần -> tự đổi sang giọng Google
// cùng giới (js/voice-helpers.js backupVoices), đọc tiếp đúng khúc đó, hiện một dòng nhắc nhỏ.
// Giọng người dùng chọn vẫn giữ nguyên (state().voice), lần sau mở trang lại thử Azure trước.
// Giọng VieNeu "đọc sẵn" (DECISIONS 41, mã "vieneu:<giọng>"): cách lấy tiếng thứ hai. Chương đã có MP3
// (vieneu.chapter(...) trả { url, starts, duration }) = MỘT "khúc" dài cả chương, phát thẳng từ /api/giong
// (không tải về trước, không đếm lượt Azure/Google); đoạn đang đọc = starts (giây thật), bấm đoạn = tua.
// Chương chưa có MP3 -> đọc chương đó bằng giọng dự phòng (fallback = giọng thường người dùng chọn gần nhất)
// như mọi giọng khác, kèm một dòng nhắc; tới chương có MP3 thì tự quay lại MP3.
import { makeChunks, paraAtTime, silentMp3, findVoice, backupVoices, isVieneuVoice, shortVoiceName, canPitch } from "./voice-helpers.js";
import { paraAtSecond } from "./vieneu-helpers.js";
import { azureChars } from "./azure-usage.js";

export class VoiceError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

// Hỏi máy chủ đọc một khúc chữ -> object URL của file MP3. pitch = cao độ (0 = giọng gốc).
export async function fetchVoice(text, voice, pitch = 0) {
  let res;
  try {
    res = await fetch("../api/voice", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(pitch ? { text, voice, pitch } : { text, voice }) });
  } catch {
    throw new VoiceError("network", "Không kết nối được máy đọc. Kiểm tra mạng rồi bấm phát lại.");
  }
  if (!res.ok) {
    const reply = await res.json().catch(() => ({}));
    throw new VoiceError(reply.code ?? "azure", reply.message ?? `Máy đọc trả lỗi ${res.status}`);
  }
  return URL.createObjectURL(await res.blob());
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// sleep = hàm chờ (bài kiểm tra thay bằng chờ ngắn cho nhanh).
// vieneu = js/vieneu-source.js (không có -> không có giọng VieNeu); fallback = giọng thường dùng khi chương chưa có MP3.
// pitchOf(voice) = cao độ đã nhớ của một giọng (không có -> 0).
export function createPlayer({ audio, host, events, voice, rate = 1, pitchOf = () => 0, fetchAudio = fetchVoice, sleep = wait, vieneu = null, fallback = null }) {
  const st = {
    chapter: 0, // chương đang nghe (đếm từ 0)
    para: 0, // đoạn đang nghe (data-i); bước C lưu cặp (chapter, para) để nghe tiếp trên máy khác
    chunks: [], // các khúc của lần nghe hiện tại
    k: -1, // khúc đang phát (hoặc đang tải)
    inAudio: null, // khúc đã nằm trong <audio> (null = chưa có, hoặc chỉ là tiếng im lặng mở khóa)
    voice, // giọng người dùng chọn
    backup: null, // giọng Google đang thay cho giọng Azure hết lượt (null = không)
    fallback: fallback ?? (isVieneuVoice(voice) ? "vi-VN-HoaiMyNeural" : voice), // giọng thường gần nhất (đọc chương chưa có MP3 VieNeu)
    note: "", // dòng nhắc của chương đang nghe ("Chương này chưa có giọng VieNeu…")
    rate,
    want: false, // người dùng muốn đang phát
    loading: false,
    token: 0, // tăng mỗi lần đổi khúc: bỏ qua kết quả tải về muộn của lần trước
    startPara: null, // đoạn sẽ nghe khi trang hiện xong chương được chọn (goTo)
  };
  const AHEAD = 2; // số khúc tải trước (giọng Azure: miễn phí theo lượt, tải sớm cho liền mạch)
  // Giọng Google tính tiền theo từng chữ đã đọc, kể cả khúc tải trước mà không nghe tới.
  // Nên chỉ tải trước 1 khúc, và chỉ khi khúc đang nghe còn khoảng GOOGLE_LEAD giây.
  const GOOGLE_LEAD = 30;
  let waitPrefetch = false; // đang chờ tới gần cuối khúc mới tải trước (giọng Google)
  const isGoogle = () => findVoice(activeVoice())?.provider === "google";
  const cache = new Map(); // "giọng\nchữ" -> Promise<object URL>
  const ready = new Set(); // các khúc đã tải xong (chuyển sang không phải chờ mạng)
  const silent = URL.createObjectURL(new Blob([silentMp3(4)], { type: "audio/mpeg" }));
  let unlocked = false;
  let selfPauses = 0; // số lần chính bộ phát tạm dừng (để không hiểu nhầm là người dùng bấm dừng)

  // Dừng tiếng do bộ phát tự làm (đổi chương, đổi giọng).
  function hush() {
    if (!audio.paused) selfPauses++;
    audio.pause();
  }

  const ttsVoice = () => (isVieneuVoice(st.voice) ? st.fallback : st.voice); // giọng đọc trực tiếp (Azure/Google)
  const activeVoice = () => st.backup ?? ttsVoice(); // giọng thật sự đang đọc
  // Chương i đã có MP3 VieNeu chưa (chỉ khi đang chọn giọng VieNeu) -> { url, starts, duration } hoặc null
  async function mp3Chapter(i, paras) {
    if (!vieneu || !isVieneuVoice(st.voice) || i >= host.chapterCount()) return null;
    try {
      return await vieneu.chapter(st.voice, i, host.chapterTitle(i), paras ?? (await host.paragraphs(i)));
    } catch {
      return null;
    }
  }
  const fallbackNote = () => `Chương này chưa có giọng VieNeu, đang đọc bằng ${shortVoiceName(ttsVoice())}.`;
  const pitchNow = () => (canPitch(activeVoice()) ? pitchOf(activeVoice()) : 0); // cao độ của giọng đang đọc
  const keyOf = (chunk) => `${activeVoice()}\n${pitchNow()}\n${chunk.text}`;
  // Dòng nhắc khi đang đọc bằng giọng dự phòng, ví dụ "… bằng giọng Aoede của Google."
  const backupNote = () => `Azure hết lượt, đang đọc bằng giọng ${findVoice(st.backup).label.split(" · ")[0]} của Google.`;
  let googleQueue = Promise.resolve(); // hỏi Google lần lượt từng khúc (để máy chủ đếm chữ không bị lẫn)
  const setState = (patch) => {
    Object.assign(st, patch);
    events.onState({ playing: st.want, loading: st.loading });
  };
  const setPara = (i) => {
    if (i === st.para && i !== -1) return;
    st.para = Math.max(i, 0);
    events.onPara(i);
  };

  // Lấy file MP3 của một khúc (dùng lại nếu đã tải / đang tải).
  function audioUrl(chunk) {
    if (chunk.mp3) return Promise.resolve(chunk.mp3.url); // MP3 VieNeu: phát thẳng từ máy chủ (có Range để tua)
    const key = keyOf(chunk);
    if (!cache.has(key)) {
      const voice = activeVoice();
      const pitch = pitchNow();
      let p;
      if (findVoice(voice)?.provider === "google") {
        // Giọng Google: chờ khúc trước xong mới hỏi khúc sau. Máy chủ đọc sổ đếm rồi ghi lại;
        // hai lần hỏi cùng lúc có thể cùng đọc một con số và đếm thiếu.
        p = googleQueue.then(() => fetchAudio(chunk.text, voice, pitch));
        googleQueue = p.catch(() => {});
      } else p = fetchAudio(chunk.text, voice, pitch);
      cache.set(key, p);
      p.then(() => {
        if (cache.get(key) === p) ready.add(key);
        // Azure đã đọc xong khúc này (kể cả khúc tải trước): báo số ký tự để ước tính lượt đã dùng (bước D).
        // Giọng Google không báo ở đây: máy chủ đã đếm chính xác.
        if (findVoice(voice)?.provider === "azure") events.onAzureChars?.(azureChars(chunk.text));
      }, () => cache.delete(key));
    }
    return cache.get(key);
  }

  // Bỏ các file không còn cần (giữ khúc đang nghe, khúc trước và khúc tải trước).
  function prune(keepChunks) {
    const keep = new Set(keepChunks.filter(Boolean).map(keyOf));
    for (const [key, p] of cache) {
      if (keep.has(key)) continue;
      cache.delete(key);
      ready.delete(key);
      p.then((url) => URL.revokeObjectURL(url), () => {});
    }
  }

  // Khúc đầu của chương sau (để tải trước), hoặc null.
  async function firstChunkOf(i) {
    if (i >= host.chapterCount()) return null;
    if (await mp3Chapter(i)) return null; // chương sau có MP3 VieNeu: không tốn lượt đọc trước
    const chunks = makeChunks(await host.paragraphs(i), { title: host.chapterTitle(i) });
    return chunks[0] ?? null;
  }

  // Tải trước AHEAD khúc kế tiếp (thêm khúc đầu chương sau nếu chương sắp hết) và dọn bộ nhớ.
  async function prefetch() {
    const { chunks, k, chapter } = st;
    const ahead = isGoogle() ? 1 : AHEAD;
    const next = chunks.slice(k + 1, k + 1 + ahead);
    if (next.length < ahead) {
      const first = await firstChunkOf(chapter + 1).catch(() => null);
      if (first) next.push(first);
    }
    if (st.chunks !== chunks || st.k !== k) return; // đã sang khúc khác
    prune([chunks[k - 1], chunks[k], ...next]);
    for (const c of next) audioUrl(c).catch(() => {}); // lỗi sẽ báo khi thật sự tới khúc đó
  }

  // Cầu nối: tiếng im lặng lặp lại trong lúc chờ khúc sau (giữ <audio> đang chạy khi khóa màn hình).
  function bridge() {
    st.inAudio = null;
    audio.loop = true;
    audio.src = silent;
    audio.play().catch(() => {});
  }
  const bridging = () => audio.loop && audio.src === silent;

  // Đợi thẻ <audio> biết độ dài khúc (để tua tới giây nào đó).
  const metadata = () => (audio.readyState >= 1 ? Promise.resolve() : new Promise((r) => audio.addEventListener("loadedmetadata", r, { once: true })));

  // Hết lượt (429): có thể chỉ vì gọi dồn dập (Azure miễn phí ~20 lần/phút) -> thử lại một lần.
  // Giọng Azure có giọng Google dự phòng (sách tiếng Việt): thử lại sau 3 giây, vẫn hết lượt -> đổi sang Google.
  // Giọng khác: thử lại sau 8 giây như trước. Giọng Google tự chọn mà từ chối (đã tới 90%): báo luôn.
  async function urlWithRetry(chunk, token) {
    try {
      return await audioUrl(chunk);
    } catch (e) {
      if (e.code !== "quota" || token !== st.token) throw e;
      const backups = backupVoices(ttsVoice());
      // Đang dùng giọng dự phòng mà nó cũng tới 90% -> thử giọng dự phòng kế tiếp (Chirp -> WaveNet)
      if (st.backup) return useBackup(chunk, token, backups.slice(backups.indexOf(st.backup) + 1), e);
      if (findVoice(ttsVoice())?.provider === "google") throw e;
      events.onMessage("Máy đọc đang bận, thử lại sau vài giây…");
      await sleep(backups.length ? 3000 : 8000);
      if (token !== st.token) throw e;
      try {
        return await audioUrl(chunk);
      } catch (again) {
        if (again.code !== "quota" || token !== st.token) throw again;
        return useBackup(chunk, token, backups, again);
      }
    }
  }

  // Đọc khúc bằng lần lượt các giọng Google dự phòng; không giọng nào được -> báo lời của giọng cuối, bỏ dự phòng.
  async function useBackup(chunk, token, list, err) {
    for (const id of list) {
      st.backup = id;
      events.onMessage(backupNote());
      try {
        return await audioUrl(chunk);
      } catch (e) {
        err = e;
        if (token !== st.token || e.code !== "quota") break;
      }
    }
    st.backup = null; // lần phát sau lại thử giọng Azure trước
    throw err;
  }

  // Cho khúc k vào <audio> và phát. at = giây bắt đầu; fromEnd = lùi bao nhiêu giây tính từ cuối khúc.
  async function playChunk(k, { at = 0, fromEnd = null } = {}) {
    const token = ++st.token;
    const chunk = st.chunks[k];
    st.k = k;
    waitPrefetch = false;
    setPara(chunk.parts[0].i);
    setState({ loading: true });
    let url;
    try {
      url = await urlWithRetry(chunk, token);
    } catch (e) {
      if (token !== st.token) return;
      hush();
      setState({ want: false, loading: false });
      events.onMessage(e.message);
      return;
    }
    if (token !== st.token) return;
    events.onMessage(st.backup ? backupNote() : st.note);
    audio.loop = false;
    audio.src = url;
    st.inAudio = chunk;
    audio.defaultPlaybackRate = st.rate; // đổi src làm tốc độ về mặc định -> đặt lại
    audio.playbackRate = st.rate;
    if (at > 0 || fromEnd != null) {
      await metadata();
      if (token !== st.token) return;
      audio.currentTime = fromEnd != null ? Math.max(0, audio.duration - fromEnd) : Math.min(at, audio.duration);
    }
    setState({ loading: false });
    if (st.want) await audio.play().catch(() => setState({ want: false }));
    if (token !== st.token) return;
    if (chunk.mp3) {
      prune([]); // bỏ các khúc giọng thường của chương trước
      mp3Chapter(st.chapter + 1).catch(() => {}); // tính sẵn dấu vân tay chương sau: sang chương nhanh hơn
    } else if (isGoogle()) waitPrefetch = true; // tải trước khi gần hết khúc (xem "timeupdate")
    else prefetch();
  }

  // Bắt đầu nghe chương hiện tại từ đoạn `from`.
  async function start(from) {
    const chapter = st.chapter;
    const token = ++st.token;
    const paras = await host.paragraphs(chapter);
    if (token !== st.token || chapter !== st.chapter) return;
    st.note = "";
    if (isVieneuVoice(st.voice)) {
      const mp3 = await mp3Chapter(chapter, paras);
      if (token !== st.token || chapter !== st.chapter) return;
      if (mp3) return startMp3(mp3, from);
    }
    st.chunks = makeChunks(paras, { from, title: from === 0 ? host.chapterTitle(chapter) : "" });
    st.k = -1;
    st.inAudio = null;
    if (!st.chunks.length) return finishChapter(); // chương không có chữ (chỉ có hình)
    if (isVieneuVoice(st.voice)) st.note = fallbackNote();
    playChunk(0);
  }

  // Giây bắt đầu đoạn `from` trong MP3 (đoạn 0 = từ đầu file, kể cả tên chương)
  const mp3At = (mp3, from) => (from > 0 ? mp3.starts[Math.min(from, mp3.starts.length - 1)] ?? 0 : 0);
  // Đoạn ứng với giây t (-1 = còn đang đọc tên chương, trước đoạn 0)
  const mp3Para = (mp3, t) => (mp3.starts.length && t < mp3.starts[0] ? -1 : paraAtSecond(mp3.starts, t));

  // Nghe MP3 VieNeu của chương hiện tại từ đoạn `from`. Đúng file đó đang nằm trong <audio> -> chỉ tua.
  function startMp3(mp3, from) {
    const at = mp3At(mp3, from);
    if (current() && st.inAudio.mp3?.url === mp3.url) {
      events.onMessage(st.backup ? backupNote() : "");
      audio.currentTime = at;
      setPara(mp3Para(mp3, at));
      setState({ loading: false });
      if (st.want) audio.play().catch(() => setState({ want: false }));
      return;
    }
    st.chunks = [{ mp3, text: "", parts: [{ i: from === 0 && mp3.starts[0] > 0 ? -1 : from }] }];
    st.k = -1;
    st.inAudio = null;
    playChunk(0, { at });
  }

  // Hết chương: sang chương sau (trang hiện chương mới rồi gọi chapterShown -> nghe tiếp).
  function finishChapter() {
    if (st.chapter + 1 < host.chapterCount()) {
      host.showChapter(st.chapter + 1);
    } else {
      hush(); // tắt tiếng im lặng của cầu nối
      audio.loop = false;
      setState({ want: false, loading: false });
      events.onMessage("Đã nghe hết sách.");
    }
  }

  // iPhone chỉ cho phát tiếng khi người dùng vừa bấm: phát ngay một đoạn im lặng trong lúc bấm,
  // sau đó thẻ <audio> được phép phát tiếp các khúc thật.
  function unlock() {
    if (unlocked) return;
    unlocked = true;
    audio.loop = false;
    audio.src = silent;
    audio.play().catch(() => {});
  }

  // Khúc thật trong <audio> đúng là khúc đang nghe (không phải tiếng im lặng, không phải khúc cũ)
  const current = () => st.inAudio !== null && st.inAudio === st.chunks[st.k];
  // Đang phát MP3 VieNeu: { duration, position } thật của chương (thanh tiến độ, màn hình khóa); không thì null.
  function clock() {
    if (!current() || !st.inAudio.mp3 || !(audio.duration > 0)) return null;
    return { duration: audio.duration, position: Math.min(audio.currentTime, audio.duration) };
  }

  // Hết một khúc: sang khúc sau ngay trong sự kiện này (máy khóa màn hình vẫn chạy được).
  audio.addEventListener("ended", () => {
    if (!st.want || !current()) return;
    const next = st.chunks[st.k + 1];
    if (!next || !ready.has(keyOf(next))) bridge(); // chưa tải xong, hoặc sang chương sau: giữ tiếng im lặng
    if (next) playChunk(st.k + 1);
    else finishChapter();
  });
  audio.addEventListener("timeupdate", () => {
    if (!current() || st.loading || !audio.duration) return;
    if (st.inAudio.mp3) return setPara(mp3Para(st.inAudio.mp3, audio.currentTime)); // giây thật của từng đoạn
    setPara(paraAtTime(st.inAudio, audio.currentTime, audio.duration));
    // Giọng Google: còn khoảng GOOGLE_LEAD giây nghe thật (tính cả tốc độ) mới tải khúc sau
    if (waitPrefetch && st.want && (audio.duration - audio.currentTime) / st.rate <= GOOGLE_LEAD) {
      waitPrefetch = false;
      prefetch();
    }
  });
  audio.addEventListener("pause", () => {
    // Tạm dừng từ ngoài (tai nghe, cuộc gọi...): nút trên trang đổi theo
    // Cuộc gọi đến cũng làm <audio> dừng: gọi xong, bấm phát (trên trang hoặc màn hình khóa) là nghe tiếp.
    if (selfPauses > 0) return void selfPauses--;
    if (!st.want || audio.ended) return;
    if (bridging()) {
      st.token++; // đang chờ khúc sau mà bị dừng: bỏ luôn khúc đang tải
      setState({ want: false, loading: false });
    } else if (!st.loading) setState({ want: false });
  });
  audio.addEventListener("play", () => {
    if (!st.want && current()) setState({ want: true });
  });

  function toggle() {
    if (st.want) {
      st.token++; // bỏ khúc đang tải dở
      audio.pause();
      setState({ want: false, loading: false });
      return;
    }
    unlock();
    setState({ want: true });
    if (current() && !audio.ended) audio.play().catch(() => setState({ want: false }));
    else start(st.para);
  }

  // Đặt sẵn chỗ nghe (đoạn i của chương đang hiện) mà không phát: bấm phát sẽ đọc từ đó.
  function cue(i) {
    if (st.want) return;
    st.token++;
    st.chunks = [];
    st.k = -1;
    st.inAudio = null;
    setPara(i);
  }

  return {
    state: () => ({ chapter: st.chapter, para: st.para, playing: st.want, voice: st.voice, rate: st.rate }),
    toggle,
    cue,
    play: () => st.want || toggle(),
    pause: () => st.want && toggle(),

    // Tới chương `chapter`, đoạn `para` (nút "Nghe tiếp"); play = phát luôn.
    goTo(chapter, para, play) {
      if (play) {
        unlock();
        setState({ want: true });
      }
      if (chapter === st.chapter) {
        if (play) {
          setPara(para);
          start(para);
        } else cue(para);
        return;
      }
      st.startPara = para;
      host.showChapter(chapter, true);
    },

    // Nghe từ đoạn i của chương đang hiện (bấm vào một đoạn).
    playFrom(i) {
      unlock();
      setPara(i); // nhớ ngay: lỡ bấm dừng trong lúc tải, bấm phát lại vẫn đọc từ đoạn này
      setState({ want: true });
      start(i);
    },

    // Lùi/tới n giây; qua đầu/cuối khúc thì sang khúc trước/sau.
    skip(seconds) {
      if (!current() || st.loading || !audio.duration) return;
      const t = audio.currentTime + seconds;
      if (t < 0 && st.k > 0) playChunk(st.k - 1, { fromEnd: -t });
      else if (t >= audio.duration && st.k + 1 < st.chunks.length) playChunk(st.k + 1, { at: t - audio.duration });
      else audio.currentTime = Math.min(Math.max(t, 0), audio.duration - 0.05);
    },

    setRate(rate) {
      st.rate = rate;
      audio.defaultPlaybackRate = rate;
      audio.playbackRate = rate;
    },

    // Đang phát MP3 VieNeu: { duration, position } thật của chương (thanh tiến độ, màn hình khóa); không thì null.
    clock,

    // Kéo thanh màn hình khóa tới giây `seconds`: chỉ được khi đang có MP3 VieNeu (giây thật) -> true.
    seekTo(seconds) {
      if (!clock()) return false;
      audio.currentTime = Math.min(Math.max(seconds, 0), audio.duration - 0.05);
      setPara(mp3Para(st.inAudio.mp3, audio.currentTime));
      return true;
    },

    // Cao độ của giọng vừa đổi (pitchOf đã trả số mới): bỏ các file cũ, đang nghe thì đọc lại từ đoạn hiện tại.
    // Giọng đang đọc không đổi được cao độ (Chirp, VieNeu) -> không làm gì.
    pitchChanged() {
      if (!canPitch(activeVoice())) return;
      st.token++;
      hush();
      prune([]);
      st.chunks = [];
      st.k = -1;
      st.inAudio = null;
      if (st.want) start(st.para);
    },

    // Đổi giọng: bỏ hết file của giọng cũ; đang nghe thì đọc lại từ đoạn hiện tại.
    // fallback (không bắt buộc) = giọng thường dự phòng mới (đổi ngôn ngữ sách); chọn giọng thường thì nó thành dự phòng.
    setVoice(voice, fallback) {
      st.voice = voice;
      if (fallback) st.fallback = fallback;
      else if (!isVieneuVoice(voice)) st.fallback = voice;
      st.note = "";
      st.backup = null;
      st.token++;
      hush();
      prune([]);
      st.chunks = [];
      st.k = -1;
      st.inAudio = null;
      if (st.want) start(st.para);
    },

    // Trang vừa hiện chương i (mục lục, nút chương, hoặc tự sang chương sau).
    chapterShown(i) {
      const from = st.startPara ?? 0;
      st.startPara = null;
      if (i === st.chapter && st.chunks.length) return;
      const changed = i !== st.chapter;
      st.chapter = i;
      if (!changed) return;
      st.token++;
      if (!bridging()) hush(); // tự sang chương khi khóa màn hình: giữ tiếng im lặng tới khi có khúc mới
      st.chunks = [];
      st.k = -1;
      st.inAudio = null;
      setPara(from);
      if (st.want) start(from);
      else setState({ loading: false });
    },
  };
}
