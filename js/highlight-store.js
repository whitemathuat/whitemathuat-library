// Kho highlight của một sách trên trang đọc (DECISIONS 29 bước 2), không đụng tới trang web (DOM):
// luôn có một bản trong máy này (localStorage), và lưu ngay lên máy chủ (/api/highlights, kho Cloudflare KV)
// để máy khác cũng thấy. Máy chủ chưa gắn kho (code "setup") -> chỉ lưu trong máy.
// Mất mạng -> các thay đổi chờ trong máy (cũng nhớ trong localStorage), gửi lại khi bấm "Thử lại"
// hoặc lần mở trang sau.
//
// Trạng thái (status().mode): "loading" | "server" (đã lưu cho mọi máy) | "local" (chỉ máy này) | "offline" (đang chờ gửi).
import { cleanList, applyChange } from "./highlight-helpers.js";

export function createHighlightStore(slug, { fetchFn = (...a) => fetch(...a), storage = localStorage, now = () => Date.now(), onChange = () => {} } = {}) {
  const listKey = `dang-doc:hl:${slug}`;
  const waitKey = `dang-doc:hl-wait:${slug}`;
  let list = [];
  let mode = "loading";
  let error = "";
  let waiting = readJson(waitKey, []); // thay đổi chưa gửi được
  let flushing = null;

  function readJson(key, fallback) {
    try {
      return JSON.parse(storage.getItem(key)) ?? fallback;
    } catch {
      return fallback;
    }
  }
  const saveLocal = () => storage.setItem(listKey, JSON.stringify(list));
  const saveWaiting = () => (waiting.length ? storage.setItem(waitKey, JSON.stringify(waiting)) : storage.removeItem(waitKey));
  const changed = () => onChange(list);

  // Gọi máy chủ; trả về { reply } hoặc { failed: true } khi mất mạng.
  async function call(url, init) {
    try {
      const res = await fetchFn(url, init);
      const reply = await res.json().catch(() => ({ ok: false, message: `Máy chủ trả lỗi ${res.status}` }));
      return { reply };
    } catch {
      return { failed: true };
    }
  }

  // Gửi lần lượt các thay đổi đang chờ (một lần một cái, đúng thứ tự).
  function flush() {
    if (!flushing) flushing = run().finally(() => (flushing = null));
    return flushing;
  }
  async function run() {
    let last = null;
    while (waiting.length) {
      const { reply, failed } = await call("../api/highlights", {
        method: "POST",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug, change: waiting[0] }),
      });
      if (failed) {
        mode = "offline";
        changed();
        return;
      }
      if (reply.code === "setup") {
        mode = "local"; // không có kho trên mạng: bản trong máy là bản chính
        waiting = [];
        saveWaiting();
        changed();
        return;
      }
      if (!reply.ok) error = reply.message || "Máy chủ không nhận thay đổi này";
      else last = reply.highlights;
      waiting.shift();
      saveWaiting();
    }
    mode = "server";
    // Hết hàng chờ: lấy danh sách của máy chủ (có cả câu tô từ máy khác)
    if (last) {
      list = cleanList(last);
      saveLocal();
    }
    changed();
  }

  return {
    list: () => list,
    status: () => ({ mode, waiting: waiting.length, error }),

    // Mở trang: hiện ngay bản trong máy, rồi hỏi máy chủ.
    async load() {
      list = cleanList(readJson(listKey, []));
      changed();
      const { reply, failed } = await call(`../api/highlights?sach=${encodeURIComponent(slug)}`, { cache: "no-store" });
      if (failed || (!reply.ok && reply.code !== "setup")) {
        mode = "offline";
        error = failed ? "" : reply.message || "";
      } else if (reply.code === "setup") {
        mode = "local";
        waiting = [];
        saveWaiting();
      } else if (waiting.length) {
        // Còn thay đổi chưa gửi từ lần trước: gửi nốt (danh sách máy chủ về sau khi gửi xong)
        mode = "server";
        return flush();
      } else {
        mode = "server";
        list = cleanList(reply.highlights);
        saveLocal();
      }
      changed();
    },

    // Tô / sửa ghi chú / bỏ tô: đổi ngay trên máy (trang hiện liền), rồi gửi lên máy chủ.
    // Trả về false nếu thay đổi sai (không làm gì).
    change(change) {
      const next = applyChange(list, change, now());
      if (!next) return false;
      list = next;
      error = "";
      saveLocal();
      if (mode !== "local") {
        waiting.push(change);
        saveWaiting();
        flush();
      }
      changed();
      return true;
    },

    // Nút "Thử lại" khi mất mạng.
    retry() {
      error = "";
      return waiting.length ? flush() : this.load();
    },

    // Đợi gửi xong (dùng khi kiểm tra).
    settled: () => flushing ?? Promise.resolve(),

    // Sách bị xóa khỏi kệ: quên bản trong máy.
    forget() {
      storage.removeItem(listKey);
      storage.removeItem(waitKey);
    },
  };
}
