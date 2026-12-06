// Kiểm tra "Trang đọc EPUB -> Thư viện" (DECISIONS 29 bước 3):
// - js/epub-notes.js: highlight trên trang đọc -> notes.json cùng dạng truyện Kindle ("đoạn N"), kiểm tra dạng,
//   đếm "n mới" (câu mới / đổi ghi chú / bỏ tô), hiện lại câu cũ (restore, chỉ khi kho trống);
// - js/shelf-library.js: thẻ "Sổ ghi chú" (nút nào), 3 kiểu hỏi "Xóa khỏi kệ", gói dữ liệu sang trang Thêm sách;
// - tools/books.js + trang truyện: truyện ghi chú EPUB đọc như truyện Kindle, dòng vị trí "đoạn N", tên theo review.md;
// - máy chủ Lưu sách (GitHub giả): thêm mới từ kệ, "Cập nhật thư viện" = một lần lưu chỉ notes.json,
//   mỗi truyện một nguồn ghi chú (Kindle HOẶC EPUB);
// - máy chủ Xóa khỏi kệ: bỏ cả highlight "hl:<slug>" trong KV, không đụng thư viện.
// Truyện mẫu nằm trong thư mục tạm (không đụng novels/). Trả về danh sách lỗi (rỗng = ổn). Gọi từ check.js.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readTruyen, parseReview, notesSource } from "./books.js";
import { renderDetailPage } from "./build_detail.js";
import { countStats } from "./utils.js";
import { buildEpubNotes, cleanEpubNotes, libraryHighlights, unsyncedCount, restoreItems } from "../js/epub-notes.js";
import { notebookCard, removeDialog, makeStash, readStash, stashForm, notesSummary } from "../js/shelf-library.js";
import { applyChange } from "../js/highlight-helpers.js";
import { buildPayload } from "../js/add-book-helpers.js";
import { handleSave } from "../functions/api/save-book.js";
import { handleReading } from "../functions/api/save-reading.js";
import { fakeGithub } from "./check_save.js";

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString("base64");
const AT = 1_764_900_000_000;
// Ba câu tô mẫu: chương 4 (có ghi chú), chương 4, chương 9 (qua 2 đoạn)
const ITEMS = [
  { id: "aaaa1", chapter: 3, para: 1, start: 0, endPara: 1, end: 10, text: "Câu một.", note: "hay", at: AT },
  { id: "aaaa2", chapter: 3, para: 22, start: 5, endPara: 22, end: 20, text: "Câu hai.", note: "", at: AT },
  { id: "aaaa3", chapter: 8, para: 0, start: 0, endPara: 1, end: 4, text: "Đoạn đầu\nđoạn sau", note: "dòng 1\ndòng 2", at: AT },
];
const TITLES = { 3: "Mưa đầu mùa", 8: "Chương 9: Đêm không trăng" };
const notesOf = (items = ITEMS) => buildEpubNotes({ title: "Mê Muội", author: "Thiếu Niên Cung", items, chapterTitle: (i) => TITLES[i] ?? "" });

// Gửi một yêu cầu lưu giả lên /api/save-book (bản thử dev); trả về { status, message, files: { tên file: nội dung } }.
async function save(body, github = fakeGithub()) {
  const req = new Request("https://dev.whitemathuat-library.pages.dev/api/save-book", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://dev.whitemathuat-library.pages.dev" },
    body: JSON.stringify(body),
  });
  const res = await handleSave(req, { GITHUB_TOKEN: "token-thu" }, github.fetchFn);
  const data = await res.json();
  const blobs = github.calls.filter((c) => c.path === "/git/blobs").map((c) => c.body.content);
  const tree = github.calls.find((c) => c.path === "/git/trees")?.body.tree ?? [];
  const files = {};
  let i = 0;
  for (const t of tree) files[t.path.split("/").pop()] = t.sha === null ? "(xóa)" : blobs[i++];
  const commits = github.calls.filter((c) => c.path === "/git/commits" && c.method === "POST").length;
  return { status: res.status, message: data.message, files, commits };
}

