// Phát MP3 giọng VieNeu "đọc sẵn" từ kho R2 (DECISIONS 40). Nằm sau cổng mật khẩu như mọi trang.
//   GET /api/giong?sach=<slug>&giong=<giọng>&tep=manifest.json  -> danh sách chương + giây bắt đầu từng đoạn
//   GET /api/giong?sach=<slug>&giong=<giọng>&tep=ch001.mp3      -> MP3 của chương 1
//   GET /api/giong?sach=<slug>                                  -> { voices: [...] } các giọng đã có (DECISIONS 41)
//   POST /api/giong  { slug, delete: true, voice? }             -> xóa giọng đọc của cuốn này, giữ sách (DECISIONS 42):
//        không có voice = mọi giọng; trả { ok, count, bytes } (số file + dung lượng đã xóa)
// Hỗ trợ "Range" (trình duyệt xin từng khúc file khi tua / bấm vào một đoạn): trả 206 + Content-Range.
// File nằm ở "<nhánh>/giong/<slug>/<giọng>/<tệp>" (làm trên máy tính bằng tools/vieneu/make_audio.py).

import { UserError, json, branchForHost, checkSlug, readJsonBody } from "./save-book.js";
import { epubBucket, deletePrefix } from "./epub-store.js";
import { audioKey, audioPrefix, bookAudioPrefix, isAudioFile, parseRange, MANIFEST_FILE } from "../../js/vieneu-helpers.js";

const VOICE_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export async function handleGiong(request, env) {
  try {
    const url = new URL(request.url);
    const branch = branchForHost(url.host);
    if (!branch) throw new UserError("Chỉ nghe được trên trang web chính hoặc bản thử dev", 403);
    if (request.method === "POST") return await deleteVoices(request, env, url, branch);
    if (request.method !== "GET" && request.method !== "HEAD") throw new UserError("Cách gọi không được hỗ trợ", 405);
    const slug = checkSlug({ slug: url.searchParams.get("sach") });
    const voice = url.searchParams.get("giong") ?? "";
    const file = url.searchParams.get("tep") ?? "";
    // Không hỏi giọng / file nào: trả danh sách giọng đã có cho cuốn này (trang đọc hỏi một lần lúc mở sách)
    if (!voice && !file) return await listVoices(epubBucket(env), branch, slug);
    if (!VOICE_RE.test(voice) || !isAudioFile(file)) throw new UserError("Tên giọng hoặc tên file không hợp lệ", 400);

    const bucket = epubBucket(env);
    const key = audioKey(branch, slug, voice, file);
    const info = await bucket.head(key);
    if (!info) throw new UserError("Chưa có giọng đọc sẵn này cho cuốn sách (hoặc đã bị xóa)", 404);

    const isManifest = file === MANIFEST_FILE;
    const headers = {
      "Content-Type": isManifest ? "application/json; charset=utf-8" : "audio/mpeg",
      "Accept-Ranges": "bytes",
      // manifest đổi mỗi khi làm xong thêm chương -> luôn hỏi lại; MP3 giữ 1 tuần (bước 3 thêm &v=<hash> khi file đổi)
      "Cache-Control": isManifest ? "no-cache" : "private, max-age=604800",
    };
    const range = isManifest ? null : parseRange(request.headers.get("Range"), info.size);
    if (range === "bad") {
      return new Response(null, { status: 416, headers: { ...headers, "Content-Range": `bytes */${info.size}` } });
    }
    if (request.method === "HEAD") {
      return new Response(null, { headers: { ...headers, "Content-Length": String(info.size) } });
    }
    if (!range) {
      const obj = await bucket.get(key);
      if (!obj) throw new UserError("File vừa bị xóa", 404);
      return new Response(obj.body, { headers: { ...headers, "Content-Length": String(info.size) } });
    }
    const obj = await bucket.get(key, { range });
    if (!obj) throw new UserError("File vừa bị xóa", 404);
    const end = range.offset + range.length - 1;
    return new Response(obj.body, {
      status: 206,
      headers: { ...headers, "Content-Length": String(range.length), "Content-Range": `bytes ${range.offset}-${end}/${info.size}` },
    });
  } catch (e) {
    if (e instanceof UserError) return json({ ok: false, message: e.message }, e.status);
    return json({ ok: false, message: "Lỗi không mong đợi khi lấy giọng đọc" }, 500);
  }
}

// Các thư mục giọng trong "<nhánh>/giong/<slug>/" -> { ok, voices: ["ngoc-huyen", ...] } (chưa có -> []).
// Trang đọc tự hỏi manifest.json của từng giọng (thư mục chưa có manifest thì bỏ qua).
async function listVoices(bucket, branch, slug) {
  const prefix = `${branch}/giong/${slug}/`;
  const voices = [];
  let cursor;
  do {
    const page = await bucket.list({ prefix, delimiter: "/", cursor });
    for (const p of page.delimitedPrefixes ?? []) {
      const id = p.slice(prefix.length).replace(/\/$/, "");
      if (VOICE_RE.test(id)) voices.push(id);
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return new Response(JSON.stringify({ ok: true, voices }), {
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-cache" },
  });
}

// "Xóa giọng đọc" trên trang đọc: bỏ MP3 + manifest trong R2 (mất thật, kho nhẹ đi ngay).
// Sách, highlight và chỗ đang nghe không bị đụng tới. Chỉ nhận JSON từ chính trang này (như các lệnh lưu khác).
async function deleteVoices(request, env, url, branch) {
  const body = await readJsonBody(request, url);
  if (body?.delete !== true) throw new UserError("Thiếu lệnh xóa", 400);
  const slug = checkSlug(body);
  const voice = body.voice ?? "";
  if (voice && (typeof voice !== "string" || !VOICE_RE.test(voice))) throw new UserError("Tên giọng không hợp lệ", 400);
  const bucket = epubBucket(env);
  const done = await deletePrefix(bucket, voice ? audioPrefix(branch, slug, voice) : bookAudioPrefix(branch, slug));
  if (!done.count) throw new UserError("Cuốn này không có giọng đọc sẵn để xóa", 404);
  return json({ ok: true, message: "Đã xóa giọng đọc. Sách và highlight vẫn giữ nguyên.", count: done.count, bytes: done.bytes });
}

export const onRequest = (context) => handleGiong(context.request, context.env);
