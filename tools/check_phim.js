// Kiểm tra trang từng phim (novels/<phim>/index.html, DECISIONS 22, 26):
// - đầu trang chung: "nhật ký xem phim", tên, đạo diễn, "xem … – …", điểm (+ DROP), 3 ô năm · tập/phút · thể loại,
//   chỉ có nút "Sửa" (không có tab), poster,
// - lá thư "Đôi lời muốn lói"; phim drop: lá thư "Vì sao drop" (drop.md) trước, review chỉ khi đã viết,
// - một phim đi trọn đường: npm run parse bỏ qua phim (không tạo notes.json), thư viện có thẻ vé + nút lọc,
//   link của thẻ trỏ đúng trang phim, các link trong trang phim trỏ tới file có thật.
// Phim mẫu nằm trong thư mục tạm (không bao giờ để phim thử trong novels/).
// Trả về danh sách lỗi (rỗng = ổn). Được gọi từ check.js, sau khi đã dựng lại trang.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ROOT_DIR, NOVELS_DIR, readText } from "./utils.js";
import { readBooks, parseReview } from "./books.js";
import { renderLibrary } from "./build_library.js";
import { renderPhimPage } from "./build_phim.js";
import { parseAllBooks } from "./parse_notebook.js";

// Thư mục mẫu tạm: 1 truyện (có file Kindle), 4 phim (xong, drop có review, drop chưa viết gì, thể loại dài).
function makeFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "trang-phim-mau-"));
  const add = (slug, files) => {
    fs.mkdirSync(path.join(dir, slug));
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, slug, name), text, "utf-8");
  };
  const notebook = readText(path.join(NOVELS_DIR, "even-better", "notebook.html"));
  add("truyen", { "notebook.html": notebook, "review.md": "added: 01/11/2026\ndate: 01/11/2026\n---\n" });
  add("phim-xong", {
    "review.md": "rating: 9\ntype: phim\nfrom: 02/12/2026\nto: 05/12/2026\ntitle: Mùa <Hè>\ndirector: Đạo diễn & A\nyear: 2024\nepisodes: 16\ngenre: Tình cảm\nadded: 05/12/2026\ndate: 05/12/2026\n---\nĐoạn một <b>.\nDòng hai.\n\nĐoạn hai.",
  });
  add("phim-drop", {
    "review.md": "type: phim\nstatus: drop\nfrom: 15/11/2026\nto: 20/11/2026\nstopped_at: tập <5>\ndrop_date: 20/11/2026\ntitle: Rừng Xanh\ndirector: Đạo diễn B\nyear: 2023\nepisodes: 12\ngenre: Trinh thám\nadded: 20/11/2026\ndate: 20/11/2026\n---\nVẫn muốn ghi vài dòng.",
    "drop.md": "Dài dòng <quá>.\n\nĐể sau & tính.\n",
  });
  add("phim-drop-trong", {
    "review.md": "type: phim\nstatus: drop\ntitle: Đêm Không Ngủ\nminutes: 118\nadded: 21/11/2026\ndate: 21/11/2026\n---\n",
  });
  add("phim-dai", {
    "review.md": "type: phim\nstatus: dang-doc\nfrom: 01/12/2026\ntitle: Phim Thể Loại Dài\ngenre: Tâm lý, chính kịch\nadded: 01/12/2026\ndate: 01/12/2026\n---\n",
  });
  return dir;
}

