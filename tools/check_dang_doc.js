// Kiểm tra trang "Đang đọc":
// 1. Đọc EPUB (js/epub-zip.js, js/epub-book.js, js/epub-text.js) với 2 cuốn EPUB nhỏ tạo trong bộ nhớ
//    (kiểu mới EPUB 3 và kiểu cũ EPUB 2): tên, tác giả, ngôn ngữ, bìa, mục lục, chữ từng chương.
// 2. Phần tính toán của trang (js/dang-doc-helpers.js).
// 3. Trang kệ + trang đọc đã tạo; mỗi sách trên kệ có đủ file, không quá nặng; menu có link "Đang đọc".
// 4. Máy chủ với GitHub giả: gửi file (functions/api/upload-epub.js), lưu / xóa sách (functions/api/save-reading.js).
// Trả về danh sách lỗi (rỗng = ổn). Được gọi từ check.js, sau khi đã dựng lại trang.
import fs from "node:fs";
import path from "node:path";
import { ROOT_DIR, readText, listDirs } from "./utils.js";
import { makeEpub, makeZip } from "./make_test_epub.js";
import { readShelf, SHELF_DIR } from "./build_dang_doc.js";
import { openEpub, resolvePath, guessLang, untitledName } from "../js/epub-book.js";
import { htmlToParagraphs, decodeEntities } from "../js/epub-text.js";
import * as helpers from "../js/dang-doc-helpers.js";
import { handleUpload, MAX_EPUB_BYTES, EPUB_TYPE } from "../functions/api/upload-epub.js";
import { handleReading, LANGS } from "../functions/api/save-reading.js";
import { handleEpub } from "../functions/api/epub.js";
import { epubKey, removeQuestion } from "../js/storage-helpers.js";

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"); // đầu một ảnh PNG (đủ để thử)
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString("base64");
const SHA = "a".repeat(40);
const MAIN = "https://whitemathuat-library.pages.dev/api/";
const DEV = "https://dev.whitemathuat-library.pages.dev/api/";

const CHAPTERS = [
  { title: "Ngõ nhỏ", body: '<h1 class="t">Ngõ nhỏ</h1><p>Năm ấy mưa đến <i>sớm</i> hơn&nbsp;mọi năm.</p><p>Tôi nhớ mùi đất &amp; mùi “mưa”.<br/>Dòng hai.</p><script>alert(1)</script>' },
  { title: "Chương 2: Bến đò", body: "<div><h2>Bến đò</h2><div><p>Đoạn một.</p></div><p>  </p><blockquote>Đoạn &#x110;&#7889;i.</blockquote></div>" },
  { title: "中文章节", body: "<p>你好，世界。</p><p>第二段。</p>" },
];

