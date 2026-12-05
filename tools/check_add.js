// Kiểm tra trang "Thêm sách" (books/add.html + js/add-book-helpers.js), không cần trình duyệt:
// - tên thư mục tự đặt từ tên sách đúng luật của máy chủ,
// - báo đúng khi thêm sách đã có,
// - dữ liệu trang gửi đi với một file Kindle thật được máy chủ nhận (GitHub giả, không lên mạng),
// - danh sách sách đã có trong trang khớp với thư viện,
// - khung căn ảnh bìa luôn phủ kín, phóng đúng chỗ, cắt đúng phần ảnh,
// - link / điểm / review được dọn, báo sai đúng, và máy chủ ghi ra review.md đúng,
// - sửa sách (add.html?sua=...): đọc lại review cũ đúng, chỉ gửi phần đã đổi, trang sách có nút "Sửa",
// - truyện + phim (DECISIONS 26): ngày dd/mm/yyyy, trạng thái, drop, thông tin phim; phim gửi lên được lưu đúng.
// Trả về danh sách lỗi (rỗng = ổn). Được gọi từ check.js.
import fs from "node:fs";
import path from "node:path";
import { ROOT_DIR, NOVELS_DIR, listDirs, readText } from "./utils.js";
import { readTruyen, readBooks, hasNotes } from "./books.js";
import {
  slugify, isValidSlug, findExisting, bookStats, buildPayload, base64Bytes, cleanReview, reviewProblem,
  CROP_W, CROP_H, startView, zoomView, moveView, cropRect,
  editSlugFromSearch, reviewToForm, sameReview, sameTitle, deletePayload, deleteQuestion,
  cleanDate, isValidDate, dropToSend, phimStats,
} from "../js/add-book-helpers.js";
import { parseReviewText } from "../js/review.js";
import { parseReview } from "./books.js";
import { handleSave, makeReviewMd } from "../functions/api/save-book.js";
import { fakeGithub } from "./check_save.js";

