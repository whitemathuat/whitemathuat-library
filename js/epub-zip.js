// Mở file .zip (EPUB là một file zip) ngay trên trình duyệt, không cần thư viện.
// Đọc "mục lục" cuối file zip (central directory) để biết có những file nào, rồi giải nén
// từng file khi cần bằng DecompressionStream("deflate-raw") có sẵn trong trình duyệt (và trong Node).
// Không dùng gì của trang web (DOM), nên tools/check_dang_doc.js thử được trong Node.

const EOCD_SIGNATURE = 0x06054b50; // "Cuối mục lục zip"
const CENTRAL_SIGNATURE = 0x02014b50; // một dòng trong mục lục
const LOCAL_SIGNATURE = 0x04034b50; // đầu mỗi file nén ("PK\3\4")

// Đọc danh sách file trong zip. bytes = Uint8Array của cả file.
// Trả về Map: tên file -> { method, compressedSize, size, localOffset }
export function readZipEntries(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // Tìm khối "cuối mục lục" từ cuối file ngược lên (có thể có lời chú thích dài tới 64 KB phía sau)
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) {
    if (view.getUint32(i, true) === EOCD_SIGNATURE) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("File không phải EPUB (không đọc được phần zip)");

  const count = view.getUint16(eocd + 10, true);
  let pos = view.getUint32(eocd + 16, true);
  const names = new TextDecoder("utf-8");
  const entries = new Map();
  for (let n = 0; n < count; n++) {
    if (pos + 46 > bytes.length || view.getUint32(pos, true) !== CENTRAL_SIGNATURE) {
      throw new Error("Mục lục của file EPUB bị hỏng");
    }
    const nameLength = view.getUint16(pos + 28, true);
    const extraLength = view.getUint16(pos + 30, true);
    const commentLength = view.getUint16(pos + 32, true);
    const name = names.decode(bytes.subarray(pos + 46, pos + 46 + nameLength));
    entries.set(name, {
      method: view.getUint16(pos + 10, true), // 0 = để nguyên, 8 = nén deflate
      compressedSize: view.getUint32(pos + 20, true),
      size: view.getUint32(pos + 24, true),
      localOffset: view.getUint32(pos + 42, true),
    });
    pos += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

// Giải nén dữ liệu kiểu deflate (cách nén thường gặp nhất trong zip).
export async function inflateRaw(data) {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// Lấy ra nội dung một file trong zip (Uint8Array).
export async function unzipEntry(bytes, entry) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const at = entry.localOffset;
  if (view.getUint32(at, true) !== LOCAL_SIGNATURE) throw new Error("File EPUB bị hỏng");
  const start = at + 30 + view.getUint16(at + 26, true) + view.getUint16(at + 28, true);
  const data = bytes.subarray(start, start + entry.compressedSize);
  if (entry.method === 0) return data;
  if (entry.method === 8) return inflateRaw(data);
  throw new Error(`File EPUB nén theo kiểu lạ (${entry.method})`);
}
