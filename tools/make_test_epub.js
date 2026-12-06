// Tạo một file EPUB nhỏ ngay trong bộ nhớ, để thử phần đọc EPUB (tools/check_dang_doc.js).
// Chỉ dùng trong Node (zlib có sẵn), không dùng trên trang web.
import zlib from "node:zlib";

// Ghép các file thành một file zip. files = [{ name, data (chuỗi hoặc Buffer), store (true = không nén) }]
export function makeZip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, "utf-8");
    const raw = Buffer.isBuffer(f.data) ? f.data : Buffer.from(f.data, "utf-8");
    const packed = f.store ? raw : zlib.deflateRawSync(raw);
    const method = f.store ? 0 : 8;
    const crc = zlib.crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // tên file UTF-8
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, packed);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += 30 + name.length + packed.length;
  }
  const centralSize = centrals.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, end]);
}

const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Một cuốn EPUB. chapters = [{ title, body (HTML trong <body>) }]; cover = Buffer ảnh (không bắt buộc).
// Mục lục lồng nhau theo depth: chương con nằm TRONG chương cha (navPoint trong navPoint, <ol> trong <li>).
function nestToc(chapters, { open, close, childStart = "", childEnd = "" }) {
  let out = "";
  let prev = -1; // depth của mục vừa viết, -1 = chưa có
  chapters.forEach((c, i) => {
    if (c.inToc === false) return;
    const depth = c.depth ?? 0;
    if (prev >= 0 && depth > prev) out += childStart; // chương con đầu tiên: mục cha còn mở
    else if (prev >= 0) {
      out += close; // đóng mục trước
      for (let k = prev; k > depth; k--) out += childEnd + close; // đóng các mục cha đã hết con
    }
    out += open(c, i);
    prev = depth;
  });
  if (prev >= 0) out += close;
  for (let k = prev; k > 0; k--) out += childEnd + close;
  return out;
}

// epub2 = true: kiểu cũ (mục lục toc.ncx, bìa ghi bằng <meta name="cover">, file đặt trong thư mục con).
// chapters: [{ title, body, inToc?, depth? }] — inToc: false = chương không có trong mục lục (như trang bìa, lời đề tặng);
// depth = chương con lùi vào mấy bậc trong mục lục (mỗi lần chỉ tăng 1 bậc).
export function makeEpub({ title, author, language = "vi", chapters, cover = null, coverType = "image/png", epub2 = false }) {
  const dir = epub2 ? "OEBPS/" : "";
  const textDir = epub2 ? "Text/" : "";
  const files = [
    { name: "mimetype", data: "application/epub+zip", store: true },
    { name: "META-INF/container.xml", data: `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="${dir}content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>` },
  ];
  const items = [];
  const refs = [];
  chapters.forEach((c, i) => {
    const href = `${textDir}chuong ${i + 1}.xhtml`; // có dấu cách -> trong opf ghi %20
    items.push(`<item id="c${i + 1}" href="${href.replace(/ /g, "%20")}" media-type="application/xhtml+xml"/>`);
    refs.push(`<itemref idref="c${i + 1}"/>`);
    files.push({ name: `${dir}${href}`, data: `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${esc(c.title)}</title><style>p{margin:0}</style></head><body>${c.body}</body></html>` });
  });
  const ext = coverType === "image/png" ? "png" : "jpg";
  if (cover) {
    items.push(`<item id="anh-bia" href="${epub2 ? "Images/" : ""}cover.${ext}" media-type="${coverType}"${epub2 ? "" : ' properties="cover-image"'}/>`);
    files.push({ name: `${dir}${epub2 ? "Images/" : ""}cover.${ext}`, data: cover, store: true });
  }
  if (epub2) {
    items.push('<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>');
    const points = nestToc(chapters, {
      open: (c, i) => `<navPoint id="n${i + 1}" playOrder="${i + 1}"><navLabel><text>${esc(c.title)}</text></navLabel><content src="${textDir}chuong%20${i + 1}.xhtml#top"/>`,
      close: "</navPoint>",
    });
    files.push({ name: `${dir}toc.ncx`, data: `<?xml version="1.0"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><navMap>${points}</navMap></ncx>` });
  } else {
    items.push('<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>');
    const links = nestToc(chapters, { open: (c, i) => `<li><a href="chuong%20${i + 1}.xhtml">${esc(c.title)}</a>`, close: "</li>", childStart: "<ol>", childEnd: "</ol>" });
    files.push({ name: "nav.xhtml", data: `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol>${links}</ol></nav></body></html>` });
  }
  const coverMeta = epub2 && cover ? '<meta name="cover" content="anh-bia"/>' : "";
  files.push({
    name: `${dir}content.opf`,
    data: `<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="${epub2 ? "2.0" : "3.0"}"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${esc(title)}</dc:title><dc:creator opf:role="aut">${esc(author)}</dc:creator><dc:language>${language}</dc:language>${coverMeta}</metadata><manifest>${items.join("")}</manifest><spine${epub2 ? ' toc="ncx"' : ""}>${refs.join("")}</spine></package>`,
  });
  return makeZip(files);
}
