// Kiểm tra trang từng truyện (novels/<sách>/index.html), DECISIONS 22, 25:
// - đầu trang chung (tools/detail_head.js): tên → tác giả → dòng ngày đọc → điểm (+ nhãn) → 3 ô số,
// - truyện drop: nhãn "DROP · …", bìa đen trắng, thẻ "Vì sao drop" trong tab "Thông tin",
// - truyện đang đọc: "đọc từ …" + nhãn "Đang đọc",
// - chữ lạ (< > &) được thoát, không làm vỡ trang.
// Truyện mẫu nằm trong thư mục tạm (không đụng novels/).
// Trả về danh sách lỗi (rỗng = ổn). Được gọi từ check.js, sau khi đã dựng lại trang.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ROOT_DIR, NOVELS_DIR, readText } from "./utils.js";
import { readTruyen, parseReview, hasNotes } from "./books.js";
import { renderDetailPage } from "./build_detail.js";

// Thư mục mẫu tạm: 1 truyện drop, 1 truyện drop không ghi gì thêm, 1 truyện đang đọc.
function makeFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "trang-truyen-mau-"));
  const notes = (title) => JSON.stringify({ title, author: "Tác <giả>", sections: [{ title: "1", entries: [{ type: "pair", highlight: "a", note: "b", location: 1 }, { type: "highlight", text: "c", location: 2 }] }] });
  const add = (slug, files) => {
    fs.mkdirSync(path.join(dir, slug));
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, slug, name), text, "utf-8");
  };
  add("drop", {
    "notes.json": notes("Giam <Cầm>"),
    "review.md": "status: drop\nstopped_at: chương <12>\ndrop_date: 08/11/2026\nfrom: 01/11/2026\nto: 08/11/2026\nrating: 6\nadded: 01/11/2026\ndate: 08/11/2026\n---\nCảm nhận.",
    "drop.md": "Chậm quá <script>.\nĐể dành.\n\nĐoạn hai & hết.\n",
  });
  add("drop-trong", {
    "notes.json": notes("Drop Trống"),
    "review.md": "status: drop\nadded: 01/11/2026\ndate: 01/11/2026\n---\n",
  });
  add("dang-doc", {
    "notes.json": notes("Đang Đọc"),
    "review.md": "status: dang-doc\nfrom: 01/12/2026\nadded: 01/12/2026\ndate: 01/12/2026\n---\n",
  });
  return dir;
}

