// Nhớ chỗ đang nghe của một sách (bước C): luôn trong máy này (localStorage), và trên máy chủ
// (/api/position, kho Cloudflare KV) để máy khác nghe tiếp được. Máy chủ chưa gắn kho (code "setup")
// hoặc mất mạng -> lặng lẽ chỉ nhớ trong máy.
// Ít lần ghi lên máy chủ: chỉ khi chỗ nghe đổi, và lúc đang nghe tối đa 1 lần/phút (js/position-helpers.js).
// Bước D: cũng giữ "sổ tạm" ký tự Azure đã tải về (localStorage "dang-doc:azure:<slug>") và gửi kèm
// chỗ nghe, để máy chủ ước tính lượt Azure đã dùng mà không tốn thêm lần ghi KV (js/azure-usage.js).
import { cleanPosition, newerPosition, samePlace, shouldSend, fromOldChapter } from "./position-helpers.js";
import { freshTally, tallyAdd, tallyNext, tallyDone, tallyUnsent, newBatchId } from "./azure-usage.js";

export function createPositionSync(slug, { fetchFn = (...a) => fetch(...a), storage = localStorage, now = () => Date.now(), makeId = newBatchId } = {}) {
  const key = `dang-doc:pos:${slug}`;
  const tallyKey = `dang-doc:azure:${slug}`;
  // Bước A/B chỉ nhớ số chương ở "dang-doc:<slug>" (trừ sách tên "speed": trùng chỗ nhớ tốc độ đọc)
  const oldKey = slug === "speed" ? "dang-doc:-" : `dang-doc:${slug}`;
  let useServer = true;
  let lastSent = null; // chỗ đã có trên máy chủ
  let lastSentAt = 0;
  let serverAzure = null; // ước tính Azure tháng này của máy chủ (mọi cuốn), lấy lúc mở trang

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
  // Sổ tạm Azure: đọc mới mỗi lần (trang khác cùng sách có thể đã đổi nó)
  const readTally = () => freshTally(storage.getItem(tallyKey), now());
  const writeTally = (t) => storage.setItem(tallyKey, JSON.stringify(t));

  // Hỏi máy chủ chỗ đã lưu (null nếu chưa có / không hỏi được); kèm ước tính Azure của tháng.
  async function readServer() {
    try {
      const res = await fetchFn(`../api/position?sach=${encodeURIComponent(slug)}&azure=1`, { cache: "no-store" });
      const reply = await res.json().catch(() => ({}));
      if (reply.code === "setup") useServer = false;
      if (!res.ok || !reply.ok) return null;
      if (Number.isInteger(reply.azure?.used)) serverAzure = reply.azure;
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
    // Ký tự Azure chưa báo: lấy batch (cũ thì gửi lại đúng mã cũ, máy chủ không cộng hai lần)
    const { tally, batch } = tallyNext(readTally(), makeId, now());
    writeTally(tally);
    const body = { slug, ...pos };
    if (batch) body.azure = batch;
    // keepalive: vẫn gửi xong khi trang đang đóng / bị ẩn
    fetchFn("../api/position", { method: "POST", keepalive: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      .then((res) => res.json())
      .then((reply) => {
        if (reply.code === "setup") useServer = false;
        // Máy chủ đã nhận (cộng rồi, hoặc đã cộng từ lần trước): bỏ batch khỏi sổ.
        // Ký tự tải về trong lúc chờ nằm ở pending, không bị bỏ.
        if (reply.ok && batch) writeTally(tallyDone(readTally(), batch.id, now()));
        const saved = cleanPosition(reply.position, Number.MAX_SAFE_INTEGER);
        // Máy chủ ghi giờ của nó: chép lại vào máy này để lần sau so "mới hơn" cho đúng
        if (reply.ok && saved && samePlace(saved, readLocal())) writeLocal(saved);
      })
      .catch(() => {
        if (lastSent === pos) lastSent = null; // lần sau thử gửi lại (batch vẫn nằm trong sổ)
      });
  }

  return {
    local: readLocal,
    // Chỗ mới hơn giữa máy này và máy chủ.
    async best() {
      return newerPosition(readLocal(), useServer ? await readServer() : null);
    },
    // Ghi chỗ đang nghe. state = player.state(); force = gửi lên máy chủ ngay (nếu chỗ đã đổi,
    // hoặc còn ký tự Azure chưa báo).
    note(state, force = false) {
      const pos = { chapter: state.chapter, para: state.para, voice: state.voice, rate: state.rate, at: now() };
      if (!samePlace(pos, readLocal())) writeLocal(pos);
      storage.removeItem(oldKey);
      const unsent = tallyUnsent(readTally()) > 0;
      if (useServer && shouldSend({ pos, lastSent, lastSentAt, now: now(), force, unsent })) send(pos);
    },
    // Vừa tải về được một khúc bằng giọng Azure: cộng n ký tự vào sổ tạm.
    countAzure(n) {
      writeTally(tallyAdd(readTally(), n, now()));
    },
    // Ước tính ký tự Azure tháng này (mọi cuốn trên máy chủ + phần máy này chưa báo), null = chưa biết.
    azureEstimate() {
      if (!serverAzure) return null;
      const t = readTally();
      return serverAzure.month === t.month ? serverAzure.used + tallyUnsent(t) : tallyUnsent(t);
    },
    forget() {
      storage.removeItem(key);
      storage.removeItem(oldKey);
      storage.removeItem(tallyKey);
    },
  };
}
