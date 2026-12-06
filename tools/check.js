// Lệnh kiểm tra toàn bộ web. Chạy: npm run check
// Làm 3 việc:
// 1. Tạo lại tất cả các trang (như npm run build) -> báo lỗi nếu code hỏng.
// 2. Mỗi cuốn sách trong novels/ phải có đủ notes.json (đọc được, khớp notebook.html), cover.jpg, index.html;
//    cover.jpg không quá nặng (nếu nặng: chạy npm run covers).
// 3. Mọi đường link trong các trang (href/src) và trong CSS (url(...)) phải trỏ tới
//    file có thật; link "#chuong-x" phải có mục tương ứng trên trang.
// 4. Cổng mật khẩu (functions/_middleware.js) chặn đúng và không bị lỗi 500 (tools/check_login.js).
// 5. Chức năng "Lưu sách" (functions/api/save-book.js) chặn dữ liệu sai và lưu đúng (tools/check_save.js).
// 6. Trang "Thêm sách" đặt tên thư mục đúng và gửi dữ liệu máy chủ nhận được (tools/check_add.js).
// 7. Đọc file Kindle lấy đúng chương con (sách có chương con) (tools/check_notebook.js).
// 8. Trang chủ: "câu của hôm nay" lấy đúng câu của các sách hiện có, mỗi ngày một câu (tools/check_home.js).
// 9. Trang thư viện: nút lọc Truyện/Phim, nút "Mới thêm" / "A → Z", thẻ truyện/phim/drop (tools/check_library.js).
// 10. Trang sách: đọc cài đặt "Hiện vị trí highlight", mỗi ghi chú có dòng vị trí (tools/check_location.js).
// 11. Trang Cài đặt + settings.json + chức năng "Lưu cài đặt" (functions/api/save-settings.js) (tools/check_settings.js).
// 12. Trang Đang đọc: đọc EPUB, kệ sách, gửi/lưu/xóa sách trên máy chủ (tools/check_dang_doc.js).
// 13. Giọng đọc: chia khúc, SSML, máy chủ /api/voice với Azure giả, trình phát (tự sang khúc/chương), màn hình khóa (tools/check_voice.js).
// 14. Nhớ chỗ đang nghe cho mọi máy: máy chủ /api/position với kho KV giả, chỗ mới hơn thắng, gửi thưa (tools/check_position.js).
// 15. Trang từng truyện: đầu trang chung, ngày đọc, drop ("Vì sao drop"), thoát ký tự (tools/check_detail.js).
// 16. Trang từng phim + đường đi của một phim từ thư viện tới trang phim, đọc notebook bỏ qua phim (tools/check_phim.js).
// 17. Dung lượng: cách viết MB/GB, máy chủ /api/storage với GitHub/R2/KV giả, mục Dung lượng ở Cài đặt (tools/check_storage.js).
// 18. Truyện không có file Kindle: đọc review.md, thẻ "chưa có highlight", trang không tab Annotation, nút "Nghe lại" (tools/check_plain_truyen.js).
// 19. Highlight + ghi chú trên trang đọc EPUB: máy chủ /api/highlights với kho KV giả, lưu trong máy khi chưa gắn kho / mất mạng (tools/check_highlight.js).
// 20. Trang đọc EPUB -> thư viện: notes.json từ EPUB, "Cập nhật thư viện (n mới)", một nguồn ghi chú, 3 kiểu hỏi "Xóa khỏi kệ",
//     xóa khỏi kệ bỏ cả highlight trong KV, trang truyện ghi "đoạn N" (tools/check_epub_library.js).
// 21. Giọng Google dự phòng: máy chủ với Google + KV giả (đếm chữ, dừng ở 90%, cắt ≤ 4800 byte),
//     trình phát tự đổi sang Google khi Azure hết lượt (tools/check_google_tts.js).
// 22. Đếm ước chừng lượt Azure: sổ tạm trong máy, gửi kèm chỗ nghe, máy chủ không cộng hai lần, dòng nhắc 80% (tools/check_usage.js).
// 23. Giọng VieNeu đọc sẵn: chia đoạn đúng như trang đọc, giây bắt đầu từng đoạn, manifest, máy chủ /api/giong (Range, danh sách giọng);
//     trang đọc phát MP3 VieNeu, bấm đoạn = tua, chương chưa có -> giọng dự phòng, không đếm lượt Azure (tools/check_vieneu.js).
// 24. Xóa giọng VieNeu với kho R2 giả: nhiều trang danh sách, chỉ đúng cuốn/nhánh, xóa cùng sách, "Xóa giọng đọc"
//     chặn tên lạ, câu hỏi xác nhận, "còn dưới 1 phút" (tools/check_vieneu_delete.js).
// 25. Trang đọc đi theo giọng đọc: cuộn tới đường 30%, đoạn dài trượt dần, nút "Về chỗ đang đọc" (tools/check_follow.js).
// Kết thúc bằng "TẤT CẢ ĐỀU ỔN" hoặc danh sách lỗi (mã thoát 1).
import fs from "node:fs";
import path from "node:path";
import { ROOT_DIR, NOVELS_DIR, listDirs, readText } from "./utils.js";
import { buildAll } from "./build_all.js";
import { parseNotebook } from "./parse_notebook.js";
import { isPhimFolder, isPlainTruyenFolder } from "./books.js";
import { checkPlainTruyen } from "./check_plain_truyen.js";
import { checkLogin } from "./check_login.js";
import { checkSave } from "./check_save.js";
import { checkAdd } from "./check_add.js";
import { checkNotebook } from "./check_notebook.js";
import { checkHome } from "./check_home.js";
import { checkLibrary } from "./check_library.js";
import { checkLocation } from "./check_location.js";
import { checkSettings } from "./check_settings.js";
import { checkDangDoc } from "./check_dang_doc.js";
import { checkVoice } from "./check_voice.js";
import { checkGoogleTts } from "./check_google_tts.js";
import { checkUsage } from "./check_usage.js";
import { checkPosition } from "./check_position.js";
import { checkDetail } from "./check_detail.js";
import { checkPhim } from "./check_phim.js";
import { checkStorage } from "./check_storage.js";
import { checkHighlight } from "./check_highlight.js";
import { checkEpubLibrary } from "./check_epub_library.js";
import { checkVieneu } from "./check_vieneu.js";
import { checkVieneuDelete } from "./check_vieneu_delete.js";
import { checkFollow } from "./check_follow.js";
import { cleanEpubNotes } from "../js/epub-notes.js";

