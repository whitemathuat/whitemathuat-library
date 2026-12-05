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
import { openEpub, resolvePath, guessLang } from "../js/epub-book.js";
import { htmlToParagraphs, decodeEntities } from "../js/epub-text.js";
import * as helpers from "../js/dang-doc-helpers.js";
import { handleUpload, MAX_EPUB_BYTES, MAX_BODY_BYTES, BODY_START } from "../functions/api/upload-epub.js";
import { handleReading, LANGS } from "../functions/api/save-reading.js";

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
  expect("base64 từ data URL", helpers.base64FromDataUrl("data:application/epub+zip;base64,UEsDB"), "UEsDB");
  expect("giới hạn 25 MB giống máy chủ", helpers.MAX_EPUB_BYTES, MAX_EPUB_BYTES);
  expect("ngôn ngữ giống máy chủ", Object.keys(helpers.LANG_LABELS), LANGS);
  expect("đầu dữ liệu gửi lên giống máy chủ", BODY_START.startsWith(helpers.UPLOAD_HEAD), true);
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
    if (!fs.existsSync(epub)) errors.push(`Kệ Đang đọc: '${slug}' thiếu book.epub`);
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

async function checkServer(errors) {
  const expect = (name, got, want) => {
    if (got !== want) errors.push(`Máy chủ Đang đọc, "${name}": ra ${got}, cần ${want}`);
  };
  const epubBase64 = makeEpub({ title: "A", author: "B", chapters: CHAPTERS.slice(0, 1) }).toString("base64");
  const goodBody = `${helpers.UPLOAD_HEAD}${epubBase64}${helpers.UPLOAD_TAIL}`;
  const upload = (body, opts) => call(handleUpload, "upload-epub", body, opts);

  // Gửi file: các trường hợp phải bị chặn
  const badUploads = [
    ["thiếu chìa khóa GitHub", goodBody, { env: {} }, 503],
    ["địa chỉ lạ", goodBody, { base: "http://localhost/api/" }, 403],
    ["trang khác gửi thay", goodBody, { headers: { Origin: "https://trang-la.com" } }, 403],
    ["không phải JSON", goodBody, { headers: { "Content-Type": "text/plain" } }, 415],
    ["cách gọi GET", goodBody, { method: "GET" }, 405],
    ["quá 25 MB", goodBody, { headers: { "Content-Length": String(MAX_BODY_BYTES + 1) } }, 413],
    ["không phải zip", `${helpers.UPLOAD_HEAD}${Buffer.from("xin chao").toString("base64")}${helpers.UPLOAD_TAIL}`, {}, 400],
    ["dữ liệu lạ", '{"encoding":"utf-8","content":"x"}', {}, 400],
  ];
  for (const [name, body, opts, want] of badUploads) {
    const r = await upload(body, opts);
    expect(`gửi file: ${name}`, r.status, want);
  }
  // Gửi file đúng: GitHub nhận nguyên văn, trả về mã sha
  const up = await upload(goodBody);
  expect("gửi file đúng", up.status, 200);
  expect("gửi file đúng: trả mã", up.data.blob, SHA);
  const blobCall = up.calls.find((c) => c.path === "/git/blobs");
  expect("gửi file đúng: GitHub nhận nguyên văn", blobCall?.raw === goodBody, true);
  expect("gửi file đúng: chỉ một lần gọi GitHub", up.calls.length, 1);

  // Lưu sách: các trường hợp phải bị chặn
  const save = (body, opts) => call(handleReading, "save-reading", body, opts);
  const good = { slug: "mua-mua", title: "Mùa mưa", author: "Tô Hoài", lang: "vi", blob: SHA, cover: JPEG };
  const badSaves = [
    ["tên thư mục kiểu ../", { ...good, slug: "../functions" }, {}, 400],
    ["ngôn ngữ lạ", { ...good, lang: "fr" }, {}, 400],
    ["thiếu tên sách", { ...good, title: "  " }, {}, 400],
    ["thiếu mã file", { ...good, blob: "abc" }, {}, 400],
    ["bìa không phải JPEG", { ...good, cover: Buffer.from("png").toString("base64") }, {}, 400],
    ["trùng sách đã có", good, { github: fakeGithub(["mua-mua"]) }, 409],
    ["trang khác gửi thay", good, { headers: { Origin: "https://trang-la.com" } }, 403],
    ["xóa sách không có", { slug: "khong-co", delete: true }, {}, 404],
    ["đổi ngôn ngữ sách không có", { slug: "khong-co", setLang: "en" }, {}, 404],
    ["đổi sang ngôn ngữ lạ", { slug: "mua-mua", setLang: "fr" }, { github: fakeGithub(["mua-mua"]) }, 400],
    ["đổi ngôn ngữ, tên thư mục kiểu ../", { slug: "../functions", setLang: "en" }, {}, 400],
  ];
  for (const [name, body, opts, want] of badSaves) {
    const r = await save(body, opts);
    expect(`lưu sách: ${name}`, r.status, want);
  }

  // Lưu đúng (bản thử dev -> nhánh dev): một commit gồm book.epub (dùng lại mã), cover.jpg, info.json
  const ok = await save(good, { base: DEV });
  expect("lưu sách đúng", ok.status, 200);
  const tree = ok.calls.find((c) => c.path === "/git/trees")?.body?.tree ?? [];
  expect("lưu sách đúng: các file", tree.map((t) => t.path).sort().join(","), "dang-doc/mua-mua/book.epub,dang-doc/mua-mua/cover.jpg,dang-doc/mua-mua/info.json");
  expect("lưu sách đúng: book.epub dùng mã đã gửi", tree.find((t) => t.path.endsWith("book.epub"))?.sha, SHA);
  expect("lưu sách đúng: vào nhánh dev", ok.calls.some((c) => c.method === "PATCH" && c.path === "/git/refs/heads/dev"), true);
  const infoBlob = ok.calls.find((c) => c.path === "/git/blobs" && c.raw.includes('"encoding":"utf-8"'));
  const info = infoBlob ? JSON.parse(JSON.parse(infoBlob.raw).content) : {};
  expect("lưu sách đúng: info.json", `${info.title}|${info.author}|${info.lang}|${info.cover}|${/^\d{2}\/\d{2}\/\d{4}$/.test(info.added)}`, "Mùa mưa|Tô Hoài|vi|cover.jpg|true");
  // Không có bìa: cover = null, không có cover.jpg
  const noCover = await save({ ...good, cover: undefined });
  const noCoverTree = noCover.calls.find((c) => c.path === "/git/trees")?.body?.tree ?? [];
  expect("lưu sách không bìa", noCoverTree.length, 2);

  // Xóa khỏi kệ: một commit bỏ mọi file của thư mục
  const del = await save({ slug: "mua-mua", delete: true }, { github: fakeGithub(["mua-mua"]) });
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