// ---------- 1. Đọc EPUB ----------
async function checkEpubReading(errors) {
  const expect = (name, got, want) => {
    const a = JSON.stringify(got);
    const b = JSON.stringify(want);
    if (a !== b) errors.push(`Đọc EPUB, ${name}: ra ${a}, cần ${b}`);
  };

  for (const epub2 of [false, true]) {
    const kind = epub2 ? "EPUB 2" : "EPUB 3";
    const bytes = new Uint8Array(makeEpub({ title: "Mùa mưa & nắng", author: "Tô Hoài", language: "vi-VN", chapters: CHAPTERS, cover: PNG, epub2 }));
    let book;
    try {
      book = await openEpub(bytes);
    } catch (e) {
      errors.push(`Đọc EPUB (${kind}) bị lỗi: ${e.message}`);
      continue;
    }
    expect(`${kind} tên sách`, book.title, "Mùa mưa & nắng");
    expect(`${kind} tác giả`, book.author, "Tô Hoài");
    expect(`${kind} ngôn ngữ`, guessLang(book.language), "vi");
    expect(`${kind} tên chương`, book.chapters.map((c) => c.title), CHAPTERS.map((c) => c.title));
    expect(`${kind} bìa`, book.coverPath, epub2 ? "OEBPS/Images/cover.png" : "cover.png");
    const cover = await book.readFile(book.coverPath);
    expect(`${kind} ảnh bìa đọc ra`, Buffer.from(cover).equals(PNG), true);
    expect(`${kind} chương 1`, await book.readChapter(0), [
      { text: "Ngõ nhỏ", heading: true },
      { text: "Năm ấy mưa đến sớm hơn mọi năm.", heading: false },
      { text: "Tôi nhớ mùi đất & mùi “mưa”. Dòng hai.", heading: false },
    ]);
    expect(`${kind} chương 2`, (await book.readChapter(1)).map((p) => p.text), ["Bến đò", "Đoạn một.", "Đoạn Đối."]);
    expect(`${kind} chương 3 (tiếng Trung)`, (await book.readChapter(2)).map((p) => p.text), ["你好，世界。", "第二段。"]);
  }

  // Trang không có trong mục lục: tên dễ hiểu, không phải "Phần n" (sách Kẻ Song Trùng)
  const P = (text, heading = false) => ({ text, heading });
  expect("trang ngoài mục lục: có tiêu đề", untitledName([P("Mục Lục", true), P("1")], ""), "Mục Lục");
  expect("trang ngoài mục lục: bìa không chữ", untitledName([], ""), "Bìa sách");
  expect("trang ngoài mục lục: trước chương đầu", untitledName([P("Tác giả: Stephen King")], ""), "Trang đầu");
  expect("trang ngoài mục lục: sau một chương", untitledName([P("Thương tặng Rand")], "TÁC GIẢ"), "TÁC GIẢ (tiếp)");
  expect("trang ngoài mục lục: tiêu đề quá dài thì bỏ", untitledName([P("x".repeat(61), true)], "Chương 3"), "Chương 3 (tiếp)");
  for (const epub2 of [false, true]) {
    // EPUB thật: trang bìa + trang đề tặng không có trong mục lục (inToc: false)
    const chapters = [{ title: "Bìa", body: "<div></div>", inToc: false }, CHAPTERS[0], { title: "Đề tặng", body: "<p>Thương tặng mẹ.</p>", inToc: false }];
    const book = await openEpub(new Uint8Array(makeEpub({ title: "A", author: "B", chapters, epub2 })));
    expect(`${epub2 ? "EPUB 2" : "EPUB 3"} có trang ngoài mục lục: tên chương`, book.chapters.map((c) => c.title), ["Bìa sách", "Ngõ nhỏ", "Ngõ nhỏ (tiếp)"]);

    // Mục lục lồng nhau (như Kẻ Song Trùng: "CUỘC VÂY BẮT" > "1", "2"): chương con lùi vào, trang ngoài mục lục lùi theo chương trước
    const nested = [
      { title: "Bìa", body: "<div></div>", inToc: false },
      { title: "PHẦN MỘT", body: "<p>a</p>" },
      { title: "1", body: "<p>b</p>", depth: 1 },
      { title: "Cảnh 1", body: "<p>c</p>", depth: 2 },
      { title: "x", body: "<p>c tiếp</p>", inToc: false },
      { title: "2", body: "<p>d</p>", depth: 1 },
      { title: "PHẦN HAI", body: "<p>e</p>" },
    ];
    const nbook = await openEpub(new Uint8Array(makeEpub({ title: "A", author: "B", chapters: nested, epub2 })));
    expect(`${epub2 ? "EPUB 2" : "EPUB 3"} mục lục lồng nhau: độ lùi`, nbook.chapters.map((c) => `${c.depth}:${c.title}`),
      ["0:Bìa sách", "0:PHẦN MỘT", "1:1", "2:Cảnh 1", "2:Cảnh 1 (tiếp)", "1:2", "0:PHẦN HAI"]);
  }
  expect("chương không lồng nhau: độ lùi 0", (await openEpub(new Uint8Array(makeEpub({ title: "A", author: "B", chapters: CHAPTERS })))).chapters.map((c) => c.depth), [0, 0, 0]);

  // File không phải EPUB
  for (const [name, bytes] of [
    ["file chữ thường", new TextEncoder().encode("xin chào")],
    ["zip không có container.xml", new Uint8Array(makeZip([{ name: "a.txt", data: "a" }]))],
  ]) {
    try {
      await openEpub(bytes);
      errors.push(`Đọc EPUB: ${name} lẽ ra phải báo lỗi`);
    } catch {
      // đúng: báo lỗi
    }
  }

  // Phần nhỏ
  expect("đường dẫn ../", resolvePath("OEBPS/Text/c1.xhtml", "../Images/a%20b.jpg#x"), "OEBPS/Images/a b.jpg");
  expect("đường dẫn ./", resolvePath("content.opf", "./text/c1.xhtml"), "text/c1.xhtml");
  expect("ký hiệu HTML", decodeEntities("&lt;a&gt; &#39;b&#39; &hellip; &unknown;"), "<a> 'b' … &unknown;");
  expect("đoạn trống bị bỏ", htmlToParagraphs("<body><p> </p><p>A</p><div></div></body>"), [{ text: "A", heading: false }]);
  expect("style/comment bị bỏ", htmlToParagraphs("<style>p{}</style><!-- x --><p>B</p>"), [{ text: "B", heading: false }]);
  expect("ngôn ngữ en/zh/khác", ["en-GB", "zh-CN", "fr", ""].map(guessLang), ["en", "zh", "", ""]);
}