export async function checkAdd() {
  const errors = [];
  const expect = (name, got, want) => {
    if (got !== want) errors.push(`Trang Thêm sách, "${name}": ra ${JSON.stringify(got)}, cần ${JSON.stringify(want)}`);
  };

  // Ô xem trước đếm chương, highlight, ghi chú giống hệt trang Thư viện (tính cả chương con)
  for (const book of readTruyen().filter(hasNotes)) {
    const stats = bookStats(book.data);
    expect(`số chương xem trước của ${book.slug}`, stats.chapters.length, book.chapters);
    expect(`số highlight xem trước của ${book.slug}`, stats.highlights, book.highlights);
    expect(`số ghi chú xem trước của ${book.slug}`, stats.notes, book.notes);
  }

  // Tên thư mục từ tên sách
  const slugs = [
    ["Even Better", "even-better"],
    ["Đắc Nhân Tâm", "dac-nhan-tam"],
    ["  Unknown Lover: A Novel (Book 2) ", "unknown-lover-a-novel-book-2"],
    ["Tiếng Việt có dấu ỗ ữ ặ", "tieng-viet-co-dau-o-u-a"],
    ["!!!", ""],
  ];
  for (const [title, want] of slugs) expect(`tên thư mục của "${title}"`, slugify(title), want);
  const long = slugify("a ".repeat(80));
  if (!isValidSlug(long)) errors.push(`Trang Thêm sách: tên thư mục quá dài không hợp lệ ("${long}")`);

  // Thêm sách trùng
  const existing = [{ slug: "even-better", title: "Even Better" }];
  expect("trùng thư mục", findExisting(existing, "even-better", "X")?.slug, "even-better");
  expect("trùng tên sách", findExisting(existing, "khac", " even better ")?.slug, "even-better");
  expect("sách mới", findExisting(existing, "khac", "Khác"), null);

  expect("cỡ ảnh base64", base64Bytes(Buffer.from("abcde").toString("base64")), 5);

  // Khung căn ảnh bìa (ảnh ngang 1200 x 800 trong khung 600 x 900)
  const img = { w: 1200, h: 800 };
  const r2 = (n) => Math.round(n * 100) / 100;
  const v0 = startView(img);
  expect("bìa: vừa khung (phóng)", r2(v0.scale), 1.13); // 900 / 800
  expect("bìa: nằm giữa (x)", r2(v0.x), r2((600 - 1200 * 1.125) / 2));
  expect("bìa: không lộ trên", moveView(img, v0, 0, 500).y, 0);
  expect("bìa: không lộ phải", r2(moveView(img, v0, -5000, 0).x), r2(600 - 1200 * 1.125));
  expect("bìa: không thu nhỏ hơn khung", zoomView(img, v0, 0.1).scale, v0.scale);
  expect("bìa: phóng tối đa 4 lần", zoomView(img, v0, 99).scale, v0.scale * 4);
  const z = zoomView(img, v0, v0.scale * 2);
  const center = (v) => r2((CROP_W / 2 - v.x) / v.scale);
  expect("bìa: phóng giữ nguyên điểm giữa", center(z), center(v0));
  const cut = cropRect(v0);
  expect("bìa: cắt đủ chiều cao ảnh", r2(cut.sh), 800);
  expect("bìa: cắt đúng tỉ lệ 2:3", r2(cut.sw / cut.sh), r2(CROP_W / CROP_H));

  // Link, điểm, review
  const clean = cleanReview({
    links: [{ url: " https://a.com/x ", text: " Chính văn " }, { url: "", text: "" }],
    rating: " 8,5 ",
    note_text: "  ",
    text: "\n đoạn 1 \n\n đoạn 2 \n",
  });
  expect("review: bỏ dòng link trống", clean.links.length, 1);
  expect("review: dọn link", JSON.stringify(clean.links[0]), JSON.stringify({ url: "https://a.com/x", text: "Chính văn" }));
  expect("review: điểm dấu phẩy", clean.rating, "8.5");
  expect("review: dọn bài", clean.text, "đoạn 1 \n\n đoạn 2");
  expect("review: hợp lệ", reviewProblem(clean), "");
  const bad = (r) => reviewProblem(cleanReview(r)) !== "";
  expect("review: link thiếu địa chỉ", bad({ links: [{ url: "", text: "Chính văn" }] }), true);
  expect("review: link sai", bad({ links: [{ url: "a.com", text: "" }] }), true);
  for (const r of ["11", "-1", "abc", "8.55"]) expect(`review: điểm sai "${r}"`, bad({ rating: r }), true);
  for (const r of ["", "0", "10", "7.5"]) expect(`review: điểm đúng "${r}"`, bad({ rating: r }), false);

  // Gửi một file Kindle thật như trang làm -> máy chủ nhận, ghi đủ 3 file
  const book = listDirs(NOVELS_DIR).find((b) => fs.existsSync(path.join(NOVELS_DIR, b, "notebook.html")));
  if (book) {
    const notebook = readText(path.join(NOVELS_DIR, book, "notebook.html"));
    const cover = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString("base64");
    const github = fakeGithub();
    const request = new Request("https://dev.whitemathuat-library.pages.dev/api/save-book", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://dev.whitemathuat-library.pages.dev" },
      body: JSON.stringify(
        buildPayload({
          slug: "sach-thu",
          notebook,
          coverBase64: cover,
          review: { links: [{ url: "https://a.com/x", text: "Chính văn" }], rating: "9", note_text: "bản dịch", text: "hay" },
        })
      ),
    });
    const res = await handleSave(request, { GITHUB_TOKEN: "token-thu" }, github.fetchFn);
    expect("máy chủ nhận dữ liệu trang gửi", res.status, 200);
    const files = github.calls.find((c) => c.path === "/git/trees")?.body.tree.map((t) => t.path.split("/").pop()).join(",");
    expect("các file được lưu", files, "notebook.html,cover.jpg,review.md");
    const reviewMd = github.calls.filter((c) => c.path === "/git/blobs").pop()?.body.content ?? "";
    const [head, body] = reviewMd.split("\n---\n");
    expect("review.md: thông tin", head.replace(/\nadded: .*\ndate: .*/, ""), "link: https://a.com/x | Chính văn\nnote_text: bản dịch\nrating: 9");
    expect("review.md: có ngày thêm sách", /\nadded: \d{2}\/\d{2}\/\d{4}\ndate: /.test(head), true);
    expect("review.md: bài review", body, "hay\n");
  }

  // ---------- Sửa sách đã có ----------
  expect("sửa: lấy tên thư mục từ địa chỉ", editSlugFromSearch("?sua=even-better"), "even-better");
  expect("sửa: không có ?sua", editSlugFromSearch(""), "");
  expect("sửa: tên thư mục lạ bị bỏ", editSlugFromSearch("?sua=../x"), "");
  expect("sửa: cùng tên sách", sameTitle(" Even Better ", "even better"), true);
  expect("sửa: khác tên sách", sameTitle("Even Better", "Unknown Lover"), false);

  // review.md máy chủ ghi ra -> đọc lại -> điền vào ô -> đúng như lúc gửi (ngày không tính)
  const sent = cleanReview({ links: [{ url: "https://a.com/x", text: "Chính văn" }], rating: "8.5", note_text: "bản dịch", text: "đoạn 1\n\nđoạn 2" });
  const back = reviewToForm(parseReviewText(makeReviewMd(sent, "26/11/2026")));
  expect("sửa: review đọc lại giống lúc lưu", sameReview(back, sent), true);
  expect("sửa: chưa có review.md", JSON.stringify(reviewToForm(null)), JSON.stringify(cleanReview({})));

  // Mọi sách đang có: trang sửa điền sẵn được review cũ mà không báo sai,
  // và trang sách có nút "Sửa" trỏ đúng sách
  for (const b of readTruyen()) {
    const form = reviewToForm(parseReview(path.join(NOVELS_DIR, b.slug)));
    expect(`sửa: review cũ của ${b.slug} hợp lệ`, reviewProblem(form), "");
    const detail = path.join(NOVELS_DIR, b.slug, "index.html");
    const hasEdit = fs.existsSync(detail) && readText(detail).includes(`href="../../books/add.html?sua=${b.slug}"`);
    expect(`sửa: nút Sửa ở trang ${b.slug}`, hasEdit, true);
  }

  // Sửa mà chỉ đổi review: chỉ gửi review, máy chủ chỉ ghi review.md
  const onlyReview = buildPayload({ slug: "even-better", review: { rating: "9" } });
  expect("sửa: không gửi notebook/bìa khi không đổi", Object.keys(onlyReview).join(","), "slug,review");
  const editSave = async (existingBooks, payload = onlyReview) => {
    const github = fakeGithub({ existingBooks });
    const req = new Request("https://dev.whitemathuat-library.pages.dev/api/save-book", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://dev.whitemathuat-library.pages.dev" },
      body: JSON.stringify(payload),
    });
    const res = await handleSave(req, { GITHUB_TOKEN: "token-thu" }, github.fetchFn);
    const tree = github.calls.find((c) => c.path === "/git/trees")?.body.tree ?? [];
    return { status: res.status, files: tree.map((t) => t.path).join(","), deletes: tree.filter((t) => t.sha === null).length };
  };
  const ok = await editSave(["even-better"]);
  expect("sửa: máy chủ nhận", ok.status, 200);
  expect("sửa: chỉ ghi review.md", ok.files, "novels/even-better/review.md");
  expect("sửa: sách không có thì không lưu", (await editSave([])).status, 400);

  // Nút "Xóa sách": dữ liệu trang gửi đi được máy chủ hiểu là xóa cả thư mục sách
  expect("xóa: dữ liệu gửi đi", JSON.stringify(deletePayload("even-better")), '{"slug":"even-better","delete":true}');
  const gone = await editSave(["even-better"], deletePayload("even-better"));
  expect("xóa: máy chủ nhận", gone.status, 200);
  expect("xóa: bỏ hết file của sách", gone.deletes, 5);
  expect("xóa: chỉ đụng thư mục sách", gone.files.split(",").every((f) => f.startsWith("novels/even-better/")), true);
  expect("xóa: sách không có", (await editSave([], deletePayload("even-better"))).status, 404);
  expect("xóa: câu hỏi lại", deleteQuestion("Even Better"), "Xóa hẳn cuốn “Even Better”? Mất cả ghi chú, bìa, review.");
  // Trang có nút Xóa và hộp hỏi lại (ẩn sẵn, chỉ hiện khi sửa)
  const addPage = path.join(ROOT_DIR, "books", "add.html");
  if (fs.existsSync(addPage)) {
    const html = readText(addPage);
    for (const id of ["delete-zone", "delete", "delete-confirm", "delete-yes", "delete-no"]) {
      if (!html.includes(`id="${id}"`)) errors.push(`Trang Thêm sách: thiếu phần "${id}" của nút Xóa sách`);
    }
    if (!/id="delete-zone" hidden/.test(html)) errors.push("Trang Thêm sách: nút Xóa sách phải ẩn sẵn (chỉ hiện khi sửa)");
  }

  // Danh sách sách đã có trong books/add.html khớp với thư viện
  const page = path.join(ROOT_DIR, "books", "add.html");
  if (fs.existsSync(page)) {
    const m = readText(page).match(/<script type="application\/json" id="existing-books">([\s\S]*?)<\/script>/);
    const inPage = m ? JSON.parse(m[1]).map((b) => b.slug).join(",") : "(không thấy)";
    const real = readBooks().map((b) => b.slug).sort().join(",");
    expect("danh sách sách đã có", inPage, real);
    const types = m ? JSON.parse(m[1]).every((b) => b.type === readBooks().find((x) => x.slug === b.slug)?.type) : false;
    expect("danh sách có loại truyện/phim", types, true);
  }

  // ---------- Truyện + phim: ngày, trạng thái, drop, thông tin phim (DECISIONS 26) ----------
  for (const [typed, want] of [["1/2/2026", "01/02/2026"], [" 05.12.2026 ", "05/12/2026"], ["5-12-2026", "05/12/2026"], ["2026-12-05", "2026-12-05"], ["", ""]]) {
    expect(`ngày: dọn "${typed}"`, cleanDate(typed), want);
  }
  for (const [d, ok] of [["", true], ["05/12/2026", true], ["29/02/2024", true], ["29/02/2026", false], ["31/04/2026", false], ["5/12/2026", false], ["05/13/2026", false], ["2026-12-05", false]]) {
    expect(`ngày: "${d}" hợp lệ`, isValidDate(d), ok);
  }
  const t = cleanReview({ links: [{ url: "https://a.com", text: "" }], note_text: "x", status: "xong", stopped_at: "chương 3", drop_date: "1/1/2026", title: "Phim?", director: "X", year: "2020", from: "1/12/2026" });
  expect("truyện: không drop thì bỏ chỗ dừng + ngày drop", [t.stopped_at, t.drop_date].join("|"), "|");
  expect("truyện: bỏ thông tin phim (tên gõ tay vẫn giữ)", [t.title, t.director, t.year].join("|"), "Phim?||");
  expect("truyện: ngày được dọn", t.from, "01/12/2026");
  const p = cleanReview({ type: "phim", links: [{ url: "https://a.com", text: "" }], note_text: "x", status: "drop", stopped_at: " tập 5 ", drop_date: "20/11/2026", title: " Rừng Xanh ", year: "2023", episodes: "12" });
  expect("phim: bỏ link + ghi chú ngắn", [p.links.length, p.note_text].join("|"), "0|");
  expect("phim: giữ drop + thông tin", [p.type, p.status, p.stopped_at, p.drop_date, p.title, p.year, p.episodes].join("|"), "phim|drop|tập 5|20/11/2026|Rừng Xanh|2023|12");
  expect("trạng thái lạ = xong", cleanReview({ status: "abc" }).status, "xong");
  const problemOf = (r) => reviewProblem(cleanReview(r));
  expect("phim: thiếu tên", problemOf({ type: "phim" }), "Chưa nhập tên phim.");
  expect("phim: đủ tên là ổn", problemOf({ type: "phim", title: "A" }), "");
  expect("phim: năm sai", problemOf({ type: "phim", title: "A", year: "24" }) !== "", true);
  expect("phim: số tập sai", problemOf({ type: "phim", title: "A", episodes: "mười" }) !== "", true);
  expect("ngày không có thật", problemOf({ from: "31/02/2026" }) !== "", true);
  expect("ngày bắt đầu sau ngày kết thúc", problemOf({ from: "05/12/2026", to: "01/12/2026" }), "Ngày bắt đầu đang ở sau ngày kết thúc.");
  expect("ngày drop sai", problemOf({ status: "drop", drop_date: "hôm qua" }) !== "", true);
  expect("ngày đúng", problemOf({ from: "1/12/2026", to: "5/12/2026" }), "");

  // Lý do drop: chỉ gửi khi đổi; hết drop mà trước có lý do -> gửi "" (xóa drop.md)
  expect("drop: mới, có lý do", dropToSend("drop", " chán ", ""), "chán");
  expect("drop: mới, không lý do -> không gửi", dropToSend("drop", "", ""), undefined);
  expect("drop: không đổi -> không gửi", dropToSend("drop", "chán", "chán"), undefined);
  expect("drop: hết drop -> xóa", dropToSend("xong", "chán", "chán"), "");
  expect("drop: không drop, không có cũ -> không gửi", dropToSend("xong", "gõ dở", ""), undefined);
  expect("payload: có drop", JSON.stringify(buildPayload({ slug: "a", drop: "" }).drop), '""');
  expect("payload: không drop", "drop" in buildPayload({ slug: "a" }), false);

  // 3 ô số của phim
  expect("phim: 3 ô số (phim bộ)", JSON.stringify(phimStats({ year: "2024", episodes: "16", minutes: "", genre: "Tình cảm" })), JSON.stringify([["2024", "năm"], ["16", "tập"], ["Tình cảm", "thể loại"]]));
  expect("phim: 3 ô số (phim lẻ, thiếu)", JSON.stringify(phimStats({ year: "", episodes: "", minutes: "118", genre: "" })), JSON.stringify([["—", "năm"], ["118", "phút"], ["—", "thể loại"]]));

  // Trùng: truyện và phim chuyển thể được trùng tên; cùng loại thì không
  const mixed = [{ slug: "mua-he", title: "Mùa Hè", type: "truyen" }];
  expect("trùng tên khác loại", findExisting(mixed, "mua-he-phim", "Mùa Hè", "phim"), null);
  expect("trùng tên cùng loại", findExisting(mixed, "khac", "mùa hè", "truyen")?.slug, "mua-he");
  expect("trùng thư mục khác loại", findExisting(mixed, "mua-he", "X", "phim")?.slug, "mua-he");
  expect("xóa phim: câu hỏi lại", deleteQuestion("Rừng Xanh", "phim"), "Xóa hẳn phim “Rừng Xanh”? Mất cả poster, review.");

  // Lưu -> đọc lại -> điền ô: phim và truyện có trạng thái/ngày đi trọn vòng
  for (const sentRaw of [
    { type: "phim", title: "Rừng Xanh", director: "B", year: "2023", minutes: "118", genre: "Trinh thám", status: "drop", from: "15/11/2026", to: "20/11/2026", stopped_at: "phút 45", drop_date: "20/11/2026", rating: "6", text: "x" },
    { links: [{ url: "https://a.com", text: "Nguồn" }], status: "dang-doc", from: "01/12/2026", text: "y" },
  ]) {
    const sentR = cleanReview(sentRaw);
    const backR = reviewToForm(parseReviewText(makeReviewMd(sentR, "05/12/2026")));
    expect(`vòng lưu/đọc lại (${sentR.type})`, JSON.stringify(backR), JSON.stringify(sentR));
  }

  // Dữ liệu trang gửi khi thêm phim -> máy chủ lưu poster + review.md, không cần file Kindle
  {
    const cover = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString("base64");
    const github = fakeGithub();
    const payload = buildPayload({ slug: "rung-xanh", coverBase64: cover, review: { type: "phim", title: "Rừng Xanh", status: "drop", stopped_at: "tập 5" }, drop: dropToSend("drop", "Dài dòng.", "") });
    const req = new Request("https://dev.whitemathuat-library.pages.dev/api/save-book", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://dev.whitemathuat-library.pages.dev" },
      body: JSON.stringify(payload),
    });
    const res = await handleSave(req, { GITHUB_TOKEN: "token-thu" }, github.fetchFn);
    expect("phim: máy chủ nhận dữ liệu trang gửi", res.status, 200);
    const files = github.calls.find((c) => c.path === "/git/trees")?.body.tree.map((x) => x.path.split("/").pop()).join(",");
    expect("phim: các file được lưu", files, "cover.jpg,review.md,drop.md");
  }

  // Trang có chọn Truyện/Phim, ô thông tin phim, trạng thái, ô drop (ẩn sẵn)
  if (fs.existsSync(addPage)) {
    const html = readText(addPage);
    const ids = ["film-title", "film-director", "film-year", "film-episodes", "film-minutes", "film-genre", "from", "to", "stopped-at", "drop-date", "drop-text", "pv-card"];
    expect("trang: thiếu ô", ids.filter((id) => !html.includes(`id="${id}"`)).join(","), "");
    expect("trang: chọn truyện/phim", ['name="type" value="truyen" checked', 'name="type" value="phim"'].every((x) => html.includes(x)), true);
    expect("trang: 3 trạng thái", ['value="dang-doc"', 'value="xong" checked', 'value="drop"'].every((x) => html.includes(x)), true);
    expect("trang: ô drop ẩn sẵn", html.includes('id="drop-fields" hidden'), true);
  }

  return errors;
}