const errors = [];
const MAX_COVER_KB = 300; // ảnh bìa nặng hơn mức này là chưa thu nhỏ

// Đường dẫn ngắn cho dễ đọc, ví dụ "novels/even-better/index.html"
const short = (file) => path.relative(ROOT_DIR, file).replace(/\\/g, "/");

// Lấy mọi chỗ khớp mẫu tìm kiếm (phần trong ngoặc đầu tiên)
const findAll = (text, pattern) => [...text.matchAll(pattern)].map((m) => m[1]);

// Bước 1: tạo lại trang, giấu bớt chữ in ra cho gọn.
function checkBuild() {
  const log = console.log;
  console.log = () => {};
  try {
    buildAll();
  } catch (e) {
    errors.push(`Tạo trang bị lỗi: ${e.message}`);
  } finally {
    console.log = log;
  }
}

// Bước 2: mỗi thư mục sách có đủ file cần thiết.
function checkBooks() {
  for (const book of listDirs(NOVELS_DIR)) {
    const dir = path.join(NOVELS_DIR, book);
    // Phim (review.md "type: phim", DECISIONS 24, 26) và truyện không có file Kindle (DECISIONS 30):
    // review.md + cover.jpg + trang index.html. Truyện Kindle: notes.json + cover.jpg + index.html.
    // (Thư mục không có file Kindle mà review.md thiếu "title:" thì bị báo thiếu notes.json.)
    const needed = isPhimFolder(dir) || isPlainTruyenFolder(dir) ? ["review.md", "cover.jpg", "index.html"] : ["notes.json", "cover.jpg", "index.html"];
    for (const name of needed) {
      if (!fs.existsSync(path.join(dir, name))) errors.push(`Sách '${book}' thiếu file ${name}`);
    }
    // Ảnh bìa quá nặng làm trang mở chậm trên điện thoại -> nhắc chạy npm run covers
    const cover = path.join(dir, "cover.jpg");
    if (fs.existsSync(cover) && fs.statSync(cover).size > MAX_COVER_KB * 1024) {
      errors.push(`Sách '${book}': cover.jpg nặng hơn ${MAX_COVER_KB} KB, hãy chạy npm run covers`);
    }
    const notes = path.join(dir, "notes.json");
    const notebook = path.join(dir, "notebook.html");
    if (fs.existsSync(notes)) {
      try {
        const data = JSON.parse(readText(notes));
        // notes.json không có notebook.html = ghi chú chép từ trang đọc EPUB (DECISIONS 29): phải đúng dạng
        if (!fs.existsSync(notebook) && !cleanEpubNotes(data)) {
          errors.push(`Sách '${book}': notes.json không có notebook.html nhưng cũng không phải ghi chú EPUB đúng dạng`);
        }
        // Mỗi truyện một nguồn ghi chú: có notebook.html thì notes.json phải là của Kindle
        if (fs.existsSync(notebook) && data.source === "epub") errors.push(`Sách '${book}': vừa có file Kindle vừa có ghi chú EPUB`);
      } catch (e) {
        errors.push(`Sách '${book}': notes.json hỏng (${e.message})`);
      }
    }
    // notes.json phải khớp với file Kindle (notebook.html), nếu không là quên chạy npm run parse
    if (fs.existsSync(notebook) && fs.existsSync(notes)) {
      try {
        const fresh = JSON.stringify(parseNotebook(readText(notebook)), null, 2);
        if (fresh !== readText(notes)) errors.push(`Sách '${book}': notes.json cũ, hãy chạy npm run parse`);
      } catch (e) {
        errors.push(`Sách '${book}': đọc notebook.html bị lỗi (${e.message})`);
      }
    }
  }
}

