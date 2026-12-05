// Đổi trang HTML của một chương EPUB thành danh sách đoạn văn chữ trơn.
// Mỗi đoạn: { text, heading } (heading = true nếu là dòng tiêu đề h1–h6).
// Sau này trình đọc to (bước B) đọc từng đoạn và tô sáng đoạn đang đọc.
// Không dùng DOM: chạy được cả trên trình duyệt lẫn trong Node (tools/check_dang_doc.js).

const NAMED = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", shy: "",
  hellip: "…", mdash: "—", ndash: "–", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”",
  laquo: "«", raquo: "»", copy: "©", middot: "·", bull: "•", zwnj: "", zwj: "",
};

// Đổi các ký hiệu &amp; &#39; &#x1F600; ... về chữ thường.
export function decodeEntities(text) {
  return String(text).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code) => {
    if (code[0] === "#") {
      const n = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
    }
    return NAMED[code.toLowerCase()] ?? match;
  });
}

// Bỏ thẻ, giải ký hiệu, gộp khoảng trắng: "<b>Xin</b>  chào" -> "Xin chào"
export function plainText(html) {
  return decodeEntities(String(html).replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}

// Các thẻ chia đoạn: gặp thẻ mở hoặc đóng của chúng là sang đoạn mới.
const BLOCK = "p|div|li|blockquote|section|article|header|footer|aside|tr|dd|dt|pre|figcaption|caption|table|ul|ol|h[1-6]";
const BREAK = "\u0000"; // dấu tạm "hết đoạn"
const HEADING = "\u0001"; // dấu tạm "đoạn này là tiêu đề"

export function htmlToParagraphs(html) {
  let s = String(html);
  const body = /<body\b[^>]*>([\s\S]*)<\/body>/i.exec(s);
  if (body) s = body[1];
  s = s
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|head|svg|math)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<h[1-6]\b[^>]*>/gi, BREAK + HEADING)
    .replace(new RegExp(`</?(?:${BLOCK})\\b[^>]*>`, "gi"), BREAK)
    .replace(/<(?:br|hr)\b[^>]*>/gi, " ");
  const paragraphs = [];
  for (const piece of s.split(BREAK)) {
    const heading = piece.startsWith(HEADING);
    const text = plainText(piece.replace(HEADING, ""));
    if (text) paragraphs.push({ text, heading });
  }
  return paragraphs;
}