// ---------- 2. Phần tính toán ----------
function checkHelpers(errors) {
  const expect = (name, got, want) => {
    if (JSON.stringify(got) !== JSON.stringify(want)) errors.push(`Đang đọc, ${name}: ra ${JSON.stringify(got)}, cần ${JSON.stringify(want)}`);
  };
  expect("tên thư mục chưa trùng", helpers.uniqueSlug("a", []), "a");
  expect("tên thư mục trùng -> -2", helpers.uniqueSlug("a", ["a"]), "a-2");
  expect("tên thư mục trùng -> -3", helpers.uniqueSlug("a", ["a", "a-2"]), "a-3");
  expect("tên thư mục trống", helpers.uniqueSlug("", []), "sach");
  expect("địa chỉ trang đọc", helpers.readerParams("?sach=mua-mua&chuong=3"), { slug: "mua-mua", chapter: 2 });
  expect("địa chỉ không có chương", helpers.readerParams("?sach=mua-mua"), { slug: "mua-mua", chapter: null });
  expect("địa chỉ tên lạ", helpers.readerParams("?sach=../x&chuong=0"), { slug: "", chapter: null });
  expect("chương quá số", helpers.clampChapter(9, 3), 2);
  expect("chương âm", helpers.clampChapter(-1, 3), 0);
  expect("bỏ tiêu đề lặp", helpers.chapterView("Ngõ  nhỏ", [{ text: "ngõ nhỏ", heading: true }, { text: "A", heading: false }]), [{ text: "A", heading: false }]);
  expect("giữ tiêu đề khác", helpers.chapterView("Một", [{ text: "Hai", heading: true }]).length, 1);
  expect("base64 từ data URL", helpers.base64FromDataUrl("data:image/jpeg;base64,/9j/"), "/9j/");
  expect("giới hạn 25 MB giống máy chủ", helpers.MAX_EPUB_BYTES, MAX_EPUB_BYTES);
  expect("ngôn ngữ giống máy chủ", Object.keys(helpers.LANG_LABELS), LANGS);
  expect("địa chỉ sách trong R2", helpers.epubUrl({ slug: "mua-mua", storage: "r2" }), "../api/epub?sach=mua-mua");
  expect("địa chỉ sách cũ trên GitHub", helpers.epubUrl({ slug: "mua-mua", storage: "github" }), "mua-mua/book.epub");
  expect("địa chỉ gửi file", helpers.uploadUrl("mua-mua"), "../api/upload-epub?sach=mua-mua");
  expect("hỏi xóa sách R2", removeQuestion({ title: "A", size: 934565, storage: "r2" }), "Xóa hẳn “A” (0,9 MB) khỏi kệ? Mất cả file EPUB.");
  expect("hỏi xóa sách GitHub nói rõ kho không nhẹ đi", removeQuestion({ title: "A", size: 0, storage: "github" }).endsWith("kho không nhẹ đi."), true);
}

