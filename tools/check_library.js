// Kiểm tra trang thư viện (books/index.html): truyện + phim chung một trang (DECISIONS 22, 24).
// - nút xếp "Mới thêm" / "A → Z" và nút lọc "Tất cả / Truyện / Phim",
// - đọc các khóa mới trong review.md (type, status, from/to, stopped_at, ...),
// - thẻ truyện (thẻ mượn), thẻ phim (vé), thẻ drop, dựng từ thư mục mẫu tạm (không đụng novels/),
// - chạy thử js/library-sort.js trên một trang giả.
// Trả về danh sách lỗi (rỗng = ổn). Được gọi từ check.js, sau khi đã dựng lại trang.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ROOT_DIR, readText } from "./utils.js";
import { readBooks, readTruyen, sortNewest, sortByTitle, isPhimFolder, statusLabel, dateLine } from "./books.js";
import { renderLibrary } from "./build_library.js";

// Thư mục mẫu tạm: 2 truyện + 2 phim (1 phim drop). Trả về đường dẫn thư mục.
function makeFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "thu-vien-mau-"));
  const notes = (title) => JSON.stringify({ title, author: "Tác giả", sections: [{ title: "1", entries: [{ type: "pair" }, { type: "highlight" }] }] });
  const add = (slug, files) => {
    fs.mkdirSync(path.join(dir, slug));
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, slug, name), text, "utf-8");
  };
  add("truyen-dang-doc", {
    "notes.json": notes("Truyện Đang Đọc"),
    "review.md": "status: dang-doc\nfrom: 12/10/2026\nto: 30/10/2026\nadded: 01/11/2026\ndate: 01/11/2026\n---\n",
  });
  // Truyện có notes.json thì vẫn là truyện dù ghi "type: phim"; trạng thái viết sai = "xong"
  add("truyen-la", {
    "notes.json": notes("Truyện Lạ"),
    "review.md": "type: phim\nstatus: abc\nadded: 02/11/2026\ndate: 02/11/2026\n---\n",
  });
  add("phim-bo", {
    "review.md": "type: phim\ntitle: Mùa <Hè>\ndirector: Đạo diễn A\nyear: 2024\nepisodes: 16\ngenre: Tình cảm\nstatus: dang-doc\nfrom: 02/12/2026\nrating: 9\nadded: 03/12/2026\ndate: 03/12/2026\n---\nĐôi lời.",
  });
  add("phim-drop", {
    "review.md": "type: phim\ntitle: Đêm Không Ngủ\ndirector: Đạo diễn C\nyear: 2022\nminutes: 118\nstatus: drop\nstopped_at: phút 45\ndrop_date: 21/11/2026\nfrom: 21/11/2025\nto: 21/11/2026\nadded: 21/11/2026\ndate: 21/11/2026\n---\n",
    "drop.md": "Chưa đúng lúc.\nĐể sau.\n",
  });
  // Thư mục không có notes.json, cũng không phải phim: bỏ qua
  add("rong", { "review.md": "added: 01/01/2026\n---\n" });
  return dir;
}

// Trang giả tối thiểu để chạy js/library-sort.js (không cần trình duyệt).
function fakePage(types) {
  const attrs = (map) => ({ getAttribute: (k) => map[k] ?? null, setAttribute: (k, v) => { map[k] = String(v); } });
  const cards = types.map((type, i) => ({ ...attrs({ "data-type": type, "data-new": String(i), "data-az": String(types.length - 1 - i) }), hidden: false, name: `${type}${i}` }));
  const grid = {
    children: [...cards],
    querySelectorAll: () => [...grid.children],
    appendChild(card) { grid.children = grid.children.filter((c) => c !== card).concat(card); },
  };
  const empty = { hidden: true };
  const button = (attr, value) => {
    const b = { ...attrs({ [attr]: value }), handlers: [], addEventListener: (_, fn) => b.handlers.push(fn) };
    b.click = () => b.handlers.forEach((fn) => fn());
    return b;
  };
  const sortButtons = [button("data-sort", "new"), button("data-sort", "az")];
  const filterButtons = [button("data-filter", "all"), button("data-filter", "truyen"), button("data-filter", "phim")];
  const document = {
    getElementById: (id) => (id === "book-grid" ? grid : id === "grid-empty" ? empty : null),
    querySelectorAll: (sel) => (sel === ".sort button" ? sortButtons : sel === ".filter button" ? filterButtons : []),
  };
  const store = {};
  const localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } };
  new Function("document", "localStorage", readText(path.join(ROOT_DIR, "js", "library-sort.js")))(document, localStorage);
  const visible = () => grid.children.filter((c) => !c.hidden).map((c) => c.name).join(",");
  return { sortButtons, filterButtons, visible, empty, store };
}

