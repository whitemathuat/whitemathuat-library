// Kiểm tra "xóa giọng đọc VieNeu" (DECISIONS 42) với kho R2 giả (không đụng tới R2 thật):
// - deletePrefix: hỏi danh sách nhiều trang (trên 1000 file), xóa mỗi lần tối đa 1000, chỉ đúng tiền tố
//   ("me-muoi/" không đụng "me-muoi-2/", nhánh main không bị đụng khi xóa ở dev);
// - "Xóa khỏi kệ" (/api/save-reading) xóa cả giọng đọc của cuốn đó;
// - "Xóa giọng đọc" (POST /api/giong): giữ EPUB, chặn tên lạ / trang khác / không phải JSON;
// - câu hỏi trong hộp xác nhận, chữ "còn … phút" (không còn "còn 0 phút").
// Chạy trong npm run check (tools/check.js).
import { fakeR2 } from "./check_dang_doc.js";
import { shelfGithub } from "./check_epub_library.js";
import { deletePrefix, isAudioKey } from "../functions/api/epub-store.js";
import { handleGiong } from "../functions/api/giong.js";
import { handleReading } from "../functions/api/save-reading.js";
import { withAudioNote, removeVoiceDialog } from "../js/shelf-library.js";
import { timeLeftText, vieneuLabel } from "../js/voice-helpers.js";

const DEV = "https://dev.whitemathuat-library.pages.dev";
const bytes = (n) => new Uint8Array(n);

// Kho mẫu: me-muoi có 1200 MP3 (hơn một trang danh sách) + 2 giọng; me-muoi-2 và bản main không được đụng tới.
function sampleStore() {
  const files = {
    "dev/me-muoi.epub": bytes(50),
    "dev/me-muoi-2.epub": bytes(50),
    "dev/giong/me-muoi/binh-an/manifest.json": bytes(3),
    "dev/giong/me-muoi-2/ngoc-huyen/ch001.mp3": bytes(7),
    "main/giong/me-muoi/ngoc-huyen/ch001.mp3": bytes(9),
  };
  for (let i = 1; i <= 1200; i++) files[`dev/giong/me-muoi/ngoc-huyen/ch${String(i).padStart(4, "0")}.mp3`] = bytes(2);
  files["dev/giong/me-muoi/ngoc-huyen/manifest.json"] = bytes(5);
  return fakeR2(files);
}
const keysOf = (r2) => [...r2.store.keys()].sort();
const LEFT_AFTER = ["dev/giong/me-muoi-2/ngoc-huyen/ch001.mp3", "dev/me-muoi-2.epub", "dev/me-muoi.epub", "main/giong/me-muoi/ngoc-huyen/ch001.mp3"];

function postGiong(body, { env, headers = {}, base = DEV } = {}) {
  return handleGiong(new Request(`${base}/api/giong`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  }), env);
}