// GitHub giả cho kệ Đang đọc: chỉ cần liệt kê thư mục dang-doc/<slug> và nhận một commit.
export function shelfGithub(slugs) {
  const calls = [];
  const fetchFn = async (url, opts) => {
    const p = url.replace("https://api.github.com/repos/whitemathuat/whitemathuat-library", "");
    calls.push({ method: opts.method, path: p });
    const reply = (data, status = 200) => new Response(JSON.stringify(data), { status });
    const dir = opts.method === "GET" && p.match(/^\/contents\/dang-doc\/([^/?]+)\?/);
    if (dir) return slugs.includes(dir[1]) ? reply([{ type: "file", path: `dang-doc/${dir[1]}/info.json` }]) : reply({}, 404);
    if (opts.method === "GET" && p.startsWith("/git/ref/heads/")) return reply({ object: { sha: "cha" } });
    if (opts.method === "GET" && p.startsWith("/git/commits/")) return reply({ tree: { sha: "cay-cu" } });
    if (p === "/git/trees") return reply({ sha: "cay-moi" }, 201);
    if (p === "/git/commits") return reply({ sha: "commit-moi" }, 201);
    if (opts.method === "PATCH") return reply({});
    return reply({ message: "?" }, 500);
  };
  return { calls, fetchFn };
}

// Thư mục mẫu: 1 truyện ghi chú EPUB (tên sửa trong review.md), 1 truyện Kindle, 1 truyện chưa có highlight.
function makeFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "epub-thu-vien-"));
  const add = (slug, files) => {
    fs.mkdirSync(path.join(dir, slug));
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, slug, name), text, "utf-8");
  };
  add("me-muoi", {
    "notes.json": JSON.stringify(notesOf(), null, 2),
    "review.md": "title: Mê Muội (sửa)\nauthor: Thiếu Niên Cung\nadded: 05/12/2026\ndate: 05/12/2026\n---\n",
  });
  add("kindle", {
    "notebook.html": '<div class="bookTitle">K</div>',
    "notes.json": JSON.stringify({ title: "K", author: "B", sections: [{ title: "1", entries: [{ type: "highlight", text: "x", color: "yellow", location: 7 }] }] }),
    "review.md": "added: 01/11/2026\n---\n",
  });
  add("gio-nam", { "review.md": "title: Gió Nam\nauthor: Ai đó\n---\n" });
  return dir;
}

