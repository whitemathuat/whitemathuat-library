"""Làm sách nói bằng giọng VieNeu-TTS cho một cuốn trên kệ "Đang đọc" (DECISIONS 39, 40).

Mỗi chương -> một file MP3 + giây bắt đầu của từng đoạn (manifest.json), rồi gửi lên kho R2
để trang đọc phát (bước 3). Chạy được nhiều lần: chương đã làm xong thì bỏ qua (làm tiếp chỗ dở).

Chạy bằng Python trong môi trường riêng (xem tools/vieneu/README.md), ví dụ:
  C:\\Users\\Admin\\Tools\\vieneu\\venv\\Scripts\\python.exe tools/vieneu/make_audio.py me-muoi --chapters 1-3
  (cả cuốn: bỏ --chapters, hoặc bấm đúp tools/vieneu/doc-ca-cuon.cmd)

Cách chia chương/đoạn KHÔNG viết lại ở đây: tools/vieneu/plan.js (Node) dùng đúng code của trang đọc,
nên "đoạn số i" trong MP3 = đoạn data-i trên trang. File này chỉ lo đọc thành tiếng, ghép, làm MP3, gửi lên.
"""
import argparse
import ctypes
import json
import os
import re
import shutil
import subprocess
import sys
import time
from importlib.metadata import version
from pathlib import Path

# Lưu mô hình tải về cạnh môi trường Python (ngoài repo), không vào thư mục người dùng.
os.environ.setdefault("HF_HOME", str(Path(sys.prefix).parent / "hf-cache"))
os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")  # Windows: bỏ lời cảnh báo vô hại

REPO = Path(__file__).resolve().parents[2]  # thư mục dự án
PLAN_JS = REPO / "tools" / "vieneu" / "plan.js"
OUT_ROOT = Path(r"C:\Users\Admin\Tools\vieneu\out")  # chỗ để MP3 làm ra (ngoài repo)
WRANGLER = Path(r"C:\Users\Admin\Downloads\white_translator\node_modules\.bin\wrangler.cmd")
BUCKET = "doc-gay-epub"  # kho R2 (gắn vào trang với tên SACH_EPUB)
OUT_RATE = 24000  # MP3 mono 24 kHz, 48 kbps: giống tools/vieneu/plan.js
KBPS = 48


LOG = None  # file nhật ký trong thư mục của sách (đặt trong main)


def say(text):
    """In ra màn hình và ghi thêm vào nhật ký (để xem lại sau một đêm chạy)."""
    print(text, flush=True)
    if LOG:
        with open(LOG, "a", encoding="utf-8") as f:
            f.write(f"{time.strftime('%d/%m %H:%M')}  {text}\n")


def run(cmd, cwd):
    """Chạy một lệnh, trả về (mã thoát, chữ in ra)."""
    p = subprocess.run([str(c) for c in cmd], cwd=cwd, capture_output=True, text=True, encoding="utf-8", errors="replace")
    return p.returncode, (p.stdout or "") + (p.stderr or "")


def start_log(folder):
    global LOG
    LOG = folder / "nhat-ky.txt"
    say("---- " + " ".join(sys.argv[1:]))


def keep_awake():
    """Windows: không cho máy ngủ khi đang làm (chạy cả đêm) + chạy nhẹ nhàng để máy vẫn dùng được."""
    if os.name != "nt":
        return
    ctypes.windll.kernel32.SetThreadExecutionState(0x80000000 | 0x00000001)  # ES_CONTINUOUS | ES_SYSTEM_REQUIRED
    ctypes.windll.kernel32.SetPriorityClass(ctypes.windll.kernel32.GetCurrentProcess(), 0x4000)  # BELOW_NORMAL


def parse_chapters(text, count):
    """'1-3,7' -> {0, 1, 2, 6} (người dùng đếm từ 1 như "Chương 1 / 90" trên trang đọc; máy đếm từ 0)."""
    if not text:
        return set(range(count))
    picked = set()
    for part in text.split(","):
        m = re.fullmatch(r"\s*(\d+)\s*(?:-\s*(\d+)\s*)?", part)
        if not m:
            sys.exit(f"--chapters không hiểu: {part!r} (ví dụ đúng: 1-3,7)")
        a, b = int(m.group(1)), int(m.group(2) or m.group(1))
        picked.update(n - 1 for n in range(a, b + 1) if 1 <= n <= count)
    return picked


def download_epub(slug, branch, folder):
    """Lấy file EPUB từ kho R2 (chỉ đọc). branch=None: thử 'main' (sách thật) rồi 'dev' (bản thử)."""
    target = folder / "book.epub"
    for b in [branch] if branch else ["main", "dev"]:
        code, out = run([WRANGLER, "r2", "object", "get", f"{BUCKET}/{b}/{slug}.epub", "--remote", "--file", target], folder)
        if code == 0 and target.exists() and target.stat().st_size > 0:
            say(f"Đã tải EPUB từ R2: {b}/{slug}.epub ({target.stat().st_size // 1024} KB)")
            return target, b
    target.unlink(missing_ok=True)
    sys.exit(f"Không thấy {slug}.epub trong kho R2 (đã thử {branch or 'main, dev'}).")