export async function checkVieneuDelete() {
  const errors = [];
  const expect = (name, got, want) => {
    if (JSON.stringify(got) !== JSON.stringify(want)) errors.push(`Xóa giọng đọc, ${name}: ra ${JSON.stringify(got)}, cần ${JSON.stringify(want)}`);
  };

  // ---------- deletePrefix ----------
  let r2 = sampleStore();
  const done = await deletePrefix(r2, "dev/giong/me-muoi/");
  expect("deletePrefix: số file + dung lượng", done, { count: 1202, bytes: 2400 + 5 + 3 });
  expect("deletePrefix: xóa theo lô ≤ 1000", r2.deletes, [1000, 202]);
  expect("deletePrefix: chỉ đúng cuốn, đúng nhánh", keysOf(r2), LEFT_AFTER);
  expect("deletePrefix: không có gì để xóa", await deletePrefix(r2, "dev/giong/khong-co/"), { count: 0, bytes: 0 });
  for (const bad of ["dev/giong/me-muoi", "", "dev/", "/x/"]) {
    let threw = false;
    try { await deletePrefix(r2, bad); } catch { threw = true; }
    if (!threw) errors.push(`Xóa giọng đọc: deletePrefix phải từ chối tiền tố "${bad}"`);
  }
  expect("isAudioKey", ["dev/giong/a/b/ch001.mp3", "main/a.epub", "dev/a-giong/x"].map(isAudioKey), [true, false, false]);

  // ---------- "Xóa khỏi kệ" xóa cả giọng đọc ----------
  r2 = sampleStore();
  const kv = new Map([["hl:me-muoi", "{}"]]);
  const env = { GITHUB_TOKEN: "t", SACH_EPUB: r2, VI_TRI: { delete: async (k) => void kv.delete(k) } };
  const del = (slug, gh) => handleReading(new Request(`${DEV}/api/save-reading`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ slug, delete: true }),
  }), env, gh.fetchFn);
  let res = await del("me-muoi", shelfGithub(["me-muoi"]));
  expect("xóa khỏi kệ: trả ok", res.status, 200);
  expect("xóa khỏi kệ: EPUB + mọi giọng đọc của cuốn đó mất, cuốn khác + main giữ nguyên", keysOf(r2), LEFT_AFTER.filter((k) => k !== "dev/me-muoi.epub"));
  // Chỉ còn giọng đọc sót lại (không có thư mục GitHub, không có EPUB): vẫn dọn được
  r2 = fakeR2({ "dev/giong/sot/ngoc-huyen/ch001.mp3": bytes(4) });
  env.SACH_EPUB = r2;
  res = await del("sot", shelfGithub([]));
  expect("xóa khỏi kệ: giọng đọc sót lại vẫn dọn được", [res.status, r2.store.size], [200, 0]);
  res = await del("khong-co", shelfGithub([]));
  expect("xóa khỏi kệ: không có gì -> 404", res.status, 404);

  // ---------- POST /api/giong ("Xóa giọng đọc", giữ sách) ----------
  r2 = sampleStore();
  const genv = { SACH_EPUB: r2 };
  res = await postGiong({ slug: "me-muoi", delete: true }, { env: genv });
  const reply = await res.json();
  expect("xóa giọng đọc: trả ok + số file + dung lượng", [res.status, reply.ok, reply.count, reply.bytes], [200, true, 1202, 2408]);
  expect("xóa giọng đọc: EPUB còn, cuốn khác + main còn", keysOf(r2), LEFT_AFTER);
  res = await postGiong({ slug: "me-muoi", delete: true }, { env: genv });
  expect("xóa giọng đọc: lần hai -> 404 (không còn gì)", res.status, 404);
  // Chỉ một giọng
  r2 = sampleStore();
  res = await postGiong({ slug: "me-muoi", voice: "binh-an", delete: true }, { env: { SACH_EPUB: r2 } });
  expect("xóa một giọng: chỉ giọng đó", [res.status, r2.store.has("dev/giong/me-muoi/binh-an/manifest.json"), r2.store.has("dev/giong/me-muoi/ngoc-huyen/manifest.json")], [200, false, true]);
  // Chặn
  const bad = [
    ["tên sách kiểu ../", { slug: "../main", delete: true }, {}, 400],
    ["tên sách có /", { slug: "me-muoi/ngoc-huyen", delete: true }, {}, 400],
    ["tên giọng kiểu ../", { slug: "me-muoi", voice: "../x", delete: true }, {}, 400],
    ["tên giọng không phải chữ", { slug: "me-muoi", voice: 5, delete: true }, {}, 400],
    ["thiếu lệnh xóa", { slug: "me-muoi" }, {}, 400],
    ["không phải JSON", "slug=me-muoi", { headers: { "Content-Type": "text/plain" } }, 415],
    ["JSON hỏng", "{", {}, 400],
    ["trang khác gửi thay", { slug: "me-muoi", delete: true }, { headers: { Origin: "https://trang-la.com" } }, 403],
    ["địa chỉ lạ", { slug: "me-muoi", delete: true }, { base: "https://la.example.com" }, 403],
    ["chưa gắn R2", { slug: "me-muoi", delete: true }, { env: {} }, 503],
  ];
  for (const [name, body, opts, want] of bad) {
    const store = sampleStore();
    const r = await postGiong(body, { env: { SACH_EPUB: store }, ...opts });
    expect(`chặn: ${name}`, r.status, want);
    if (store.store.size !== 1206) errors.push(`Xóa giọng đọc, chặn: ${name}: không được xóa file nào`);
  }

  // ---------- Hộp hỏi + chữ trên trang ----------
  const plain = { text: "Xóa hẳn “A” khỏi kệ? Mất cả file EPUB.", hint: "", yes: "Xóa hẳn", sync: false };
  expect("hộp xóa khỏi kệ: không có giọng đọc -> giữ nguyên", withAudioNote(plain, 0), plain);
  expect("hộp xóa khỏi kệ: có giọng đọc -> thêm một câu", withAudioNote(plain, 4.2e6).hint, "Giọng đọc VieNeu đọc sẵn (4,2 MB) cũng xóa theo.");
  expect("hộp xóa khỏi kệ: nối sau lời nhắc cũ", withAudioNote({ ...plain, hint: "Truyện vẫn giữ." }, 4.2e6).hint, "Truyện vẫn giữ. Giọng đọc VieNeu đọc sẵn (4,2 MB) cũng xóa theo.");
  const vd = removeVoiceDialog("Mê Muội", [{ name: "Ngọc Huyền", bytes: 4.2e6 }]);
  expect("hộp xóa giọng đọc", [vd.text, vd.yes, vd.sync], ["Xóa giọng đọc VieNeu Ngọc Huyền (4,2 MB) của “Mê Muội”?", "Xóa giọng đọc", false]);
  expect("hộp xóa giọng đọc: nói sách còn", vd.hint.includes("vẫn giữ nguyên"), true);
  expect("còn … phút", [0, 20, 59, 60, 89, 150].map((s) => timeLeftText(s, true)), ["còn dưới 1 phút", "còn dưới 1 phút", "còn dưới 1 phút", "còn 1 phút", "còn 1 phút", "còn 3 phút"]);
  expect("còn ≈ … phút (ước chừng)", timeLeftText(600), "còn ≈ 10 phút");
  expect("tên giọng VieNeu: tên đứng trước (nút giọng hẹp trên điện thoại)", vieneuLabel("Ngọc Huyền"), "Ngọc Huyền · VieNeu (đọc sẵn)");
  return errors;
}
