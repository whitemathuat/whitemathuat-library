// Kiểm tra truyện KHÔNG có file Kindle (DECISIONS 29 bước 1, DECISIONS 30):
// - tools/books.js đọc tên + tác giả gõ tay trong review.md (title:, author:), không có ghi chú (data = null),
// - thẻ thư viện ghi "chưa có highlight" (drop thì vẫn "dừng ở …"),
// - trang truyện: không có tab Annotation, dòng "chưa có highlight." thay 3 ô số, tab "Thông tin" mở sẵn,
//   nút vàng "Nghe lại trên kệ Đang đọc" chỉ khi kệ có cuốn cùng tên thư mục,
// - truyện Kindle vẫn y như cũ; thư mục chỉ có notebook.html (chưa parse) không bị coi là truyện gõ tay,
// - trang chủ không lỗi khi có truyện không ghi chú,
// - trang Thêm/Sửa (js/add-book-helpers.js) giữ tên + tác giả gõ tay; máy chủ lưu (GitHub giả) đúng luật.
// Truyện mẫu nằm trong thư mục tạm (không đụng novels/). Trả về danh sách lỗi (rỗng = ổn). Gọi từ check.js.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ROOT_DIR, NOVELS_DIR, readText } from "./utils.js";
import { readBooks, readTruyen, parseReview, isPlainTruyenFolder, isPhimFolder, hasNotes } from "./books.js";
import { renderCard } from "./build_library.js";
import { renderDetailPage, isOnShelf } from "./build_detail.js";
import { quoteChoices } from "./build_home.js";
import { cleanReview, reviewToForm, sameReview, reviewProblem } from "../js/add-book-helpers.js";
import { parseReviewText } from "../js/review.js";
import { handleSave, makeReviewMd, todayVN } from "../functions/api/save-book.js";
import { fakeGithub } from "./check_save.js";

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString("base64");

// Thư mục mẫu: 2 truyện gõ tay (1 đã xong, 1 drop), 1 truyện Kindle, 1 thư mục chỉ có notebook.html, 1 phim.
function makeFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "truyen-khong-kindle-"));
  const add = (slug, files) => {
    fs.mkdirSync(path.join(dir, slug));
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, slug, name), text, "utf-8");
  };
  add("gio-nam", {
    "review.md": "link: https://a.com/x | Chính văn\nrating: 8\nfrom: 01/12/2026\nto: 05/12/2026\ntitle: Gió <Nam>\nauthor: Ai & đó\nadded: 05/12/2026\ndate: 05/12/2026\n---\nHay.\n",
  });
  add("dem-khong-trang", {
    "review.md": "status: drop\nstopped_at: chương 12\ndrop_date: 05/12/2026\ntitle: Đêm Không Trăng\nauthor: Ai đó\nadded: 01/12/2026\ndate: 05/12/2026\n---\n",
    "drop.md": "Chậm quá.\n",
  });
  add("kindle", {
    "notes.json": JSON.stringify({ title: "Có Kindle", author: "B", sections: [{ title: "1", entries: [{ type: "pair", highlight: "Một câu highlight đủ dài để làm câu hôm nay.", note: "ghi chú", location: 3 }] }] }),
    "review.md": "added: 01/11/2026\ndate: 01/11/2026\n---\n",
  });
  add("chua-parse", { "notebook.html": '<div class="bookTitle">X</div>', "review.md": "title: X\n---\n" });
  add("phim", { "review.md": "type: phim\ntitle: Phim\ndirector: C\n---\n" });
  add("rong", { "review.md": "added: 01/01/2026\n---\n" }); // không tên, không Kindle: bị bỏ qua như trước
  return dir;
}