export async function checkEpubLibrary() {
  const errors = [];
  const expect = (name, got, want) => {
    if (JSON.stringify(got) !== JSON.stringify(want)) errors.push(`EPUB -> thư viện, "${name}": ra ${JSON.stringify(got)}, cần ${JSON.stringify(want)}`);
  };

  // ---------- 1. notes.json từ highlight ----------
  const notes = notesOf();
  expect("nguồn", notes.source, "epub");
  expect("tên chương", notes.sections.map((s) => s.title), ["Chương 4 · Mưa đầu mùa", "Chương 9: Đêm không trăng"]);
  expect("mục có ghi chú = pair, số đoạn đếm từ 1", notes.sections[0].entries[0], { type: "pair", highlight: "Câu một.", note: "hay", color: "yellow", para: 2, epub: { id: "aaaa1", chapter: 3, para: 1, start: 0, endPara: 1, end: 10, at: AT } });
  expect("mục không ghi chú = highlight", [notes.sections[0].entries[1].type, notes.sections[0].entries[1].text, notes.sections[0].entries[1].para], ["highlight", "Câu hai.", 23]);
  expect("đếm như trang truyện", countStats(notes), { highlights: 3, notes: 2 });
  expect("kiểm tra dạng: bản đúng giữ nguyên", cleanEpubNotes(JSON.parse(JSON.stringify(notes))), notes);
  expect("đọc lại thành highlight", libraryHighlights(notes).map((h) => h.id), ["aaaa1", "aaaa2", "aaaa3"]);
  const bad = (change) => cleanEpubNotes(change(JSON.parse(JSON.stringify(notes))));
  expect("sai: không có source", bad((n) => ({ ...n, source: undefined })), null);
  expect("sai: tên trống", bad((n) => ({ ...n, title: " " })), null);
  expect("sai: tên xuống dòng", bad((n) => ({ ...n, title: "a\nb" })), null);
  expect("sai: mục thiếu vị trí", bad((n) => (delete n.sections[0].entries[0].epub, n)), null);
  expect("sai: pair không có ghi chú", bad((n) => ((n.sections[0].entries[0].note = ""), n)), null);
  expect("sai: chương trống", bad((n) => ((n.sections[0].entries = []), n)), null);
  expect("chữ lạ bị bỏ", "script" in bad((n) => ((n.sections[0].entries[0].script = "<x>"), n)).sections[0].entries[0], false);

  // ---------- 2. "n mới" + hiện lại ----------
  const synced = libraryHighlights(notes);
  expect("khớp", unsyncedCount(ITEMS, synced), 0);
  expect("1 câu mới", unsyncedCount([...ITEMS, { ...ITEMS[0], id: "bbbb1" }], synced), 1);
  expect("đổi ghi chú", unsyncedCount([{ ...ITEMS[0], note: "khác" }, ...ITEMS.slice(1)], synced), 1);
  expect("bỏ tô 2 câu", unsyncedCount(ITEMS.slice(2), synced), 2);
  expect("thư viện chưa có highlight: mọi câu là mới", unsyncedCount(ITEMS, []), 3);
  const restored = applyChange([], { type: "restore", items: restoreItems(notes) }, AT + 5);
  expect("hiện lại khi kho trống (giữ giờ tô cũ)", restored.map((h) => [h.id, h.at]), [["aaaa1", AT], ["aaaa2", AT], ["aaaa3", AT]]);
  const one = [ITEMS[1]];
  expect("không đè câu mới tô", applyChange(one, { type: "restore", items: restoreItems(notes) }, AT + 5), one);
  expect("restore sai dạng", applyChange([], { type: "restore", items: "x" }), null);

  // ---------- 3. Thẻ Sổ ghi chú + hộp hỏi xóa ----------
  expect("chưa vào thư viện", [notebookCard({ library: null, total: 3, unsynced: 0 }).main.label, notebookCard({ library: null }).links], ["Thêm vào thư viện", ["drop"]]);
  const card = notebookCard({ library: "epub", total: 5, unsynced: 2 });
  expect("có câu mới", [card.kind, card.state, card.main.action, card.main.label], ["new", "2 highlight mới chưa vào thư viện", "sync", "Cập nhật thư viện (2 mới)"]);
  const ok = notebookCard({ library: "epub", total: 5, unsynced: 0, syncedAt: new Date(2026, 11, 5).getTime() });
  expect("đã khớp", [ok.kind, ok.state, ok.done, ok.main.label], ["ok", "Đã khớp với thư viện · 05/12", true, "Không có gì mới"]);
  expect("truyện Kindle: không chép", notebookCard({ library: "kindle", total: 2, unsynced: 0 }).main, null);
  expect("truyện chưa có highlight, có câu mới", notebookCard({ library: "none", total: 2, unsynced: 2 }).main.action, "sync");
  const book = { title: "Mê Muội", size: 0, storage: "r2" };
  const a = removeDialog({ book, library: null, total: 12 });
  expect("xóa: chưa vào thư viện", [a.text, a.hint, a.yes, a.sync], ["Xóa hẳn “Mê Muội” khỏi kệ? 12 highlight cũng mất theo.", "Muốn giữ highlight: bấm “Thêm vào thư viện” trước.", "Xóa hẳn", false]);
  expect("xóa: chưa tô câu nào = lời cũ", removeDialog({ book, library: null, total: 0 }).text, "Xóa hẳn “Mê Muội” khỏi kệ? Mất cả file EPUB.");
  const b = removeDialog({ book, library: "epub", total: 15, libraryCount: 15, unsynced: 0 });
  expect("xóa: đã khớp", [b.text, b.hint, b.yes, b.sync], ["Xóa “Mê Muội” khỏi kệ?", "Truyện và 15 highlight trong thư viện vẫn giữ nguyên.", "Xóa khỏi kệ", false]);
  const c = removeDialog({ book, library: "epub", total: 15, libraryCount: 12, unsynced: 3 });
  expect("xóa: còn câu chưa chép", [c.text, c.yes, c.sync], ["Còn 3 highlight mới chưa vào thư viện.", "Xóa luôn", true]);

  // ---------- 4. Gói sang trang Thêm sách ----------
  const info = { slug: "me-muoi", title: "Mê Muội", author: "TNC", cover: "cover.jpg", added: "01/12/2026" };
  const stash = makeStash({ info, chapter: 11, drop: false, notes, now: AT });
  expect("gói", [stash.cover, stash.stoppedAt, stash.added], ["dang-doc/me-muoi/cover.jpg", "chương 12", "01/12/2026"]);
  expect("đọc gói", readStash(JSON.stringify(stash), "me-muoi", AT + 1000)?.title, "Mê Muội");
  expect("gói của sách khác", readStash(JSON.stringify(stash), "khac", AT), null);
  expect("gói quá cũ", readStash(JSON.stringify(stash), "me-muoi", AT + 2 * 86_400_000), null);
  expect("gói hỏng", readStash("{", "me-muoi"), null);
  expect("chưa tô câu nào: không chép gì", makeStash({ info, chapter: 0, notes: notesOf([]) }).notes, null);
  expect("điền sẵn: đã xong", stashForm(stash, "05/12/2026"), { title: "Mê Muội", author: "TNC", from: "01/12/2026", status: "xong", to: "05/12/2026" });
  expect("điền sẵn: drop", stashForm({ ...stash, drop: true }, "05/12/2026"), { title: "Mê Muội", author: "TNC", from: "01/12/2026", status: "drop", to: "", stopped_at: "chương 12", drop_date: "05/12/2026" });
  expect("số ở bước Từ kệ", notesSummary(notes), { highlights: 3, notes: 2, chapters: 2 });
  expect("gửi đi: không trộn Kindle", "epub_notes" in buildPayload({ slug: "x", notebook: "<html>", epubNotes: notes }), false);
  expect("gửi đi: ghi chú EPUB", buildPayload({ slug: "x", epubNotes: notes }).epub_notes.source, "epub");

  // ---------- 5. Thư viện + trang truyện ----------
  const dir = makeFixture();
  try {
    const books = readTruyen(dir);
    const epub = books.find((x) => x.slug === "me-muoi");
    expect("tên theo review.md", [epub.title, epub.author], ["Mê Muội (sửa)", "Thiếu Niên Cung"]);
    expect("số như Kindle", [epub.highlights, epub.notes, epub.chapters], [3, 2, 2]);
    expect("nguồn ghi chú", ["me-muoi", "kindle", "gio-nam", "khong-co"].map((s) => notesSource(s, dir)), ["epub", "kindle", "none", null]);
    const page = renderDetailPage(epub, parseReview(path.join(dir, "me-muoi")), true);
    expect("trang có tab Annotation", page.includes('data-tab="tab-notes"'), true);
    expect("dòng vị trí đoạn N", [page.includes('<span class="loc">đoạn 2</span>'), page.includes('<span class="loc">đoạn 23</span>')], [true, true]);
    expect("không có Loc", page.includes(">Loc"), false);
    const kindlePage = renderDetailPage(books.find((x) => x.slug === "kindle"), parseReview(path.join(dir, "kindle")));
    expect("Kindle vẫn ghi Loc", kindlePage.includes('<span class="loc">Loc 7</span>'), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  // ---------- 6. Máy chủ Lưu sách (GitHub giả) ----------
  const review = { title: "Mê Muội", author: "TNC", status: "xong", from: "01/12/2026", to: "05/12/2026" };
  const add = await save({ slug: "me-muoi", cover: JPEG, review, epub_notes: notes });
  expect("thêm mới từ kệ", [add.status, Object.keys(add.files).sort(), add.commits], [200, ["cover.jpg", "notes.json", "review.md"], 1]);
  const saved = JSON.parse(add.files["notes.json"] ?? "{}");
  expect("notes.json lưu đúng dạng", [saved.source, saved.title, countStats(saved)], ["epub", "Mê Muội", { highlights: 3, notes: 2 }]);
  expect("review.md có tên gõ tay", /title: Mê Muội\n/.test(add.files["review.md"] ?? ""), true);

  const reviews = { "me-muoi": "title: Mê Muội (sửa)\nauthor: TNC\nadded: 01/12/2026\n---\n" };
  const upd = await save({ slug: "me-muoi", epub_notes: notesOf(ITEMS.slice(0, 1)) }, fakeGithub({ epubBooks: ["me-muoi"], reviews }));
  expect("cập nhật = một lần lưu chỉ notes.json", [upd.status, Object.keys(upd.files), upd.commits], [200, ["notes.json"], 1]);
  expect("cập nhật giữ tên trong review.md", JSON.parse(upd.files["notes.json"] ?? "{}").title, "Mê Muội (sửa)");
  const plain = await save({ slug: "gio-nam", epub_notes: notes }, fakeGithub({ plainBooks: ["gio-nam"], reviews: { "gio-nam": "title: Gió Nam\n---\n" } }));
  expect("truyện chưa có highlight nhận ghi chú EPUB", [plain.status, Object.keys(plain.files)], [200, ["notes.json"]]);

  const refused = [
    ["chưa có trong thư viện", { slug: "moi", epub_notes: notes }, fakeGithub(), 400],
    ["truyện Kindle không nhận EPUB", { slug: "kindle", epub_notes: notes }, fakeGithub({ existingBooks: ["kindle"] }), 409],
    ["truyện EPUB không nhận file Kindle", { slug: "me-muoi", notebook: '<div class="bookTitle">M</div>' }, fakeGithub({ epubBooks: ["me-muoi"], reviews }), 409],
    ["gửi cả hai nguồn", { slug: "moi", notebook: '<div class="bookTitle">M</div>', epub_notes: notes, cover: JPEG }, fakeGithub(), 400],
    ["phim", { slug: "phim", epub_notes: notes }, fakeGithub({ phimBooks: ["phim"], reviews: { phim: "type: phim\ntitle: P\n---\n" } }), 400],
    ["ghi chú sai dạng", { slug: "me-muoi", epub_notes: { ...notes, source: "kindle" } }, fakeGithub({ epubBooks: ["me-muoi"], reviews }), 400],
  ];
  for (const [name, body, github, status] of refused) {
    const r = await save(body, github);
    expect(`chặn: ${name}`, [r.status, r.commits], [status, 0]);
  }
  const mixMsg = (await save({ slug: "kindle", epub_notes: notes }, fakeGithub({ existingBooks: ["kindle"] }))).message;
  expect("lời giải thích một nguồn", mixMsg.startsWith("Mỗi truyện chỉ một nguồn ghi chú"), true);
  // Truyện Kindle vẫn thay file Kindle mới được như cũ
  const kindleAgain = await save({ slug: "kindle", notebook: '<div class="bookTitle">K</div>' }, fakeGithub({ existingBooks: ["kindle"] }));
  expect("Kindle thay file mới như cũ", kindleAgain.status, 200);

  // ---------- 7. Xóa khỏi kệ: bỏ highlight trong KV, không đụng thư viện ----------
  const kv = new Map([["hl:me-muoi", "{}"], ["pos:me-muoi", "{}"]]);
  const env = { GITHUB_TOKEN: "t", VI_TRI: { delete: async (k) => void kv.delete(k) } };
  const gh = shelfGithub(["me-muoi"]);
  const req = new Request("https://dev.whitemathuat-library.pages.dev/api/save-reading", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ slug: "me-muoi", delete: true }),
  });
  const res = await handleReading(req, env, gh.fetchFn);
  expect("xóa khỏi kệ", res.status, 200);
  expect("highlight trong KV bị bỏ", kv.has("hl:me-muoi"), false);
  expect("không đụng thư viện", gh.calls.some((c) => c.path.includes("novels")), false);

  return errors;
}