const isExternal = (link) => /^(https?:|mailto:|data:|\/\/)/.test(link);

// Link tới file khác: file đó phải tồn tại.
function checkFileLinks(file, links) {
  for (const link of links) {
    if (!link || link.startsWith("#") || isExternal(link)) continue;
    let linkPath = link.split("#")[0].split("?")[0];
    try {
      linkPath = decodeURIComponent(linkPath); // "%20" -> dấu cách
    } catch {
      // mã % viết sai: để nguyên, nếu file không có sẽ báo link hỏng
    }
    let target = path.resolve(path.dirname(file), linkPath);
    if (fs.existsSync(target) && fs.statSync(target).isDirectory()) target = path.join(target, "index.html");
    if (!fs.existsSync(target)) errors.push(`${short(file)}: link hỏng -> ${link}`);
  }
}

// Bước 3a: link trong các trang HTML đã tạo.
function checkPages() {
  const pages = [path.join(ROOT_DIR, "index.html"), path.join(ROOT_DIR, "books", "index.html"), path.join(ROOT_DIR, "books", "add.html"), path.join(ROOT_DIR, "settings", "index.html"), path.join(ROOT_DIR, "dang-doc", "index.html"), path.join(ROOT_DIR, "dang-doc", "doc.html")];
  for (const book of listDirs(NOVELS_DIR)) {
    const page = path.join(NOVELS_DIR, book, "index.html");
    if (fs.existsSync(page)) pages.push(page);
  }
  for (const page of pages) {
    if (!fs.existsSync(page)) {
      errors.push(`Thiếu trang ${short(page)}`);
      continue;
    }
    const html = readText(page);
    checkFileLinks(page, findAll(html, /(?:href|src)="([^"]*)"/g));
    // Link nhảy tới chương (#ten-chuong) phải có id tương ứng
    const ids = new Set(findAll(html, /id="([^"]+)"/g));
    for (const anchor of findAll(html, /href="#([^"]+)"/g)) {
      if (!ids.has(anchor)) errors.push(`${short(page)}: không có mục #${anchor}`);
    }
  }
}

// Bước 3b: ảnh/phông chữ gọi trong CSS phải tồn tại.
function checkCss() {
  const cssDir = path.join(ROOT_DIR, "css");
  const files = fs.readdirSync(cssDir).filter((f) => f.endsWith(".css")).sort();
  for (const f of files) {
    const file = path.join(cssDir, f);
    // Bỏ qua hình vẽ nhúng thẳng trong CSS (url("data:...")): bên trong có thể có url() của riêng nó
    const css = readText(file).replace(/url\(\s*(["'])data:.*?\1\s*\)/g, "");
    checkFileLinks(file, findAll(css, /url\(\s*["']?([^"')]+)["']?\s*\)/g));
    // File CSS gọi thêm file CSS khác: @import "ten.css"
    checkFileLinks(file, findAll(css, /@import\s+["']([^"']+)["']/g));
  }
}

checkBuild();
checkBooks();
checkPages();
checkCss();
errors.push(...(await checkLogin()));
errors.push(...(await checkSave()));
errors.push(...(await checkAdd()));
errors.push(...checkNotebook());
errors.push(...checkHome());
errors.push(...checkLibrary());
errors.push(...checkLocation());
errors.push(...checkDetail());
errors.push(...checkPhim());
errors.push(...(await checkPlainTruyen()));
errors.push(...(await checkSettings()));
errors.push(...(await checkDangDoc()));
errors.push(...(await checkVoice()));
errors.push(...(await checkGoogleTts()));
errors.push(...(await checkUsage()));
errors.push(...(await checkPosition()));
errors.push(...(await checkStorage()));
errors.push(...(await checkHighlight()));
errors.push(...(await checkEpubLibrary()));
errors.push(...(await checkVieneu()));
errors.push(...(await checkVieneuDelete()));
errors.push(...checkFollow());

if (errors.length) {
  console.log(`CÓ ${errors.length} LỖI:`);
  for (const e of errors) console.log(" -", e);
  process.exit(1);
}
console.log("TẤT CẢ ĐỀU ỔN: tạo trang được, sách đủ file, không có link hỏng, cổng mật khẩu và chức năng lưu sách ổn.");