// ---------- 3. Trang đã tạo + sách trên kệ ----------
function checkPagesAndShelf(errors) {
  const shelfPage = path.join(SHELF_DIR, "index.html");
  const readerPage = path.join(SHELF_DIR, "doc.html");
  if (!fs.existsSync(shelfPage) || !fs.existsSync(readerPage)) {
    errors.push("Thiếu trang dang-doc/index.html hoặc dang-doc/doc.html");
    return;
  }
  const shelfHtml = readText(shelfPage);
  const readerHtml = readText(readerPage);
  for (const id of ["upload-toggle", "upload", "epub-file", "epub-lang", "epub-save", "shelf-books"]) {
    if (!shelfHtml.includes(`id="${id}"`)) errors.push(`Trang kệ thiếu phần #${id}`);
  }
  for (const id of ["reader", "chapter-list", "chapter-text", "prev", "next", "remove", "change-lang", "lang-select", "lang-save", "shelf-books"]) {
    if (!readerHtml.includes(`id="${id}"`)) errors.push(`Trang đọc thiếu phần #${id}`);
  }
  // Menu: "Đang đọc" là link thật ở mọi trang chính, và được gạch chân ở trang của nó
  const pages = ["index.html", "books/index.html", "books/add.html", "settings/index.html"].map((p) => path.join(ROOT_DIR, p));
  for (const page of pages) {
    if (fs.existsSync(page) && !readText(page).includes('dang-doc/index.html">Đang đọc</a>')) {
      errors.push(`${path.relative(ROOT_DIR, page)}: menu chưa có link "Đang đọc"`);
    }
  }
  if (!shelfHtml.includes('<a href="../dang-doc/index.html" class="on">Đang đọc</a>')) errors.push('Trang kệ: mục "Đang đọc" trên menu chưa được gạch chân');

  // Sách trên kệ
  const books = readShelf();
  const embedded = JSON.parse(/<script type="application\/json" id="shelf-books">([\s\S]*?)<\/script>/.exec(shelfHtml)?.[1] ?? "[]");
  if (embedded.length !== books.length) errors.push("Trang kệ chưa dựng lại (số sách khác thư mục dang-doc/)");
  for (const slug of listDirs(SHELF_DIR)) {
    const dir = path.join(SHELF_DIR, slug);
    const infoFile = path.join(dir, "info.json");
    if (!fs.existsSync(infoFile)) {
      errors.push(`Kệ Đang đọc: '${slug}' thiếu info.json`);
      continue;
    }
    let info;
    try {
      info = JSON.parse(readText(infoFile));
    } catch (e) {
      errors.push(`Kệ Đang đọc: '${slug}/info.json' hỏng (${e.message})`);
      continue;
    }
    if (!info.title) errors.push(`Kệ Đang đọc: '${slug}' thiếu tên sách`);
    if (!LANGS.includes(info.lang)) errors.push(`Kệ Đang đọc: '${slug}' ngôn ngữ lạ (${info.lang})`);
    if (!/^\d{2}\/\d{2}\/\d{4}$/.test(info.added ?? "")) errors.push(`Kệ Đang đọc: '${slug}' thiếu ngày thêm`);
    const epub = path.join(dir, "book.epub");
    if (info.storage === "r2") {
      // File nằm trong kho R2 (không kiểm tra được từ máy này), chỉ cần biết cỡ file
      if (!(info.size > 0)) errors.push(`Kệ Đang đọc: '${slug}' (R2) thiếu cỡ file (size)`);
    } else if (!fs.existsSync(epub)) errors.push(`Kệ Đang đọc: '${slug}' thiếu book.epub`);
    else if (fs.statSync(epub).size > MAX_EPUB_BYTES) errors.push(`Kệ Đang đọc: '${slug}/book.epub' nặng hơn 25 MB`);
    if (info.cover) {
      const cover = path.join(dir, info.cover);
      if (!fs.existsSync(cover)) errors.push(`Kệ Đang đọc: '${slug}' thiếu ảnh bìa ${info.cover}`);
      else if (fs.statSync(cover).size > 300 * 1024) errors.push(`Kệ Đang đọc: '${slug}' ảnh bìa nặng hơn 300 KB`);
    }
    if (!shelfHtml.includes(`href="doc.html?sach=${slug}"`)) errors.push(`Trang kệ thiếu sách '${slug}'`);
  }
}