// Phần đầu trang và phần các lá thư
const headOf = (html) => (html.match(/<section class="book-head[^"]*">[\s\S]*?\n<\/section>/) ?? [""])[0];
const lettersOf = (html) => (html.match(/<div class="letters">[\s\S]*?\n<\/div>/) ?? [""])[0];

export function checkPhim() {
  const errors = [];
  const expect = (name, got, want) => {
    if (got !== want) errors.push(`Trang phim, "${name}": ra ${JSON.stringify(got)}, cần ${JSON.stringify(want)}`);
  };
  const missing = (text, parts) => parts.filter((p) => !text.includes(p)).join(" | ");

  // 1. Phim thật trong novels/ (nếu có): trang đã dựng đúng như hàm dựng trang
  for (const item of readBooks().filter((b) => b.type === "phim")) {
    const file = path.join(NOVELS_DIR, item.slug, "index.html");
    const same = fs.existsSync(file) && readText(file) === renderPhimPage(item, parseReview(path.join(NOVELS_DIR, item.slug)));
    expect(`novels/${item.slug}: trang phim đã dựng`, same, true);
  }

  const dir = makeFixture();
  try {
    // 2. npm run parse: chỉ đọc truyện, thư mục phim không có notes.json
    const log = console.log;
    console.log = () => {};
    try {
      parseAllBooks(dir);
    } finally {
      console.log = log;
    }
    expect("parse: truyện có notes.json", fs.existsSync(path.join(dir, "truyen", "notes.json")), true);
    expect("parse: phim không có notes.json", ["phim-xong", "phim-drop", "phim-drop-trong", "phim-dai"].some((s) => fs.existsSync(path.join(dir, s, "notes.json"))), false);

    // 3. Thư viện: thẻ vé + nút lọc Phim, link thẻ trỏ tới trang phim
    const items = readBooks(dir);
    expect("thư viện: số mục", items.length, 5);
    const lib = renderLibrary(items);
    expect("thư viện: nút lọc đếm phim", lib.includes('data-filter="phim" aria-pressed="false">Phim · 4</button>'), true);
    const card = (lib.match(/<a class="card ticket" data-type="phim"[^>]*href="([^"]+)"/) ?? [])[1];
    expect("thư viện: thẻ phim trỏ tới trang phim", card, "../novels/phim-xong/index.html");

    const page = (slug) => renderPhimPage(items.find((b) => b.slug === slug), parseReview(path.join(dir, slug)));

    // 4. Phim xem xong
    const xong = page("phim-xong");
    const head = headOf(xong);
    expect("xong: đầu trang thiếu", missing(head, [
      '<section class="book-head">',
      '<img src="cover.jpg" alt="Poster Mùa &lt;Hè&gt;">',
      '<p class="kicker">nhật ký xem phim</p>',
      "<h1>Mùa &lt;Hè&gt;</h1>",
      '<p class="author">Đạo diễn &amp; A</p>',
      '<p class="facts">xem 02/12 – 05/12/2026</p>',
      '<span class="rating">★ 9 / 10</span>',
      "<li><b>2024</b><span>năm</span></li>",
      "<li><b>16</b><span>tập</span></li>",
      "<li><b>Tình cảm</b><span>thể loại</span></li>",
      '<a class="edit-book" href="../../books/add.html?sua=phim-xong">Sửa</a>',
    ]), "");
    const order = ['class="kicker"', "<h1>", 'class="author"', 'class="facts"', 'class="rating"', 'class="stats"', 'class="edit-book"'].map((p) => head.indexOf(p));
    expect("xong: đầu trang đúng thứ tự", order.every((at, i) => at >= 0 && (i === 0 || at > order[i - 1])), true);
    expect("xong: không có tab", xong.includes("data-tab"), false);
    expect("xong: trang phim (viền vàng)", xong.includes('<main class="book film">'), true);
    const letters = lettersOf(xong);
    expect("xong: lá thư review", missing(letters, [
      '<article class="letter review">',
      "<h2>Đôi lời muốn lói</h2>",
      '<p class="letter-date">viết ngày 05/12/2026</p>',
      "<p>Đoạn một &lt;b&gt;.<br>Dòng hai.</p>",
      "<p>Đoạn hai.</p>",
      '<p class="sign">— white</p>',
    ]), "");
    expect("xong: không có lá thư drop", letters.includes("Vì sao drop"), false);

    // 5. Phim drop có review: "Vì sao drop" trước, review sau; poster đen trắng; nhãn DROP
    const drop = page("phim-drop");
    expect("drop: đầu trang", missing(headOf(drop), [
      '<section class="book-head head-dropped">',
      '<span class="mini-drop">DROP · tập &lt;5&gt;</span>',
      '<p class="facts">xem 15/11 – 20/11/2026</p>',
    ]), "");
    const dLetters = lettersOf(drop);
    expect("drop: lá thư Vì sao drop", missing(dLetters, [
      '<article class="letter drop">',
      "<h2>Vì sao drop</h2>",
      '<p class="letter-date">dừng ở tập &lt;5&gt; · 20/11/2026</p>',
      "<p>Dài dòng &lt;quá&gt;.</p>",
      "<p>Để sau &amp; tính.</p>",
      "<p>Vẫn muốn ghi vài dòng.</p>",
    ]), "");
    expect("drop: Vì sao drop đứng trước review", dLetters.indexOf("Vì sao drop") >= 0 && dLetters.indexOf("Vì sao drop") < dLetters.indexOf("Đôi lời muốn lói"), true);

    // 6. Phim drop chưa viết gì: chỉ một lá thư "Vì sao drop" với lời nhắc; phim lẻ = phút
    const empty = page("phim-drop-trong");
    const eLetters = lettersOf(empty);
    expect("drop trống: chỉ một lá thư", (eLetters.match(/<article /g) ?? []).length, 1);
    expect("drop trống: chưa ghi lý do", eLetters.includes('<p class="muted">Chưa ghi lý do.</p>'), true);
    expect("drop trống: không có dòng ngày", eLetters.includes("letter-date"), false);
    expect("drop trống: 3 ô số", missing(headOf(empty), ["<li><b>—</b><span>năm</span></li>", "<li><b>118</b><span>phút</span></li>", "<li><b>—</b><span>thể loại</span></li>"]), "");
    expect("drop trống: không có dòng xem", headOf(empty).includes('class="facts"'), false);

    // 7. Đang xem + thể loại dài: chữ nhỏ lại; chưa viết review thì lời nhắc
    const dai = page("phim-dai");
    expect("đang xem: nhãn + ngày", missing(headOf(dai), ['<span class="mini-status">Đang xem</span>', '<p class="facts">xem từ 01/12/2026</p>']), "");
    expect("thể loại dài: chữ nhỏ", headOf(dai).includes('<li class="long"><b>Tâm lý, chính kịch</b>'), true);
    expect("chưa viết review", lettersOf(dai).includes('<p class="muted">Chưa viết gì cả.</p>'), true);

    // 8. Mọi link trong trang phim (đặt ở novels/<phim>/) trỏ tới file có thật (trừ poster của phim mẫu)
    const where = path.join(NOVELS_DIR, "phim-xong");
    for (const [, link] of xong.matchAll(/(?:href|src)="([^"]*)"/g)) {
      if (link === "cover.jpg" || /^(https?:|#)/.test(link)) continue;
      const target = path.resolve(where, link.split("?")[0]);
      if (!fs.existsSync(target)) errors.push(`Trang phim: link hỏng -> ${link}`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  // 9. CSS có luật cho trang phim
  const css = readText(path.join(ROOT_DIR, "css", "detail.css"));
  expect("css/detail.css thiếu luật", [".film .book-cover img", ".stats li.long b", ".letter ", ".letter-date", ".sign"].filter((r) => !css.includes(r)).join(" | "), "");
  return errors;
}
