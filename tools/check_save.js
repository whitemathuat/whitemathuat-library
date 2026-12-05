// Kiểm tra chức năng "Lưu sách" (functions/api/save-book.js) với một GitHub GIẢ:
// không gửi gì lên mạng. Thử các trường hợp sai (phải bị chặn) và một lần lưu đúng
// (phải tạo đúng một commit với đúng các file, đúng nhánh).
// Trả về danh sách lỗi (rỗng = ổn). Được gọi từ check.js.
import { handleSave, branchForHost, makeReviewMd, todayVN } from "../functions/api/save-book.js";

const ENV = { GITHUB_TOKEN: "token-thu" }; // chìa khóa giả
const MAIN = "https://whitemathuat-library.pages.dev/api/save-book";
const DEV = "https://dev.whitemathuat-library.pages.dev/api/save-book";
const NOTEBOOK = '<div class="bookTitle">Sách thử</div>';
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString("base64");

// GitHub giả: ghi lại mọi lần gọi, trả lời như GitHub thật. (Dùng cả trong check_add.js)
// reviews = { "ten-sach": "nội dung review.md cũ" } (để thử việc giữ ngày thêm sách khi sửa).
// existingBooks = truyện đã có (có notebook.html); phimBooks = phim đã có (không có notebook.html);
// plainBooks = truyện không có file Kindle (DECISIONS 30, chỉ review.md + cover.jpg); dropFiles = những cuốn/phim đang có drop.md.
// epubBooks = truyện có ghi chú chép từ trang đọc EPUB (notes.json, không có notebook.html; DECISIONS 29 bước 3).
export function fakeGithub({ existingBooks = [], phimBooks = [], plainBooks = [], epubBooks = [], dropFiles = [], refConflicts = 0, reviews = {} } = {}) {
  const calls = [];
  // Các file đang có của một cuốn/phim trên GitHub giả (null = không có thư mục đó)
  const filesOf = (slug) => {
    const drop = dropFiles.includes(slug) ? ["drop.md"] : [];
    if (existingBooks.includes(slug)) return ["cover.jpg", ...drop, "index.html", "notebook.html", "notes.json", "review.md"];
    if (phimBooks.includes(slug) || plainBooks.includes(slug)) return ["cover.jpg", ...drop, "index.html", "review.md"];
    if (epubBooks.includes(slug)) return ["cover.jpg", ...drop, "index.html", "notes.json", "review.md"];
    return null;
  };
  const fetchFn = async (url, opts) => {
    const path = url.replace("https://api.github.com/repos/whitemathuat/whitemathuat-library", "");
    const body = opts.body ? JSON.parse(opts.body) : null;
    calls.push({ method: opts.method, path, body });
    const reply = (data, status = 200) => new Response(JSON.stringify(data), { status });
    if (opts.method === "GET" && path.startsWith("/git/ref/heads/")) return reply({ object: { sha: "cha" } });
    if (opts.method === "GET" && path.startsWith("/git/commits/")) return reply({ tree: { sha: "cay-cu" } });
    // Liệt kê thư mục một cuốn sách (khi xóa sách): trả về các file của nó
    const dirMatch = opts.method === "GET" && path.match(/^\/contents\/novels\/([^/?]+)\?/);
    if (dirMatch) {
      const files = filesOf(dirMatch[1]);
      if (!files) return reply({ message: "Not Found" }, 404);
      return reply(files.map((n) => ({ type: "file", path: `novels/${dirMatch[1]}/${n}` })));
    }
    const reviewMatch = opts.method === "GET" && path.match(/^\/contents\/novels\/([^/?]+)\/review\.md\?/);
    if (reviewMatch && reviews[reviewMatch[1]] != null) {
      return reply({ content: Buffer.from(reviews[reviewMatch[1]]).toString("base64").replace(/(.{60})/g, "$1\n") });
    }
    // Một file trong thư mục sách: có hay không
    const fileMatch = opts.method === "GET" && path.match(/^\/contents\/novels\/([^/?]+)\/([^/?]+)\?/);
    if (fileMatch) return filesOf(fileMatch[1])?.includes(fileMatch[2]) ? reply({}) : reply({ message: "Not Found" }, 404);
    if (opts.method === "GET" && path.startsWith("/contents/")) return reply({ message: "Not Found" }, 404);
    if (path === "/git/blobs") return reply({ sha: `blob${calls.length}` }, 201);
    if (path === "/git/trees") return reply({ sha: "cay-moi" }, 201);
    if (path === "/git/commits") return reply({ sha: "commit-moi" }, 201);
    if (opts.method === "PATCH") {
      if (refConflicts > 0) {
        refConflicts--;
        return reply({ message: "Update is not a fast forward" }, 422);
      }
      return reply({});
    }
    return reply({ message: "?" }, 500);
  };
  return { calls, fetchFn };
}