def upload(key, path, content_type, folder):
    """Gửi một file lên kho R2. Trả về True nếu được."""
    code, out = run([WRANGLER, "r2", "object", "put", f"{BUCKET}/{key}", "--file", path, "--content-type", content_type, "--remote"], folder)
    if code != 0:
        say(f"  ! Gửi {key} lỗi: {out.strip().splitlines()[-1] if out.strip() else code}")
    return code == 0


class Mp3Writer:
    """Ghép các đoạn âm thanh của một chương thành một MP3, nhớ mỗi đoạn bắt đầu ở giây nào."""

    def __init__(self, sample_rate):
        import lameenc
        self.rate = sample_rate
        self.samples = 0  # đã ghi bao nhiêu mẫu âm thanh (để tính giây)
        self.data = bytearray()
        self.enc = lameenc.Encoder()
        self.enc.set_channels(1)
        self.enc.set_in_sample_rate(sample_rate)
        self.enc.set_out_sample_rate(OUT_RATE)
        self.enc.set_bit_rate(KBPS)
        self.enc.set_quality(2)  # 2 = chất lượng cao, vẫn nhanh

    def add(self, wav):
        import numpy as np
        if len(wav):
            self.data += self.enc.encode((np.clip(wav, -1.0, 1.0) * 32767).astype(np.int16).tobytes())
            self.samples += len(wav)

    def silence(self, seconds):
        import numpy as np
        self.add(np.zeros(int(self.rate * seconds), dtype=np.float32))

    @property
    def seconds(self):
        return self.samples / self.rate

    def finish(self, path):
        self.data += self.enc.flush()
        tmp = path.with_suffix(".tmp")
        tmp.write_bytes(self.data)
        tmp.replace(path)  # đổi tên sau khi ghi xong: không bao giờ có MP3 dở


def make_chapter(tts, voice, ch, folder):
    """Đọc một chương thành MP3. Ghi chNNN.mp3 rồi chNNN.json (json có = chương đã xong)."""
    mp3 = Mp3Writer(tts.sample_rate)
    spoken = []
    items = ch["items"]
    for k, item in enumerate(items):
        spoken.append({"i": item["i"], "start": round(mp3.seconds, 3)})
        try:
            mp3.add(tts.infer(item["text"], voice=voice))
        except Exception as e:  # câu lạ làm máy lỗi: bỏ câu đó (im), làm tiếp
            say(f"  ! Đoạn {item['i']} không đọc được ({e.__class__.__name__}: {e}); để im.")
        if k < len(items) - 1:
            mp3.silence(item["pause"])
    path = folder / ch["file"]
    mp3.finish(path)
    result = {"n": ch["n"], "file": ch["file"], "hash": ch["hash"], "duration": round(mp3.seconds, 3), "bytes": path.stat().st_size, "spoken": spoken}
    (folder / ch["file"].replace(".mp3", ".json")).write_text(json.dumps(result), encoding="utf-8")
    return result


