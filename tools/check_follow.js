// Kiểm tra "đi theo giọng đọc" trên trang đọc (DECISIONS 46), không cần trình duyệt:
// 1. Phép tính (js/follow-helpers.js): đoạn còn ló trên màn hình hay ở trên/dưới, phần đoạn đã đọc,
//    cuộn bao nhiêu để đoạn nằm ở đường 30%, đoạn dài trượt dần, lệch ít thì không cuộn.
// 2. Trang đọc có nút #pl-follow trong #player, js/voice-ui.js dùng js/follow-reading.js, CSS có kiểu cho nút.
// Trả về danh sách lỗi (rỗng = ổn). Được gọi từ check.js.
import path from "node:path";
import { ROOT_DIR, readText } from "./utils.js";
import { whereIs, readShare, scrollDelta, MIN_MOVE } from "../js/follow-helpers.js";

export function checkFollow() {
  const errors = [];
  const expect = (name, got, want) => {
    if (JSON.stringify(got) !== JSON.stringify(want)) errors.push(`Đi theo giọng đọc, ${name}: ra ${JSON.stringify(got)}, cần ${JSON.stringify(want)}`);
  };

  // ---------- 1. Phép tính ----------
  const view = { top: 0, bottom: 1000 }; // màn hình cao 1000 px -> đường 30% ở 300 px
  expect("đoạn ở giữa màn hình", whereIs({ top: 400, bottom: 500 }, view), "visible");
  expect("đoạn ló một chút ở đáy", whereIs({ top: 990, bottom: 1100 }, view), "visible");
  expect("đoạn ở phía trên", whereIs({ top: -300, bottom: -10 }, view), "up");
  expect("đoạn ở phía dưới", whereIs({ top: 1200, bottom: 1300 }, view), "down");

  expect("chưa nghe giây nào", readShare(0, 300, 1), 0);
  expect("nghe 10 giây đoạn 300 chữ", readShare(10, 300, 1), 0.5);
  expect("tốc độ 1.5", readShare(10, 300, 1.5), 0.75);
  expect("không quá 1", readShare(100, 300, 1), 1);
  expect("đoạn rỗng", readShare(5, 0, 1), 0);

  expect("đoạn ngắn ở dưới -> cuộn xuống tới đường 30%", scrollDelta({ top: 800, bottom: 900 }, view), 500);
  expect("đoạn ngắn ở trên -> cuộn lên", scrollDelta({ top: -200, bottom: -100 }, view), -500);
  expect("đã gần đúng chỗ -> không cuộn", scrollDelta({ top: 300 + MIN_MOVE - 1, bottom: 400 }, view), 0);
  expect("đoạn ngắn không trượt dần dù đã nghe", scrollDelta({ top: 300, bottom: 400 }, view, 0.9), 0);
  expect("đoạn dài, mới bắt đầu -> đầu đoạn ở đường 30%", scrollDelta({ top: 300, bottom: 1500 }, view, 0), 0);
  expect("đoạn dài, nghe được nửa -> trượt xuống nửa đoạn", scrollDelta({ top: 300, bottom: 1500 }, view, 0.5), 600);
  expect("phần nhìn thấy bị thanh phát che", scrollDelta({ top: 500, bottom: 550 }, { top: 0, bottom: 500 }), 350);

  // ---------- 2. Trang đọc nối đủ ----------
  const page = readText(path.join(ROOT_DIR, "dang-doc", "doc.html"));
  const player = page.slice(page.indexOf('id="player"'), page.indexOf("</section>", page.indexOf('id="player"')));
  if (!player.includes('id="pl-follow"')) errors.push('Đi theo giọng đọc: dang-doc/doc.html thiếu nút #pl-follow trong #player');
  if (!/id="pl-follow"[^>]*hidden/.test(player)) errors.push("Đi theo giọng đọc: nút #pl-follow phải ẩn lúc đầu");
  if (!readText(path.join(ROOT_DIR, "js", "voice-ui.js")).includes('from "./follow-reading.js"')) errors.push("Đi theo giọng đọc: js/voice-ui.js không dùng js/follow-reading.js");
  const css = readText(path.join(ROOT_DIR, "css", "dang-doc.css"));
  if (!css.includes(".pl-follow[hidden]") || !css.includes('.pl-follow[data-dir="up"]')) errors.push("Đi theo giọng đọc: css/dang-doc.css thiếu kiểu cho nút #pl-follow");
  return errors;
}