// Gửi một yêu cầu lưu giả; trả về { status, data, calls }.
async function save(body, { url = MAIN, env = ENV, headers = {}, github = fakeGithub(), method = "POST" } = {}) {
  const request = new Request(url, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: method === "POST" ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined,
  });
  const res = await handleSave(request, env, github.fetchFn);
  return { status: res.status, data: await res.json(), calls: github.calls };
}

export async function checkSave() {
  const errors = [];
  const expect = (name, got, want) => {
    if (got !== want) errors.push(`Lưu sách, trường hợp "${name}": ra ${got}, cần ${want}`);
  };

  // Các trường hợp phải bị chặn
  const bad = [
    ["thiếu chìa khóa GitHub", { slug: "a", notebook: NOTEBOOK }, { env: {} }, 503],
    ["địa chỉ lạ (chạy trên máy)", { slug: "a", notebook: NOTEBOOK }, { url: "http://localhost/api/save-book" }, 403],
    ["trang khác gửi thay", { slug: "a", notebook: NOTEBOOK }, { headers: { Origin: "https://trang-la.com" } }, 403],
    ["không phải JSON", { slug: "a", notebook: NOTEBOOK }, { headers: { "Content-Type": "text/plain" } }, 415],
    ["JSON hỏng", "{abc", {}, 400],
    ["tên thư mục có dấu/chữ hoa", { slug: "Sách Mới", notebook: NOTEBOOK }, {}, 400],
    ["tên thư mục kiểu ../", { slug: "../functions", notebook: NOTEBOOK }, {}, 400],
    ["không có gì để lưu", { slug: "a" }, {}, 400],
    ["notebook không phải của Kindle", { slug: "a", notebook: "<p>hi</p>" }, {}, 400],
    ["ảnh không phải JPEG", { slug: "a", notebook: NOTEBOOK, cover: Buffer.from("PNG").toString("base64") }, {}, 400],
    ["ảnh quá nặng", { slug: "a", notebook: NOTEBOOK, cover: Buffer.alloc(301 * 1024, 0xff).toString("base64") }, {}, 400],
    ["sách mới mà thiếu notebook", { slug: "sach-moi", review: { text: "hay" } }, {}, 400],
    ["link không phải http", { slug: "a", notebook: NOTEBOOK, review: { links: [{ url: "javascript:alert(1)" }] } }, {}, 400],
    ["điểm sai", { slug: "a", notebook: NOTEBOOK, review: { rating: "11" } }, {}, 400],
    ["chèn dòng vào thông tin review", { slug: "a", notebook: NOTEBOOK, review: { rating: "9\nlink: x" } }, {}, 400],
  ];
  for (const [name, body, opts, want] of bad) {
    const r = await save(body, opts);
    expect(name, r.status, want);
    if (r.calls.some((c) => c.method !== "GET")) errors.push(`Lưu sách, trường hợp "${name}": lẽ ra không được ghi gì lên GitHub`);
  }

  // Lưu đúng: sách mới đủ 3 file -> một commit, đúng đường dẫn, nhánh main
  const good = await save({ slug: "sach-thu", notebook: NOTEBOOK, cover: JPEG, review: { rating: "10", text: "Hay" } });
  expect("lưu sách mới đủ file", good.status, 200);
  const tree = good.calls.find((c) => c.path === "/git/trees")?.body.tree.map((t) => t.path).join(",");
  expect("đường dẫn các file", tree, "novels/sach-thu/notebook.html,novels/sach-thu/cover.jpg,novels/sach-thu/review.md");
  expect("lưu vào nhánh", good.calls.find((c) => c.method === "PATCH")?.path, "/git/refs/heads/main");
  expect("tên người lưu", good.calls.find((c) => c.path === "/git/commits")?.body.author.name, "whitemathuat");

  // Sửa review của sách đã có (không gửi lại notebook) trên bản thử dev
  const edit = await save({ slug: "even-better", review: { text: "Mới" } }, { url: DEV, github: fakeGithub({ existingBooks: ["even-better"] }) });
  expect("sửa review sách đã có", edit.status, 200);
  expect("bản dev lưu vào nhánh", edit.calls.find((c) => c.method === "PATCH")?.path, "/git/refs/heads/dev");

  // Nhánh vừa bị lần lưu khác chen vào -> tự thử lại và thành công
  const retry = await save({ slug: "a", notebook: NOTEBOOK }, { github: fakeGithub({ refConflicts: 1 }) });
  expect("thử lại khi bị chen", retry.status, 200);

  // Xóa sách: các trường hợp phải bị chặn (không được ghi gì)
  const badDelete = [
    ["xóa với tên thư mục kiểu ../", { slug: "../functions", delete: true }, {}, 400],
    ["xóa sách không có", { slug: "khong-co", delete: true }, {}, 404],
    ["xóa từ trang khác", { slug: "even-better", delete: true }, { headers: { Origin: "https://trang-la.com" } }, 403],
    ["xóa khi chạy trên máy", { slug: "even-better", delete: true }, { url: "http://localhost/api/save-book" }, 403],
  ];
  for (const [name, body, opts, want] of badDelete) {
    const r = await save(body, { github: fakeGithub({ existingBooks: ["even-better"] }), ...opts });
    expect(name, r.status, want);
    if (r.calls.some((c) => c.method !== "GET")) errors.push(`Lưu sách, trường hợp "${name}": lẽ ra không được ghi gì lên GitHub`);
  }

  // Xóa đúng: một commit bỏ hết các file trong thư mục sách, không tạo file mới, đúng nhánh
  const del = await save({ slug: "even-better", delete: true }, { url: DEV, github: fakeGithub({ existingBooks: ["even-better"] }) });
  expect("xóa sách", del.status, 200);
  const delTree = del.calls.find((c) => c.path === "/git/trees")?.body.tree ?? [];
  expect("xóa đủ file trong thư mục", delTree.map((t) => t.path).join(","),
    "novels/even-better/cover.jpg,novels/even-better/index.html,novels/even-better/notebook.html,novels/even-better/notes.json,novels/even-better/review.md");
  expect("xóa = sha null", delTree.every((t) => t.sha === null), true);
  expect("xóa không tạo file mới", del.calls.some((c) => c.path === "/git/blobs"), false);
  expect("xóa đúng nhánh", del.calls.find((c) => c.method === "PATCH")?.path, "/git/refs/heads/dev");
  expect("lời lưu khi xóa", del.calls.find((c) => c.path === "/git/commits")?.body.message, "Website: delete book even-better");
  // "delete" phải đúng là true: chữ "yes" không được hiểu là xóa
  const notDelete = await save({ slug: "even-better", delete: "yes" }, { github: fakeGithub({ existingBooks: ["even-better"] }) });
  expect("delete khác true thì không xóa", notDelete.status, 400);

  // Kiểm tra chìa khóa (GET) không ghi gì
  const status = await save(null, { method: "GET" });
  expect("kiểm tra chìa khóa", status.status, 200);

  // Nhánh theo địa chỉ trang
  expect("địa chỉ bản thử khác", branchForHost("abc123.whitemathuat-library.pages.dev"), null);

  // review.md đúng mẫu mà tools/books.js đọc
  const md = makeReviewMd({ links: [{ url: "https://a.com/x", text: "Chính văn" }], rating: "9.5", text: "Bài\n---\nhay" }, "01/02/2026");
  expect("mẫu review.md", md, "link: https://a.com/x | Chính văn\nrating: 9.5\nadded: 01/02/2026\ndate: 01/02/2026\n---\nBài\n---\nhay\n");

  // Ngày thêm sách: sách mới = hôm nay; sửa sách đã có = giữ ngày cũ, chỉ ngày cập nhật đổi
  const reviewSent = (r) => {
    const blobs = r.calls.filter((c) => c.path === "/git/blobs");
    return blobs.length ? blobs[blobs.length - 1].body.content : "";
  };
  const today = todayVN();
  const fresh = await save({ slug: "sach-thu", notebook: NOTEBOOK, review: { text: "" } });
  expect("sách mới: ngày thêm = hôm nay", reviewSent(fresh).includes(`added: ${today}\ndate: ${today}\n`), true);
  const oldReview = "link: https://a.com | Nguồn\nrating: 9\nadded: 23/06/2026\ndate: 29/06/2026\n---\nhay lắm, đọc lại\n";
  const kept = await save({ slug: "even-better", review: { rating: "10", text: "Mới" } },
    { github: fakeGithub({ existingBooks: ["even-better"], reviews: { "even-better": oldReview } }) });
  expect("sửa sách: giữ ngày thêm cũ", kept.status, 200);
  expect("sửa sách: nội dung review.md", reviewSent(kept), `rating: 10\nadded: 23/06/2026\ndate: ${today}\n---\nMới\n`);
  // review.md cũ không có dòng "added:" -> dùng hôm nay
  const noAdded = await save({ slug: "even-better", review: { text: "x" } },
    { github: fakeGithub({ existingBooks: ["even-better"], reviews: { "even-better": "date: 01/01/2026\n---\n" } }) });
  expect("sửa sách cũ chưa có ngày thêm", reviewSent(noAdded).includes(`added: ${today}\n`), true);

  // ---------- Truyện + phim (DECISIONS 24, 26) ----------
  const treeOf = (r) => r.calls.find((c) => c.path === "/git/trees")?.body.tree ?? [];
  const pathsOf = (r) => treeOf(r).map((t) => `${t.path}${t.sha === null ? " (xóa)" : ""}`).join(",");
  const blobOf = (r, name) => {
    const i = treeOf(r).findIndex((t) => t.path.endsWith(`/${name}`));
    const blobs = r.calls.filter((c) => c.path === "/git/blobs");
    // các blob được tạo theo đúng thứ tự file (file xóa không tạo blob)
    const before = treeOf(r).slice(0, i).filter((t) => t.sha !== null).length;
    return i === -1 ? "" : blobs[before]?.body.content ?? "";
  };
  const PHIM = { type: "phim", title: "Mùa Hè", director: "Đạo diễn A", year: "2024", episodes: "16", genre: "Tình cảm", status: "xong", from: "02/12/2026", to: "05/12/2026", rating: "9", text: "Hay." };

  // Phim mới: không cần notebook; ghi review.md + poster
  const phimNew = await save({ slug: "mua-he", cover: JPEG, review: PHIM });
  expect("phim mới: lưu được", phimNew.status, 200);
  expect("phim mới: các file", pathsOf(phimNew), "novels/mua-he/cover.jpg,novels/mua-he/review.md");
  expect("phim mới: review.md", blobOf(phimNew, "review.md"),
    `rating: 9\ntype: phim\nfrom: 02/12/2026\nto: 05/12/2026\ntitle: Mùa Hè\ndirector: Đạo diễn A\nyear: 2024\nepisodes: 16\ngenre: Tình cảm\nadded: ${today}\ndate: ${today}\n---\nHay.\n`);

  // Các trường hợp phim phải bị chặn (không ghi gì)
  const badPhim = [
    ["phim mới thiếu poster", { slug: "mua-he", review: PHIM }, {}, 400],
    ["phim thiếu tên", { slug: "mua-he", cover: JPEG, review: { ...PHIM, title: " " } }, {}, 400],
    ["phim kèm file Kindle", { slug: "mua-he", notebook: NOTEBOOK, cover: JPEG, review: PHIM }, {}, 400],
    ["phim vào thư mục truyện", { slug: "even-better", cover: JPEG, review: PHIM }, { github: fakeGithub({ existingBooks: ["even-better"] }) }, 400],
    ["ngày sai dạng", { slug: "mua-he", cover: JPEG, review: { ...PHIM, from: "2/12/26" } }, {}, 400],
    ["trạng thái lạ", { slug: "mua-he", cover: JPEG, review: { ...PHIM, status: "bo" } }, {}, 400],
    ["năm sai", { slug: "mua-he", cover: JPEG, review: { ...PHIM, year: "24" } }, {}, 400],
    ["chèn dòng vào tên phim", { slug: "mua-he", cover: JPEG, review: { ...PHIM, title: "A\nrating: 10" } }, {}, 400],
    ["lý do drop không phải chữ", { slug: "mua-he", cover: JPEG, review: PHIM, drop: 5 }, {}, 400],
  ];
  for (const [name, body, opts, want] of badPhim) {
    const r = await save(body, opts);
    expect(name, r.status, want);
    if (r.calls.some((c) => c.method !== "GET")) errors.push(`Lưu sách, trường hợp "${name}": lẽ ra không được ghi gì lên GitHub`);
  }

  // Sửa phim: trang cũ (không gửi các khóa mới) vẫn giữ nguyên loại, trạng thái, ngày, thông tin phim
  const oldPhim = "rating: 8\ntype: phim\nstatus: drop\nfrom: 15/11/2026\nto: 20/11/2026\nstopped_at: tập 5\ndrop_date: 20/11/2026\ntitle: Rừng Xanh\ndirector: Đạo diễn B\nyear: 2023\nepisodes: 12\ngenre: Trinh thám\nadded: 15/11/2026\ndate: 20/11/2026\n---\ncũ\n";
  const phimGithub = () => fakeGithub({ phimBooks: ["rung-xanh"], dropFiles: ["rung-xanh"], reviews: { "rung-xanh": oldPhim } });
  const phimKeep = await save({ slug: "rung-xanh", review: { rating: "9", text: "mới" } }, { github: phimGithub() });
  expect("sửa phim: lưu được", phimKeep.status, 200);
  expect("sửa phim: chỉ ghi review.md", pathsOf(phimKeep), "novels/rung-xanh/review.md");
  expect("sửa phim: giữ các khóa", blobOf(phimKeep, "review.md"),
    `rating: 9\ntype: phim\nstatus: drop\nfrom: 15/11/2026\nto: 20/11/2026\nstopped_at: tập 5\ndrop_date: 20/11/2026\ntitle: Rừng Xanh\ndirector: Đạo diễn B\nyear: 2023\nepisodes: 12\ngenre: Trinh thám\nadded: 15/11/2026\ndate: ${today}\n---\nmới\n`);
  // Sửa phim từ trang mới: hết drop -> bỏ chỗ dừng, xóa drop.md
  const phimUndrop = await save({ slug: "rung-xanh", review: { ...PHIM, title: "Rừng Xanh", status: "xong", stopped_at: "", drop_date: "" }, drop: "" }, { github: phimGithub() });
  expect("sửa phim hết drop: lưu được", phimUndrop.status, 200);
  expect("sửa phim hết drop: xóa drop.md", pathsOf(phimUndrop), "novels/rung-xanh/review.md,novels/rung-xanh/drop.md (xóa)");
  expect("sửa phim hết drop: review.md không còn drop", /status:|stopped_at:|drop_date:/.test(blobOf(phimUndrop, "review.md")), false);
  expect("sửa phim: giữ ngày thêm", blobOf(phimUndrop, "review.md").includes("added: 15/11/2026\n"), true);
  // Không đổi phim thành truyện
  const phimToTruyen = await save({ slug: "rung-xanh", review: { type: "truyen", text: "x" } }, { github: phimGithub() });
  expect("không đổi phim thành truyện", phimToTruyen.status, 400);
  // Xóa phim: bỏ hết file trong thư mục phim (kể cả drop.md)
  const phimDel = await save({ slug: "rung-xanh", delete: true }, { github: phimGithub() });
  expect("xóa phim", phimDel.status, 200);
  expect("xóa phim: các file", pathsOf(phimDel),
    "novels/rung-xanh/cover.jpg (xóa),novels/rung-xanh/drop.md (xóa),novels/rung-xanh/index.html (xóa),novels/rung-xanh/review.md (xóa)");

  // Truyện: sửa từ trang cũ giữ trạng thái + ngày; drop.md ghi / xóa
  const oldTruyen = "link: https://a.com | Nguồn\nrating: 6\nstatus: drop\nfrom: 01/11/2026\nto: 08/11/2026\nstopped_at: chương 12\ndrop_date: 08/11/2026\nadded: 01/11/2026\ndate: 08/11/2026\n---\nx\n";
  const truyenGithub = (drop = []) => fakeGithub({ existingBooks: ["giam-cam"], dropFiles: drop, reviews: { "giam-cam": oldTruyen } });
  const truyenKeep = await save({ slug: "giam-cam", review: { rating: "7", text: "y" } }, { github: truyenGithub() });
  expect("sửa truyện: giữ trạng thái + ngày", blobOf(truyenKeep, "review.md"),
    `rating: 7\nstatus: drop\nfrom: 01/11/2026\nto: 08/11/2026\nstopped_at: chương 12\ndrop_date: 08/11/2026\nadded: 01/11/2026\ndate: ${today}\n---\ny\n`);
  const truyenDrop = await save({ slug: "giam-cam", drop: "Chậm quá.\n\nĐể sau." }, { github: truyenGithub() });
  expect("truyện: ghi drop.md", pathsOf(truyenDrop), "novels/giam-cam/drop.md");
  expect("truyện: nội dung drop.md", blobOf(truyenDrop, "drop.md"), "Chậm quá.\n\nĐể sau.\n");
  const truyenNoDrop = await save({ slug: "giam-cam", drop: "" }, { github: truyenGithub(["giam-cam"]) });
  expect("truyện: xóa drop.md", pathsOf(truyenNoDrop), "novels/giam-cam/drop.md (xóa)");
  const nothing = await save({ slug: "giam-cam", drop: "" }, { github: truyenGithub() });
  expect("truyện: xóa drop.md không có = không có gì để lưu", nothing.status, 400);
  expect("truyện: không có gì thì không ghi", nothing.calls.some((c) => c.method !== "GET"), false);
  // Truyện mới: trạng thái, ngày; "xong" và loại truyện không ghi (mặc định)
  const truyenNew = await save({ slug: "sach-thu", notebook: NOTEBOOK, review: { type: "truyen", status: "xong", from: "01/12/2026", text: "" } });
  expect("truyện mới: review.md", blobOf(truyenNew, "review.md"), `from: 01/12/2026\nadded: ${today}\ndate: ${today}\n---\n\n`);

  return errors;
}