// ---------- 4. Máy chủ với GitHub giả ----------
// info.json của sách đã có trên kệ (GitHub giả trả về)
const OLD_INFO = { title: "Mùa mưa", author: "Tô Hoài", lang: "vi", added: "01/12/2026", cover: "cover.jpg" };
// existing = các thư mục đã có trên kệ (dang-doc/<slug>)
function fakeGithub(existing = []) {
  const calls = [];
  const fetchFn = async (url, opts) => {
    const p = url.replace("https://api.github.com/repos/whitemathuat/whitemathuat-library", "");
    const raw = opts.body == null ? null : typeof opts.body === "string" ? opts.body : await new Response(opts.body).text();
    calls.push({ method: opts.method, path: p, raw, body: raw && p !== "/git/blobs" ? JSON.parse(raw) : null });
    const reply = (data, status = 200) => new Response(JSON.stringify(data), { status });
    const dir = opts.method === "GET" && p.match(/^\/contents\/dang-doc\/([^/?]+)(\/info\.json)?\?/);
    if (dir) {
      if (!existing.includes(dir[1])) return reply({ message: "Not Found" }, 404);
      if (dir[2]) return reply({ content: Buffer.from(JSON.stringify(OLD_INFO)).toString("base64") });
      return reply(["book.epub", "info.json", "cover.jpg"].map((n) => ({ type: "file", path: `dang-doc/${dir[1]}/${n}` })));
    }
    if (opts.method === "GET" && p.startsWith("/git/ref/heads/")) return reply({ object: { sha: "cha" } });
    if (opts.method === "GET" && p.startsWith("/git/commits/")) return reply({ tree: { sha: "cay-cu" } });
    if (p === "/git/blobs") return reply({ sha: SHA }, 201);
    if (p === "/git/trees") return reply({ sha: "cay-moi" }, 201);
    if (p === "/git/commits") return reply({ sha: "commit-moi" }, 201);
    if (opts.method === "PATCH") return reply({});
    return reply({ message: "?" }, 500);
  };
  return { calls, fetchFn };
}

async function call(handler, endpoint, body, { base = MAIN, env = { GITHUB_TOKEN: "token-thu" }, headers = {}, method = "POST", github = fakeGithub() } = {}) {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  const request = new Request(base + endpoint, {
    method,
    headers: { "Content-Type": "application/json", "Content-Length": String(Buffer.byteLength(text)), ...headers },
    body: method === "POST" ? text : undefined,
  });
  const res = await handler(request, env, github.fetchFn);
  return { status: res.status, data: await res.json(), calls: github.calls };
}

// Kho R2 giả (giống Cloudflare R2 vừa đủ để thử): key -> dữ liệu (hoặc { length } để giả file to)
export function fakeR2(files = {}) {
  const store = new Map(Object.entries(files));
  return {
    store,
    async put(key, stream) {
      store.set(key, new Uint8Array(await new Response(stream).arrayBuffer()));
    },
    head: async (key) => (store.has(key) ? { size: store.get(key).length } : null),
    get: async (key) => (store.has(key) ? { body: store.get(key), size: store.get(key).length } : null),
    deletes: [], // mỗi lần gọi delete: số file (R2 thật nhận một tên hoặc một danh sách tối đa 1000 tên)
    async delete(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      if (list.length > 1000) throw new Error("R2 chỉ xóa tối đa 1000 file mỗi lần");
      this.deletes.push(list.length);
      for (const k of list) store.delete(k);
    },
    async list({ prefix = "", cursor, limit = 1000 } = {}) {
      const all = [...store].filter(([k]) => k.startsWith(prefix)).map(([key, v]) => ({ key, size: v.length }));
      const from = Number(cursor ?? 0);
      const truncated = from + limit < all.length;
      return { objects: all.slice(from, from + limit), truncated, cursor: truncated ? String(from + limit) : undefined };
    },
  };
}

// Gửi file EPUB (thân = nguyên file) tới /api/upload-epub?sach=<slug>
async function uploadCall(slug, bytes, { base = MAIN, env, headers = {}, method = "POST", github = fakeGithub() } = {}) {
  const request = new Request(`${base}upload-epub?sach=${slug}`, {
    method,
    headers: { "Content-Type": EPUB_TYPE, "Content-Length": String(bytes.length), ...headers },
    body: method === "POST" ? bytes : undefined,
  });
  const res = await handleUpload(request, env, github.fetchFn);
  return { status: res.status, data: await res.json(), calls: github.calls };
}