// Gửi một yêu cầu lưu giả lên /api/save-book (bản thử dev); trả về { status, message, files: { tên file: nội dung } }.
async function save(body, github = fakeGithub()) {
  const req = new Request("https://dev.whitemathuat-library.pages.dev/api/save-book", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://dev.whitemathuat-library.pages.dev" },
    body: JSON.stringify(body),
  });
  const res = await handleSave(req, { GITHUB_TOKEN: "token-thu" }, github.fetchFn);
  const data = await res.json();
  // Nội dung các file đã ghi: blob gửi lên theo đúng thứ tự cây file
  const blobs = github.calls.filter((c) => c.path === "/git/blobs").map((c) => c.body.content);
  const tree = github.calls.find((c) => c.path === "/git/trees")?.body.tree ?? [];
  const files = {};
  let i = 0;
  for (const t of tree) files[t.path.split("/").pop()] = t.sha === null ? "(xóa)" : blobs[i++];
  return { status: res.status, message: data.message, files };
}

export async function checkPlainTruyen() {
  const errors = [];
  const expect = (name, got, want) => {
    if (JSON.stringify(got) !== JSON.stringify(want)) errors.push(`Truyện không Kindle, "${name}": ra ${JSON.stringify(got)}, cần ${JSON.stringify(want)}`);
  };

  // 1. Đọc dữ liệu, thẻ thư viện, trang truyện (thư mục mẫu)
  const dir = makeFixture();
  try {
    const books = readBooks(dir);
    const find = (slug) => books.find((b) => b.slug === slug);
    const gio = find("gio-nam");
    const dem = find("dem-khong-trang");
    const kindle = find("kindle");
    expect("đọc: các mục", books.map((b) => `${b.slug}:${b.type}`).sort(), ["dem-khong-trang:truyen", "gio-nam:truyen", "kindle:truyen", "phim:phim"]);
    expect("đọc: tên, tác giả gõ tay", [gio?.title, gio?.author, gio?.highlights, gio?.chapters, gio?.data], ["Gió <Nam>", "Ai & đó", 0, 0, null]);
    expect("đọc: có ghi chú", [hasNotes(gio), hasNotes(kindle)], [false, true]);
    expect("thư mục: truyện gõ tay", [isPlainTruyenFolder(path.join(dir, "gio-nam")), isPhimFolder(path.join(dir, "gio-nam"))], [true, false]);
    expect("thư mục: chưa parse / phim / Kindle không phải truyện gõ tay", ["chua-parse", "phim", "kindle", "rong"].map((s) => isPlainTruyenFolder(path.join(dir, s))), [false, false, false, false]);
    expect("readTruyen có truyện gõ tay", readTruyen(dir).map((b) => b.slug).sort(), ["dem-khong-trang", "gio-nam", "kindle"]);
    expect("trang chủ: câu hôm nay bỏ qua truyện không ghi chú", quoteChoices(books.filter((b) => b.type === "truyen")).length, 1);

    // Thẻ thư viện
    const card = renderCard(gio, { new: 0, az: 0 });
    expect("thẻ: chưa có highlight", card.includes('<p class="meta"><span class="none-hl">chưa có highlight</span><br>đọc 01/12 – 05/12/2026<br><span class="status s-xong">Đã xong</span></p>'), true);
    expect("thẻ: tên + tác giả thoát ký tự", card.includes("<h3>Gió &lt;Nam&gt;</h3>") && card.includes('<p class="author">Ai &amp; đó</p>'), true);
    const dropCard = renderCard(dem, { new: 1, az: 1 });
    expect("thẻ drop: vẫn ghi dừng ở", [dropCard.includes("dừng ở <b>chương 12</b>"), dropCard.includes("none-hl")], [true, false]);
    expect("thẻ Kindle: như cũ", renderCard(kindle, { new: 2, az: 2 }).includes('<span class="nw"><b>1</b> highlight</span> · <span class="nw"><b>1</b> ghi chú</span>'), true);

    // Trang truyện không có highlight
    const page = renderDetailPage(gio, parseReview(path.join(dir, "gio-nam")), false);
    expect("trang: không có tab Annotation", [page.includes('id="tab-notes"'), page.includes("data-tab="), page.includes('class="stats"')], [false, false, false]);
    expect("trang: dòng chưa có highlight", page.includes('<p class="no-hl">chưa có highlight.</p>'), true);
    expect("trang: tab Thông tin mở sẵn", page.includes('<section class="tab-panel info" id="tab-info">'), true);
    expect("trang: nút Sửa", page.includes('<div class="head-actions"><a class="edit-book" href="../../books/add.html?sua=gio-nam">Sửa</a></div>'), true);
    expect("trang: tên, tác giả", page.includes("<h1>Gió &lt;Nam&gt;</h1>") && page.includes('<p class="author">Ai &amp; đó</p>'), true);
    expect("trang: điểm → dòng chưa có highlight → nút", page.indexOf('class="rating"') < page.indexOf("no-hl") && page.indexOf("no-hl") < page.indexOf("head-actions"), true);
    expect("trang: không trên kệ thì không có nút Nghe lại", page.includes("listen-again"), false);
    const shelf = renderDetailPage(gio, parseReview(path.join(dir, "gio-nam")), true);
    expect("trang: trên kệ thì có nút Nghe lại", shelf.includes('<a class="listen-again" href="../../dang-doc/doc.html?sach=gio-nam">'), true);
    expect("trang: nút Nghe lại trong thẻ Đọc truyện", shelf.indexOf("Đọc truyện") < shelf.indexOf("listen-again") && shelf.indexOf("listen-again") < shelf.indexOf("Đôi lời muốn lói"), true);
    const dropPage = renderDetailPage(dem, parseReview(path.join(dir, "dem-khong-trang")), false);
    expect("trang drop: nhãn + thẻ Vì sao drop", [dropPage.includes('<span class="mini-drop">DROP · chương 12</span>'), dropPage.includes('<div class="info-card drop">'), dropPage.includes("no-hl")], [true, true, true]);
    const kPage = renderDetailPage(kindle, parseReview(path.join(dir, "kindle")), false);
    expect("trang Kindle: như cũ", [kPage.includes('id="tab-notes"'), kPage.includes('id="tab-info" hidden>'), kPage.includes("no-hl")], [true, true, false]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  // 2. Trang thật: truyện không ghi chú (nếu có) đúng kiểu; nút Nghe lại khớp với kệ Đang đọc
  for (const b of readTruyen()) {
    const html = readText(path.join(NOVELS_DIR, b.slug, "index.html"));
    const name = `novels/${b.slug}`;
    expect(`${name}: tab Annotation chỉ khi có ghi chú`, html.includes('id="tab-notes"'), hasNotes(b));
    expect(`${name}: nút Nghe lại chỉ khi có trên kệ`, html.includes("listen-again"), isOnShelf(b.slug));
  }

  // 3. CSS + trang Thêm sách có các phần mới
  const css = (f) => readText(path.join(ROOT_DIR, "css", f));
  expect("css", [css("detail.css").includes(".no-hl"), css("detail.css").includes(".listen-again"), css("library.css").includes(".meta .none-hl"), css("add.css").includes(".or {")], [true, true, true, true]);
  const addPage = readText(path.join(ROOT_DIR, "books", "add.html"));
  expect("trang Thêm sách: ô gõ tay", ["manual-fields", "book-title", "book-author"].filter((id) => !addPage.includes(`id="${id}"`)), []);

  // 4. Trang Thêm/Sửa: giữ tên + tác giả gõ tay; vòng lưu → đọc lại → điền ô giống hệt
  const typed = cleanReview({ type: "truyen", title: " Gió Nam ", author: " Ai đó ", status: "drop", stopped_at: "chương 3", text: "x" });
  expect("trang: tên + tác giả gõ tay", [typed.title, typed.author], ["Gió Nam", "Ai đó"]);
  expect("trang: phim không có tác giả", cleanReview({ type: "phim", title: "P", author: "A" }).author, "");
  expect("trang: tên gõ tay hợp lệ", reviewProblem(typed), "");
  expect("trang: tác giả có --- bị chặn", reviewProblem(cleanReview({ title: "A", author: "a---b" })) !== "", true);
  const back = reviewToForm(parseReviewText(makeReviewMd(typed, "05/12/2026", "05/12/2026", { kindle: false })));
  expect("trang: vòng lưu/đọc lại", sameReview(back, typed), true);

  // 5. Máy chủ (GitHub giả)
  const today = todayVN();
  const fresh = await save({ slug: "gio-nam", cover: JPEG, review: { type: "truyen", title: "Gió Nam", author: "Ai đó", text: "Hay." } });
  expect("máy chủ: truyện mới không Kindle lưu được", [fresh.status, Object.keys(fresh.files)], [200, ["cover.jpg", "review.md"]]);
  expect("máy chủ: review.md có tên + tác giả", fresh.files["review.md"], `title: Gió Nam\nauthor: Ai đó\nadded: ${today}\ndate: ${today}\n---\nHay.\n`);
  for (const [name, body] of [
    ["thiếu tên", { slug: "gio-nam", cover: JPEG, review: { title: " ", author: "A" } }],
    ["thiếu bìa", { slug: "gio-nam", review: { title: "Gió Nam" } }],
    ["thiếu review", { slug: "gio-nam", cover: JPEG }],
    ["chèn dòng vào tác giả", { slug: "gio-nam", cover: JPEG, review: { title: "G", author: "A\nrating: 10" } }],
  ]) {
    const r = await save(body);
    expect(`máy chủ: chặn ${name}`, [r.status, Object.keys(r.files).length], [400, 0]);
  }
  // Sửa truyện gõ tay: trang cũ không gửi tên -> giữ tên cũ; gửi file Kindle -> bỏ 2 dòng tên (tên lấy theo file)
  const old = "rating: 7\ntitle: Gió Nam\nauthor: Ai đó\nadded: 01/12/2026\ndate: 01/12/2026\n---\ncũ\n";
  const plainGithub = () => fakeGithub({ plainBooks: ["gio-nam"], reviews: { "gio-nam": old } });
  const keep = await save({ slug: "gio-nam", review: { rating: "9", text: "mới" } }, plainGithub());
  expect("máy chủ: sửa giữ tên cũ", [keep.status, keep.files["review.md"]], [200, `rating: 9\ntitle: Gió Nam\nauthor: Ai đó\nadded: 01/12/2026\ndate: ${today}\n---\nmới\n`]);
  const rename = await save({ slug: "gio-nam", review: { title: "Gió Bắc", author: "", text: "" } }, plainGithub());
  expect("máy chủ: sửa tên, bỏ tác giả", rename.files["review.md"], `title: Gió Bắc\nadded: 01/12/2026\ndate: ${today}\n---\n\n`);
  const toKindle = await save({ slug: "gio-nam", notebook: '<div class="bookTitle">Gió Nam</div>', review: { title: "", author: "", text: "" } }, plainGithub());
  expect("máy chủ: thêm file Kindle sau", [toKindle.status, Object.keys(toKindle.files), toKindle.files["review.md"]], [200, ["notebook.html", "review.md"], `added: 01/12/2026\ndate: ${today}\n---\n\n`]);
  // Truyện Kindle: tên gõ tay (nếu lỡ gửi) không ghi vào review.md
  const kindleEdit = await save({ slug: "even-better", review: { title: "Lạ", author: "Lạ", text: "" } }, fakeGithub({ existingBooks: ["even-better"] }));
  expect("máy chủ: truyện Kindle không ghi tên gõ tay", /title:|author:/.test(kindleEdit.files["review.md"] ?? "title:"), false);

  return errors;
}
