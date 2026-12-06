// Đọc một cuốn EPUB (đã có trong máy dưới dạng bytes): tên sách, tác giả, ngôn ngữ, ảnh bìa,
// danh sách chương (theo thứ tự đọc) và chữ của từng chương.
// Cách EPUB xếp file: META-INF/container.xml chỉ tới file .opf; file .opf liệt kê mọi file
// (manifest), thứ tự đọc (spine) và mục lục (nav.xhtml ở EPUB 3, toc.ncx ở EPUB 2).
// Không dùng DOM (chỉ tìm thẻ bằng mẫu chữ), nên Node thử được (tools/check_dang_doc.js).
import { readZipEntries, unzipEntry } from "./epub-zip.js";
import { decodeEntities, plainText, htmlToParagraphs } from "./epub-text.js";

// Các thuộc tính của một thẻ: '<item id="a" href="b.xhtml"/>' -> { id: "a", href: "b.xhtml" }
export function tagAttrs(tag) {
  const attrs = {};
  for (const m of tag.matchAll(/([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) {
    attrs[m[1].toLowerCase()] = decodeEntities(m[3] ?? m[4]);
  }
  return attrs;
}

// Mọi thẻ <ten ...> trong đoạn xml (bỏ qua tiền tố kiểu "opf:"), trả về thuộc tính của từng thẻ.
const allTags = (xml, name) => [...xml.matchAll(new RegExp(`<(?:\\w+:)?${name}\\b[^>]*>`, "gi"))].map((m) => tagAttrs(m[0]));

// Chữ bên trong thẻ đầu tiên tên này, ví dụ <dc:title>Tên sách</dc:title>. Không có -> "".
function firstText(xml, name) {
  const m = new RegExp(`<(?:\\w+:)?${name}\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?${name}>`, "i").exec(xml);
  return m ? plainText(m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")) : "";
}

// Ghép đường dẫn tương đối: ("OEBPS/text/c1.xhtml", "../img/a.jpg") -> "OEBPS/img/a.jpg". Bỏ phần "#..."
export function resolvePath(fromFile, href) {
  let target = String(href).split("#")[0];
  try {
    target = decodeURIComponent(target);
  } catch {
    // mã % sai: để nguyên
  }
  const parts = fromFile.split("/").slice(0, -1);
  for (const part of target.split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return parts.join("/");
}

// Mục lục EPUB 3 (nav.xhtml): các link trong <nav epub:type="toc">, theo thứ tự.
function readNav(html, navPath) {
  const nav = /<nav\b[^>]*epub:type\s*=\s*["'][^"']*\btoc\b[^"']*["'][^>]*>([\s\S]*?)<\/nav>/i.exec(html) ?? /<nav\b[^>]*>([\s\S]*?)<\/nav>/i.exec(html);
  if (!nav) return [];
  return [...nav[1].matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)]
    .map((m) => ({ title: plainText(m[2]), file: resolvePath(navPath, tagAttrs(m[1]).href ?? "") }))
    .filter((t) => t.title && t.file);
}

// Mục lục EPUB 2 (toc.ncx): mỗi <navPoint> có <text>tên</text> và <content src="file"/>.
function readNcx(xml, ncxPath) {
  const toc = [];
  for (const piece of xml.split(/<(?:\w+:)?navPoint\b/i).slice(1)) {
    const title = firstText(piece, "text");
    const content = allTags(piece, "content")[0];
    if (title && content?.src) toc.push({ title, file: resolvePath(ncxPath, content.src) });
  }
  return toc;
}

// Mở cuốn sách. bytes = Uint8Array của file .epub.
// Trả về { title, author, language, coverPath, coverType, chapters: [{ title, path }], readFile, readChapter }
export async function openEpub(bytes) {
  const entries = readZipEntries(bytes);
  const decoder = new TextDecoder("utf-8");
  const readFile = async (name) => {
    const entry = entries.get(name);
    if (!entry) throw new Error(`EPUB thiếu file ${name}`);
    return unzipEntry(bytes, entry);
  };
  const readTextFile = async (name) => decoder.decode(await readFile(name));

  // 1. container.xml -> đường dẫn file .opf
  if (!entries.has("META-INF/container.xml")) throw new Error("File không phải EPUB (thiếu META-INF/container.xml)");
  const container = await readTextFile("META-INF/container.xml");
  const opfPath = allTags(container, "rootfile")[0]?.["full-path"];
  if (!opfPath) throw new Error("EPUB không ghi file .opf");
  const opf = await readTextFile(opfPath);

  // 2. Thông tin sách
  const metadata = /<(?:\w+:)?metadata\b[\s\S]*?<\/(?:\w+:)?metadata>/i.exec(opf)?.[0] ?? opf;
  const title = firstText(metadata, "title");
  const author = firstText(metadata, "creator");
  const language = firstText(metadata, "language").toLowerCase();

  // 3. Danh sách file (manifest): id -> { path, type, properties }
  const manifest = new Map();
  for (const item of allTags(opf, "item")) {
    if (!item.id || !item.href) continue;
    manifest.set(item.id, { path: resolvePath(opfPath, item.href), type: item["media-type"] ?? "", properties: item.properties ?? "" });
  }
  const items = [...manifest.values()];

  // 4. Ảnh bìa: kiểu EPUB 3 (properties="cover-image"), kiểu EPUB 2 (<meta name="cover">), hoặc file tên "cover"
  const coverMeta = allTags(metadata, "meta").find((m) => m.name === "cover")?.content;
  const isImage = (it) => it && it.type.startsWith("image/");
  const cover =
    items.find((it) => /\bcover-image\b/.test(it.properties)) ??
    (isImage(manifest.get(coverMeta)) ? manifest.get(coverMeta) : null) ??
    items.find((it) => isImage(it) && /cover/i.test(it.path));

  // 5. Mục lục: nav.xhtml (EPUB 3), nếu không có thì toc.ncx (EPUB 2)
  let toc = [];
  const nav = items.find((it) => /\bnav\b/.test(it.properties));
  if (nav && entries.has(nav.path)) toc = readNav(await readTextFile(nav.path), nav.path);
  if (!toc.length) {
    const spineTag = allTags(opf, "spine")[0] ?? {};
    const ncx = manifest.get(spineTag.toc) ?? items.find((it) => it.type === "application/x-dtbncx+xml");
    if (ncx && entries.has(ncx.path)) toc = readNcx(await readTextFile(ncx.path), ncx.path);
  }
  const tocTitle = new Map();
  for (const t of toc) if (!tocTitle.has(t.file)) tocTitle.set(t.file, t.title);

  // 6. Thứ tự đọc (spine) -> danh sách chương. Tên chương lấy từ mục lục.
  const chapters = [];
  for (const ref of allTags(opf, "itemref")) {
    const item = manifest.get(ref.idref);
    if (!item || ref.linear === "no" || !entries.has(item.path)) continue;
    chapters.push({ title: tocTitle.get(item.path) ?? "", path: item.path });
  }
  if (!chapters.length) throw new Error("EPUB không có chương nào");

  // 7. Trang không có trong mục lục (bìa, trang thông tin, lời đề tặng, chương bị cắt làm nhiều file...):
  //    đặt tên dễ hiểu thay vì "Phần n". Chỉ đổi TÊN, thứ tự chương giữ nguyên (vị trí đọc, highlight không lệch).
  let lastTitle = "";
  for (const c of chapters) {
    if (c.title) {
      lastTitle = c.title;
      continue;
    }
    const paragraphs = htmlToParagraphs(await readTextFile(c.path));
    c.title = untitledName(paragraphs, lastTitle);
  }

  return {
    title,
    author,
    language,
    coverPath: cover && entries.has(cover.path) ? cover.path : null,
    coverType: cover?.type ?? "",
    chapters,
    readFile,
    // Chữ của chương thứ i (đếm từ 0): danh sách đoạn { text, heading }
    readChapter: async (i) => htmlToParagraphs(await readTextFile(chapters[i].path)),
  };
}

// Tên cho một trang không có trong mục lục. paragraphs = chữ của trang, lastTitle = tên chương có tên gần nhất phía trước.
//   - Trang có dòng tiêu đề ngắn (vd. "Mục Lục") -> dùng dòng đó.
//   - Trước chương đầu tiên: trang không chữ -> "Bìa sách", còn lại -> "Trang đầu".
//   - Sau một chương có tên: là phần tiếp của chương đó -> "TÊN CHƯƠNG (tiếp)".
export function untitledName(paragraphs, lastTitle) {
  const heading = paragraphs.find((p) => p.heading)?.text ?? "";
  if (heading && heading.length <= 60) return heading;
  if (lastTitle) return `${lastTitle} (tiếp)`;
  return paragraphs.length ? "Trang đầu" : "Bìa sách";
}

// Ngôn ngữ ghi trong EPUB -> mã dùng trên trang ("vi" | "en" | "zh"), không rõ -> "".
export function guessLang(language) {
  const code = String(language ?? "").toLowerCase();
  if (code.startsWith("vi")) return "vi";
  if (code.startsWith("en")) return "en";
  if (code.startsWith("zh")) return "zh";
  return "";
}