async function checkServer(errors) {
  const expect = (name, got, want) => {
    if (got !== want) errors.push(`Máy chủ Đang đọc, "${name}": ra ${got}, cần ${want}`);
  };
  const epub = new Uint8Array(makeEpub({ title: "A", author: "B", chapters: CHAPTERS.slice(0, 1) }));
  const envWith = (r2) => ({ GITHUB_TOKEN: "token-thu", SACH_EPUB: r2 });

  // Gửi file: các trường hợp phải bị chặn
  const badUploads = [
    ["thiếu chìa khóa GitHub", "mua-mua", epub, { env: { SACH_EPUB: fakeR2() } }, 503],
    ["chưa gắn kho R2", "mua-mua", epub, { env: { GITHUB_TOKEN: "t" } }, 503],
    ["địa chỉ lạ", "mua-mua", epub, { base: "http://localhost/api/" }, 403],
    ["trang khác gửi thay", "mua-mua", epub, { headers: { Origin: "https://trang-la.com" } }, 403],
    ["không phải kiểu EPUB", "mua-mua", epub, { headers: { "Content-Type": "text/plain" } }, 415],
    ["cách gọi GET", "mua-mua", epub, { method: "GET" }, 405],
    ["tên thư mục kiểu ../", "..%2Ffunctions", epub, {}, 400],
    ["quá 25 MB", "mua-mua", epub, { headers: { "Content-Length": String(MAX_EPUB_BYTES + 1) } }, 413],
    ["không phải zip", "mua-mua", new TextEncoder().encode("xin chao"), {}, 400],
    ["trùng sách đã có", "mua-mua", epub, { github: fakeGithub(["mua-mua"]) }, 409],
    ["kho R2 gần đầy (9 GB)", "mua-mua", epub, { env: envWith(fakeR2({ "main/to.epub": { length: 9e9 - 10 } })) }, 507],
  ];
  for (const [name, slug, bytes, opts, want] of badUploads) {
    const r2 = fakeR2();
    const r = await uploadCall(slug, bytes, { env: envWith(r2), ...opts });
    expect(`gửi file: ${name}`, r.status, want);
    expect(`gửi file: ${name}: không để lại file trong kho`, r2.store.size, 0);
  }
  // Gửi file đúng (bản thử dev): R2 nhận nguyên văn ở ngăn "dev/"
  const r2 = fakeR2();
  const up = await uploadCall("mua-mua", epub, { base: DEV, env: envWith(r2) });
  expect("gửi file đúng", up.status, 200);
  expect("gửi file đúng: trả cỡ file", up.data.size, epub.length);
  expect("gửi file đúng: R2 nhận nguyên văn", Buffer.from(r2.store.get("dev/mua-mua.epub") ?? []).equals(Buffer.from(epub)), true);
  expect("gửi file đúng: không ghi gì lên GitHub", up.calls.every((c) => c.method === "GET"), true);

  // Trang đọc lấy file từ R2
  const read = (slug, base = DEV) => handleEpub(new Request(`${base}epub?sach=${slug}`), envWith(r2));
  const got = await read("mua-mua");
  expect("lấy sách từ R2", got.status, 200);
  expect("lấy sách từ R2: đúng file", Buffer.from(await got.arrayBuffer()).equals(Buffer.from(epub)), true);
  expect("lấy sách nhánh khác không thấy", (await read("mua-mua", MAIN)).status, 404);
  expect("lấy sách tên lạ", (await read("..%2Fx")).status, 400);

  // Lưu sách: các trường hợp phải bị chặn
  const save = (body, opts = {}) => call(handleReading, "save-reading", body, { env: envWith(r2), ...opts });
  const good = { slug: "mua-mua", title: "Mùa mưa", author: "Tô Hoài", lang: "vi", cover: JPEG };
  const badSaves = [
    ["tên thư mục kiểu ../", { ...good, slug: "../functions" }, {}, 400],
    ["ngôn ngữ lạ", { ...good, lang: "fr" }, { base: DEV }, 400],
    ["thiếu tên sách", { ...good, title: "  " }, { base: DEV }, 400],
    ["chưa gửi file EPUB", good, {}, 400], // file ở ngăn dev/, lưu từ trang chính -> không thấy
    ["chưa gắn kho R2", good, { base: DEV, env: { GITHUB_TOKEN: "t" } }, 503],
    ["bìa không phải JPEG", { ...good, cover: Buffer.from("png").toString("base64") }, { base: DEV }, 400],
    ["trùng sách đã có", good, { base: DEV, github: fakeGithub(["mua-mua"]) }, 409],
    ["trang khác gửi thay", good, { base: DEV, headers: { Origin: "https://trang-la.com" } }, 403],
    ["xóa sách không có", { slug: "khong-co", delete: true }, {}, 404],
    ["đổi ngôn ngữ sách không có", { slug: "khong-co", setLang: "en" }, {}, 404],
    ["đổi sang ngôn ngữ lạ", { slug: "mua-mua", setLang: "fr" }, { github: fakeGithub(["mua-mua"]) }, 400],
    ["đổi ngôn ngữ, tên thư mục kiểu ../", { slug: "../functions", setLang: "en" }, {}, 400],
  ];
  for (const [name, body, opts, want] of badSaves) {
    const r = await save(body, opts);
    expect(`lưu sách: ${name}`, r.status, want);
  }

  // Lưu đúng (bản thử dev -> nhánh dev): một commit gồm cover.jpg + info.json (file EPUB đã ở R2)
  const ok = await save(good, { base: DEV });
  expect("lưu sách đúng", ok.status, 200);
  const tree = ok.calls.find((c) => c.path === "/git/trees")?.body?.tree ?? [];
  expect("lưu sách đúng: các file", tree.map((t) => t.path).sort().join(","), "dang-doc/mua-mua/cover.jpg,dang-doc/mua-mua/info.json");
  expect("lưu sách đúng: vào nhánh dev", ok.calls.some((c) => c.method === "PATCH" && c.path === "/git/refs/heads/dev"), true);
  const infoBlob = ok.calls.find((c) => c.path === "/git/blobs" && c.raw.includes('"encoding":"utf-8"'));
  const info = infoBlob ? JSON.parse(JSON.parse(infoBlob.raw).content) : {};
  expect("lưu sách đúng: info.json", `${info.title}|${info.author}|${info.lang}|${info.cover}|${/^\d{2}\/\d{2}\/\d{4}$/.test(info.added)}|${info.storage}|${info.size}`, `Mùa mưa|Tô Hoài|vi|cover.jpg|true|r2|${epub.length}`);
  // Không có bìa: cover = null, chỉ có info.json
  const noCover = await save({ ...good, cover: undefined }, { base: DEV });
  const noCoverTree = noCover.calls.find((c) => c.path === "/git/trees")?.body?.tree ?? [];
  expect("lưu sách không bìa", noCoverTree.length, 1);

  // Xóa sách R2: commit bỏ thư mục trên GitHub + xóa hẳn file trong R2
  const delR2 = await save({ slug: "mua-mua", delete: true }, { base: DEV, github: fakeGithub(["mua-mua"]) });
  expect("xóa sách R2", delR2.status, 200);
  expect("xóa sách R2: file trong kho mất thật", r2.store.has(epubKey("dev", "mua-mua")), false);
  // File R2 sót lại (bước 2 lỗi), không có thư mục trên GitHub: vẫn xóa được, không commit gì
  r2.store.set(epubKey("main", "sot-lai"), new Uint8Array(5));
  const orphan = await save({ slug: "sot-lai", delete: true });
  expect("xóa file sót lại", orphan.status, 200);
  expect("xóa file sót lại: kho trống", r2.store.size, 0);
  expect("xóa file sót lại: không commit", orphan.calls.some((c) => c.path === "/git/commits"), false);

  // Xóa sách cũ (GitHub) khỏi kệ: một commit bỏ mọi file của thư mục
  const del = await save({ slug: "mua-mua", delete: true }, { github: fakeGithub(["mua-mua"]) }); // sách cũ, không có trong R2
  expect("xóa sách", del.status, 200);
  const delTree = del.calls.find((c) => c.path === "/git/trees")?.body?.tree ?? [];
  expect("xóa sách: bỏ cả 3 file", delTree.filter((t) => t.sha === null).length, 3);

  // Đổi ngôn ngữ: một commit chỉ sửa info.json, giữ nguyên tên, tác giả, ngày thêm, bìa
  const lang = await save({ slug: "mua-mua", setLang: "zh" }, { github: fakeGithub(["mua-mua"]) });
  expect("đổi ngôn ngữ", lang.status, 200);
  const langTree = lang.calls.find((c) => c.path === "/git/trees")?.body?.tree ?? [];
  expect("đổi ngôn ngữ: chỉ sửa info.json", langTree.map((t) => t.path).join(","), "dang-doc/mua-mua/info.json");
  const langBlob = lang.calls.find((c) => c.path === "/git/blobs");
  const newInfo = langBlob ? JSON.parse(JSON.parse(langBlob.raw).content) : {};
  expect("đổi ngôn ngữ: info.json mới", JSON.stringify(newInfo), JSON.stringify({ ...OLD_INFO, lang: "zh" }));
}

export async function checkDangDoc() {
  const errors = [];
  await checkEpubReading(errors);
  checkHelpers(errors);
  checkPagesAndShelf(errors);
  await checkServer(errors);
  return errors;
}