export function checkLibrary() {
  const errors = [];
  const expect = (name, got, want) => {
    if (got !== want) errors.push(`Thư viện, "${name}": ra ${JSON.stringify(got)}, cần ${JSON.stringify(want)}`);
  };
  const slugs = (list) => list.map((b) => b.slug).join(",");

  // 1. Cách xếp, với sách giả
  const fake = [
    { slug: "d", title: "Dế mèn", added: "01/01/2026" },
    { slug: "dd", title: "Đại dương", added: "05/03/2026" },
    { slug: "a", title: "anh", added: "05/03/2026" },
    { slug: "z", title: "Zebra", added: "28/12/2025" },
  ];
  expect("Mới thêm (cùng ngày thì theo tên)", slugs(sortNewest(fake)), "a,dd,d,z");
  expect("A → Z (D trước Đ, không phân biệt hoa thường)", slugs(sortByTitle(fake)), "a,d,dd,z");

  // 2. Dòng ngày đọc/xem
  const line = (type, from, to) => dateLine({ type, from, to });
  expect("ngày: cùng năm", line("truyen", "12/10/2026", "30/10/2026"), "đọc 12/10 – 30/10/2026");
  expect("ngày: khác năm", line("phim", "30/12/2025", "02/01/2026"), "xem 30/12/2025 – 02/01/2026");
  expect("ngày: chỉ có từ", line("phim", "02/12/2026", ""), "xem 02/12/2026");
  expect("ngày: không có", line("truyen", "", ""), "");
  expect("ngày: đang đọc, chưa có ngày xong", dateLine({ type: "truyen", status: "dang-doc", from: "01/12/2026", to: "" }), "đọc từ 01/12/2026");

  // 3. Mỗi cuốn thật đều có ngày thêm sách đúng dạng trong review.md
  const books = readBooks();
  for (const b of books) {
    const review = readText(path.join(ROOT_DIR, "novels", b.slug, "review.md"));
    if (!/^added:\s*\d{1,2}\/\d{1,2}\/\d{4}\s*$/m.test(review.split("---")[0])) {
      errors.push(`novels/${b.slug}/review.md thiếu dòng "added: dd/mm/yyyy" (ngày thêm sách)`);
    }
  }

  // 4. Trang đã dựng: thẻ xếp sẵn theo "Mới thêm", số data-az đúng thứ tự tên, nút lọc + nút xếp + script
  const html = readText(path.join(ROOT_DIR, "books", "index.html"));
  const cardRe = /<a class="card (loan|ticket)( drop)?" data-type="(\w+)" data-new="(\d+)" data-az="(\d+)" href="\.\.\/novels\/([^/]+)\//g;
  const cards = [...html.matchAll(cardRe)].map((m) => ({ kind: m[1], type: m[3], new: Number(m[4]), az: Number(m[5]), slug: m[6] }));
  expect("số thẻ", cards.length, books.length);
  expect("thứ tự thẻ trên trang = Mới thêm", slugs(cards), slugs(sortNewest(books)));
  expect("data-new theo đúng thứ tự", cards.every((c, i) => c.new === i), true);
  expect("data-az = A → Z", slugs([...cards].sort((x, y) => x.az - y.az)), slugs(sortByTitle(books)));
  expect("truyện = thẻ mượn, phim = vé", cards.every((c) => (c.type === "phim") === (c.kind === "ticket")), true);
  expect("nút Mới thêm", html.includes('data-sort="new"'), true);
  expect("nút A → Z", html.includes('data-sort="az"'), true);
  expect("nút lọc Tất cả", html.includes(`data-filter="all" aria-pressed="true">Tất cả · ${books.length}<`), true);
  expect("nút lọc Truyện", html.includes(`data-filter="truyen" aria-pressed="false">Truyện · ${readTruyen().length}<`), true);
  expect("nút lọc Phim", html.includes('data-filter="phim"'), true);
  expect("có script lọc + xếp", html.includes('src="../js/library-sort.js"'), true);
  expect("đã bỏ kệ Sắp có", html.includes("card soon"), false);

  // 5. Thư mục mẫu: đọc khóa mới, dựng thẻ truyện / phim / drop
  const dir = makeFixture();
  try {
    const items = readBooks(dir);
    const get = (slug) => items.find((b) => b.slug === slug) ?? {};
    expect("mẫu: số mục (bỏ thư mục rỗng)", slugs(sortByTitle(items)), "phim-drop,phim-bo,truyen-dang-doc,truyen-la");
    expect("mẫu: truyện đang đọc", [get("truyen-dang-doc").type, get("truyen-dang-doc").status, statusLabel(get("truyen-dang-doc"))].join("|"), "truyen|dang-doc|Đang đọc");
    expect("mẫu: có notes.json = truyện, status sai = xong", [get("truyen-la").type, get("truyen-la").status].join("|"), "truyen|xong");
    const bo = get("phim-bo");
    expect("mẫu: phim bộ", [bo.type, bo.title, bo.author, bo.director, bo.year, bo.episodes, bo.genre, bo.status, statusLabel(bo), bo.data].join("|"), "phim|Mùa <Hè>|Đạo diễn A|Đạo diễn A|2024|16|Tình cảm|dang-doc|Đang xem|");
    const dr = get("phim-drop");
    expect("mẫu: phim drop", [dr.status, dr.stoppedAt, dr.dropDate, dr.minutes, dr.dropReason].join("|"), "drop|phút 45|21/11/2026|118|Chưa đúng lúc.\nĐể sau.");
    expect("mẫu: isPhimFolder (phim)", isPhimFolder(path.join(dir, "phim-bo")), true);
    expect("mẫu: isPhimFolder (truyện ghi type: phim)", isPhimFolder(path.join(dir, "truyen-la")), false);
    expect("mẫu: readTruyen", slugs(sortByTitle(readTruyen(dir))), "truyen-dang-doc,truyen-la");

    const page = renderLibrary(items);
    const card = (slug) => (page.match(new RegExp(`<a class="card[^"]*"[^>]*href="\\.\\./novels/${slug}/index\\.html">[\\s\\S]*?</a>`)) ?? [""])[0];
    expect("mẫu: nút lọc đếm đúng", ["Tất cả · 4<", "Truyện · 2<", "Phim · 2<"].every((t) => page.includes(t)), true);
    const t = card("truyen-dang-doc");
    expect("mẫu: thẻ truyện là thẻ mượn", t.startsWith('<a class="card loan" data-type="truyen"'), true);
    expect("mẫu: thẻ truyện có số liệu + ngày + trạng thái", ["<b>2</b> highlight", "<b>1</b> ghi chú", "đọc 12/10 – 30/10/2026", 'class="status s-dang-doc">Đang đọc<'].every((x) => t.includes(x)), true);
    const p = card("phim-bo");
    expect("mẫu: thẻ phim là vé", p.startsWith('<a class="card ticket" data-type="phim"'), true);
    expect("mẫu: thẻ phim có tên (đã thoát ký tự), đạo diễn, năm, tập, ngày xem", ["<h3>Mùa &lt;Hè&gt;</h3>", "Đạo diễn A", "năm <b>2024</b>", "<b>16</b> tập", "xem từ 02/12/2026", "Đang xem", "★ 9 / 10", 'alt="Poster Mùa &lt;Hè&gt;"'].every((x) => p.includes(x)), true);
    const d = card("phim-drop");
    expect("mẫu: thẻ drop", d.startsWith('<a class="card ticket drop" data-type="phim"'), true);
    expect("mẫu: thẻ drop có nhãn DROP + dừng ở", ['<span class="drop-label">DROP</span>', "dừng ở <b>phút 45</b>", "xem 21/11/2025 – 21/11/2026"].every((x) => d.includes(x)), true);
    expect("mẫu: thẻ drop không có nhãn trạng thái", d.includes('class="status'), false);
    expect("mẫu: thẻ truyện đã xong", card("truyen-la").includes('class="status s-xong">Đã xong<'), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  // 6. Chạy js/library-sort.js trên trang giả: lọc và xếp dùng cùng lúc
  try {
    const pg = fakePage(["truyen", "phim", "truyen"]);
    expect("script: ban đầu hiện hết", pg.visible(), "truyen0,phim1,truyen2");
    pg.filterButtons[2].click();
    expect("script: lọc Phim", pg.visible(), "phim1");
    expect("script: nút Phim được chọn", pg.filterButtons[2].getAttribute("aria-pressed"), "true");
    pg.sortButtons[1].click();
    pg.filterButtons[1].click();
    expect("script: A → Z + lọc Truyện", pg.visible(), "truyen2,truyen0");
    expect("script: nhớ lựa chọn", `${pg.store["library-sort"]}|${pg.store["library-filter"]}`, "az|truyen");
    const none = fakePage(["truyen"]);
    none.filterButtons[2].click();
    expect("script: không có phim thì hiện lời báo", none.empty.hidden, false);
  } catch (e) {
    errors.push(`Thư viện: chạy js/library-sort.js bị lỗi (${e.message})`);
  }

  return errors;
}
