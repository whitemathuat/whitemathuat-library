// Nhớ chỗ đang nghe của một sách (bước C): luôn trong máy này (localStorage), và trên máy chủ
// (/api/position, kho Cloudflare KV) để máy khác nghe tiếp được. Máy chủ chưa gắn kho (code "setup")
// hoặc mất mạng -> lặng lẽ chỉ nhớ trong máy.
// Ít lần ghi lên máy chủ: chỉ khi chỗ nghe đổi, và lúc đang nghe tối đa 1 lần/phút (js/position-helpers.js).
import { cleanPosition, newerPosition, samePlace, shouldSend, fromOldChapter } from "./position-helpers.js";

export function createPositionSync(slug, { fetchFn = (...a) => fetch(...a), storage = localStorage, now = () => Date.now() } = {}) {
  const key = `dang-doc:pos:${slug}`;
  // Bước A/B chỉ nhớ số chương ở "dang-doc:<slug>" (trừ sách tên "speed": trùng chỗ nhớ tốc độ đọc)
  const oldKey = slug === "speed" ? "dang-doc:-" : `dang-doc:${slug}`;
  let useServer = true;
  let lastSent = null; // chỗ đã có trên máy chủ
  let lastSentAt = 0;

  function readLocal() {
    try {
      const pos = cleanPosition(JSON.parse(storage.getItem(key)), Number.MAX_SAFE_INTEGER); // giờ có thể là giờ máy chủ
      if (pos) return pos;
    } catch {
      // chưa có hoặc hỏng: dùng kiểu cũ
    }
    return fromOldChapter(storage.getItem(oldKey));
  }
  const writeLocal = (pos) => storage.setItem(key, JSON.stringify(pos));

  // Hỏi máy chủ chỗ đã lưu (null nếu chưa có / không hỏi được).
  async function readServer() {
    try {
      const res = await fetchFn(`../api/position?sach=${encodeURIComponent(slug)}`, { cache: "no-store" });
      const reply = await res.json().catch(() => ({}));
      if (reply.code === "setup") useServer = false;
      if (!res.ok || !reply.ok) return null;
      const pos = cleanPosition(reply.position, Number.MAX_SAFE_INTEGER);
      if (pos) {
        lastSent = pos;
        lastSentAt = now();
      }
      return pos;
    } catch {
      return null;
    }
  }

  function send(pos) {
    lastSent = pos;
    lastSentAt = now();
    // keepalive: vẫn gửi xong khi trang đang đóng / bị ẩn
    fetchFn("../api/position", { method: "POST", keepalive: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ slug, ...pos }) })
      .then((res) => res.json())
      .then((reply) => {
        if (reply.code === "setup") useServer = false;
        const saved = cleanPosition(reply.position, Number.MAX_SAFE_INTEGER);
        // Máy chủ ghi giờ của nó: chép lại vào máy này để lần sau so "mới hơn" cho đúng
        if (reply.ok && saved && samePlace(saved, readLocal())) writeLocal(saved);
      })
      .catch(() => {
        if (lastSent === pos) lastSent = null; // lần sau thử gửi lại
      });
  }

  return {
    local: readLocal,
    // Chỗ mới hơn giữa máy này và máy chủ.
    async best() {
      return newerPosition(readLocal(), useServer ? await readServer() : null);
    },
    // Ghi chỗ đang nghe. state = player.state(); force = gửi lên máy chủ ngay (nếu chỗ đã đổi).
    note(state, force = false) {
      const pos = { chapter: state.chapter, para: state.para, voice: state.voice, rate: state.rate, at: now() };
      if (!samePlace(pos, readLocal())) writeLocal(pos);
      storage.removeItem(oldKey);
      if (useServer && shouldSend({ pos, lastSent, lastSentAt, now: now(), force })) send(pos);
    },
    forget() {
      storage.removeItem(key);
      storage.removeItem(oldKey);
    },
  };
}