def main():
    ap = argparse.ArgumentParser(description="Làm sách nói VieNeu cho một cuốn trên kệ Đang đọc")
    ap.add_argument("book", help="tên thư mục sách trên kệ (vd me-muoi) hoặc đường dẫn file .epub")
    ap.add_argument("--voice", default="Ngọc Huyền", help="tên giọng VieNeu (mặc định Ngọc Huyền)")
    ap.add_argument("--chapters", default="", help="chương cần làm, đếm từ 1 như trang đọc, vd 1-3,7 (mặc định cả cuốn)")
    ap.add_argument("--fp32", action="store_true", help="dùng bản fp32 (chậm hơn ~1,5 lần) thay cho int8")
    ap.add_argument("--branch", choices=["main", "dev"], help="ngăn R2 (mặc định: ngăn có file EPUB, thử main trước)")
    ap.add_argument("--slug", help="tên thư mục sách khi đưa vào một file .epub trong máy")
    ap.add_argument("--no-upload", action="store_true", help="chỉ làm MP3 trong máy, không gửi lên R2")
    args = ap.parse_args()
    sys.stdout.reconfigure(encoding="utf-8")  # để in được chữ tiếng Việt trong cửa sổ Windows

    node = shutil.which("node")
    if not node:
        sys.exit("Không thấy Node.js (lệnh node) trên máy.")

    # 1. File EPUB: từ kho R2 theo tên sách, hoặc file trong máy
    if args.book.lower().endswith(".epub"):
        epub = Path(args.book).resolve()
        slug = args.slug or re.sub(r"[^a-z0-9]+", "-", epub.stem.lower()).strip("-")
        branch = args.branch
        if not args.no_upload and not (args.slug and branch):
            sys.exit("Với file .epub trong máy, cần --slug và --branch để gửi lên R2 (hoặc thêm --no-upload).")
        folder = OUT_ROOT / slug
        folder.mkdir(parents=True, exist_ok=True)
        start_log(folder)
    else:
        slug = args.book
        if not re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", slug):
            sys.exit(f"Tên sách không hợp lệ: {slug!r}")
        folder = OUT_ROOT / slug
        folder.mkdir(parents=True, exist_ok=True)
        start_log(folder)
        epub, branch = download_epub(slug, args.branch, folder)

    # 2. Kế hoạch đọc (chia chương/đoạn y như trang đọc) do plan.js làm
    plan_path = folder / "plan.json"
    code, out = run([node, PLAN_JS, "plan", epub, plan_path, slug, branch or "dev"], REPO)
    if code != 0:
        sys.exit(f"Không đọc được EPUB: {out.strip()}")
    say(out.strip())
    plan = json.loads(plan_path.read_text(encoding="utf-8"))

    voice = args.voice
    vid = re.sub(r"-+", "-", re.sub(r"[^a-z0-9]", "-", voice_ascii(voice))).strip("-")
    vfolder = folder / vid
    vfolder.mkdir(exist_ok=True)
    precision = "fp32" if args.fp32 else "int8"
    model = f"VieNeu-TTS v3 Turbo {precision} (vieneu {version('vieneu')})"
    picked = parse_chapters(args.chapters, len(plan["chapters"]))
    prefix = f"{branch}/giong/{slug}/{vid}/"

    # Chương nào còn phải làm (bỏ chương trống, bỏ chương đã xong với đúng chữ hiện tại)
    def is_done(ch):
        meta = vfolder / ch["file"].replace(".mp3", ".json")
        if not meta.exists() or not (vfolder / ch["file"]).exists():
            return False
        return json.loads(meta.read_text(encoding="utf-8")).get("hash") == ch["hash"]

    todo = [ch for ch in plan["chapters"] if ch["n"] in picked and ch["items"] and not is_done(ch)]
    chars = sum(len(it["text"]) for ch in todo for it in ch["items"])
    say(f"Giọng {voice} ({precision}), còn {len(todo)} chương ({chars} ký tự) -> {vfolder}")

    # Đã gửi lên R2 những file nào (để làm tiếp không gửi lại)
    sent_path = vfolder / "uploaded.json"
    sent = json.loads(sent_path.read_text(encoding="utf-8")) if sent_path.exists() else {}

    def sync():
        """Viết lại manifest.json, gửi các MP3 chưa gửi rồi gửi manifest (sau cùng)."""
        code, out = run([node, PLAN_JS, "manifest", plan_path, vfolder, voice, model], REPO)
        if code != 0:
            say(f"  ! Không viết được manifest: {out.strip()}")
            return
        if args.no_upload:
            return
        manifest = json.loads((vfolder / "manifest.json").read_text(encoding="utf-8"))
        for ch in manifest["chapters"]:
            if sent.get(ch["file"]) != ch["hash"] and upload(prefix + ch["file"], vfolder / ch["file"], "audio/mpeg", folder):
                sent[ch["file"]] = ch["hash"]
                sent_path.write_text(json.dumps(sent), encoding="utf-8")
        if upload(prefix + "manifest.json", vfolder / "manifest.json", "application/json", folder):
            say(f"  Đã gửi lên R2: {prefix} ({len(manifest['chapters'])} / {manifest['chapterCount']} chương)")

    if not todo:
        sync()  # có thể còn file chưa gửi từ lần trước
        say("Không còn chương nào phải làm.")
        return

    keep_awake()
    import numpy  # noqa: F401  (nạp sau khi đặt HF_HOME)
    from vieneu import Vieneu
    t0 = time.time()
    tts = Vieneu(precision=precision)
    say(f"Nạp mô hình: {time.time() - t0:.0f} s")

    done_chars = 0
    t_start = time.time()
    for ch in todo:
        n_chars = sum(len(it["text"]) for it in ch["items"])
        t1 = time.time()
        res = make_chapter(tts, voice, ch, vfolder)
        work = time.time() - t1
        done_chars += n_chars
        left = (time.time() - t_start) / done_chars * (chars - done_chars)
        say(f"Chương {ch['n'] + 1}/{len(plan['chapters'])} \"{ch['title']}\": {res['duration'] / 60:.1f} phút âm thanh, "
            f"{res['bytes'] / 1e6:.1f} MB, máy chạy {work / 60:.1f} phút (x{res['duration'] / max(work, 0.01):.2f}); "
            f"còn khoảng {left / 3600:.1f} giờ")
        sync()
    say("Xong.")


def voice_ascii(name):
    """'Ngọc Huyền' -> 'ngoc huyen' (giống voiceId trong js/vieneu-helpers.js)."""
    import unicodedata
    s = unicodedata.normalize("NFD", name).replace("đ", "d").replace("Đ", "D")
    return "".join(c for c in s if unicodedata.category(c) != "Mn").lower()


if __name__ == "__main__":
    main()
