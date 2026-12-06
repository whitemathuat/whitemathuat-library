// Phép tính cho "đi theo giọng đọc" trên trang đọc (DECISIONS 46), không đụng tới trang web nên kiểm tra được bằng Node
// (tools/check_follow.js). Phần trang web: js/follow-reading.js.
// box = { top, bottom } của đoạn đang đọc, view = { top, bottom } phần màn hình nhìn thấy (đều tính bằng px từ mép trên màn hình).

// Đoạn đang đọc nằm ở khoảng 30% từ trên xuống phần nhìn thấy: mắt nhìn một chỗ cố định, phía dưới còn nhiều chữ.
export const ANCHOR = 0.3;
// Lệch ít hơn chừng này thì thôi không cuộn (đỡ trang rung nhẹ liên tục).
export const MIN_MOVE = 24;
// Khoảng ký tự đọc được mỗi giây ở tốc độ 1.0 (cùng ước tính với minutesLeft / showProgress).
export const CHARS_PER_SECOND = 15;

// Đoạn còn ló ra trong phần nhìn thấy không? Hết ló thì cho biết nó ở phía trên ("up") hay phía dưới ("down").
export function whereIs(box, view) {
  if (box.bottom <= view.top) return "up";
  if (box.top >= view.bottom) return "down";
  return "visible";
}

// Phần đoạn đã đọc (0..1), ước theo số giây đã nghe đoạn này, độ dài chữ và tốc độ.
export function readShare(seconds, chars, rate) {
  if (!chars || seconds <= 0) return 0;
  return Math.min(1, (seconds * CHARS_PER_SECOND * rate) / chars);
}

// Cần cuộn trang thêm bao nhiêu px (dương = xuống) để chữ đang đọc nằm ở đường ANCHOR.
// Đoạn ngắn: đưa đầu đoạn tới đường đó. Đoạn dài hơn 60% phần nhìn thấy: đưa chỗ đang đọc (ước theo share) tới đó,
// để trang trượt dần trong đoạn và chữ đang nghe không trôi khỏi màn hình. Lệch quá ít thì trả về 0.
export function scrollDelta(box, view, share = 0) {
  const height = view.bottom - view.top;
  const anchor = view.top + height * ANCHOR;
  const tall = box.bottom - box.top > height * 0.6;
  const point = box.top + (tall ? share * (box.bottom - box.top) : 0);
  const delta = Math.round(point - anchor);
  return Math.abs(delta) < MIN_MOVE ? 0 : delta;
}
