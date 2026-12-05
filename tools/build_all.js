// Tạo lại toàn bộ trang web. Chạy: npm run build
import { pathToFileURL } from "node:url";
import { buildHome } from "./build_home.js";
import { buildLibrary } from "./build_library.js";
import { buildDetail } from "./build_detail.js";
import { buildPhim } from "./build_phim.js";
import { buildAdd } from "./build_add.js";
import { buildSettings } from "./build_settings.js";
import { buildDangDoc } from "./build_dang_doc.js";

export function buildAll() {
  console.log("--- Trang chủ ---");
  buildHome();
  console.log("--- Thư viện ---");
  buildLibrary();
  console.log("--- Trang từng cuốn sách ---");
  buildDetail();
  console.log("--- Trang từng phim ---");
  buildPhim();
  console.log("--- Trang Thêm sách ---");
  buildAdd();
  console.log("--- Trang Cài đặt ---");
  buildSettings();
  console.log("--- Trang Đang đọc ---");
  buildDangDoc();
}

// Chỉ tự chạy khi gọi thẳng file này (không chạy khi file khác import nó)
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  buildAll();
  console.log("Xong! Mở lại trang (F5) để xem.");
}