// Phần đầu trang (<section class="book-head ...">…</section>) và tab "Thông tin"
const headOf = (html) => (html.match(/<section class="book-head[^"]*">[\s\S]*?\n<\/section>/) ?? [""])[0];
const infoOf = (html) => (html.match(/<section class="tab-panel info" id="tab-info" hidden>[\s\S]*?\n<\/section>/) ?? [""])[0];

export function checkDetail() {
  const errors = [];
  const expect = (name, got, want) => {
    if (got !== want) errors.push(`Trang truyện, "${name}": ra ${JSON.stringify(got)}, cần ${JSON.stringify(want)}`);
  };
  const hasAll = (text, parts) => parts.filter((p) => !text.includes(p));

  // 1. Trang thật: đầu trang đủ phần, theo đúng thứ tự; không drop thì không có thẻ "Vì sao drop"
  // (truyện không có file Kindle: xem tools/check_plain_truyen.js)
  for (const b of readTruyen().filter(hasNotes)) {
    const name = `novels/${b.slug}`;
    const html = readText(path.join(NOVELS_DIR, b.slug, "index.html"));
    const head = headOf(html);
    const order = ['class="kicker"', "<h1>", 'class="author"', 'class="rating', 'class="stats"', 'data-tab="tab-notes"', 'class="edit-book"'].map((p) => head.indexOf(p));
    expect(`${name}: đầu trang đủ phần, đúng thứ tự`, order.every((at, i) => at >= 0 && (i === 0 || at > order[i - 1])), true);
    expect(`${name}: 3 ô số`, (head.match(/<li><b>/g) ?? []).length, 3);
    expect(`${name}: số highlight`, head.includes(`<li><b>${b.highlights}</b><span>highlight</span></li>`), true);
    expect(`${name}: dòng ngày chỉ khi có ngày`, head.includes('class="facts"'), Boolean(b.from || b.to));
    expect(`${name}: thẻ Vì sao drop chỉ khi drop`, html.includes('class="info-card drop"'), b.status === "drop");
  }

  // 2. Truyện mẫu
  const dir = makeFixture();
  try {
    const books = readTruyen(dir);
    const page = (slug) => renderDetailPage(books.find((b) => b.slug === slug), parseReview(path.join(dir, slug)));

    const drop = page("drop");
    const head = headOf(drop);
    const info = infoOf(drop);
    const missHead = hasAll(head, [
      '<section class="book-head head-dropped">',
      "<h1>Giam &lt;Cầm&gt;</h1>",
      '<p class="author">Tác &lt;giả&gt;</p>',
      '<p class="facts">đọc 01/11 – 08/11/2026</p>',
      '<p class="rating-line"><span class="mini-drop">DROP · chương &lt;12&gt;</span> <span class="rating">★ 6 / 10</span></p>',
      'alt="Bìa Giam &lt;Cầm&gt;"',
    ]);
    expect("drop: đầu trang thiếu", missHead.join(" | "), "");
    expect("drop: tác giả → ngày → điểm", head.indexOf('class="author"') < head.indexOf('class="facts"') && head.indexOf('class="facts"') < head.indexOf('class="rating-line"'), true);
    const missInfo = hasAll(info, [
      '<div class="info-card drop">',
      "<h3>Vì sao drop</h3>",
      '<p class="muted drop-when">dừng ở chương &lt;12&gt; · 08/11/2026</p>',
      '<p class="drop-reason">Chậm quá &lt;script&gt;.<br>Để dành.</p>',
      '<p class="drop-reason">Đoạn hai &amp; hết.</p>',
      "<p>Cảm nhận.</p>",
    ]);
    expect("drop: tab Thông tin thiếu", missInfo.join(" | "), "");
    expect("drop: thẻ Vì sao drop nằm giữa Đọc truyện và review", info.indexOf("Đọc truyện") < info.indexOf("Vì sao drop") && info.indexOf("Vì sao drop") < info.indexOf("Đôi lời muốn lói"), true);
    expect("drop: không có <script> lạ", drop.includes("<script>."), false);

    const empty = page("drop-trong");
    expect("drop trống: chỉ chữ DROP", headOf(empty).includes('<span class="mini-drop">DROP</span> <span class="rating none">chưa chấm</span>'), true);
    expect("drop trống: không có dòng ngày", headOf(empty).includes('class="facts"'), false);
    expect("drop trống: không có dòng dừng ở", infoOf(empty).includes("drop-when"), false);
    expect("drop trống: chưa ghi lý do", infoOf(empty).includes("Chưa ghi lý do."), true);

    const reading = page("dang-doc");
    const rHead = headOf(reading);
    expect("đang đọc: đọc từ", rHead.includes('<p class="facts">đọc từ 01/12/2026</p>'), true);
    expect("đang đọc: nhãn", rHead.includes('<span class="mini-status">Đang đọc</span>'), true);
    expect("đang đọc: bìa màu, không thẻ drop", rHead.includes("head-dropped") || reading.includes('class="info-card drop"'), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  // 3. CSS có luật cho các phần mới
  const css = readText(path.join(ROOT_DIR, "css", "detail.css"));
  const missCss = [".facts", ".mini-drop", ".mini-status", ".head-dropped .book-cover img", ".info-card.drop ~ .review", ".drop-reason"].filter((r) => !css.includes(r));
  expect("css/detail.css thiếu luật", missCss.join(" | "), "");
  return errors;
}
