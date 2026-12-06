"""Nghe thử giọng VieNeu-TTS (DECISIONS 39).

Đọc một đoạn văn bằng vài giọng, lưu mỗi giọng thành một file MP3 và in tốc độ
(số giây âm thanh làm ra trong mỗi giây máy chạy).

Chạy bằng Python trong môi trường riêng (xem tools/vieneu/README.md), ví dụ:
  C:\\Users\\Admin\\Tools\\vieneu\\venv\\Scripts\\python.exe tools/vieneu/try_voices.py ^
      --text doan-van.txt --out C:\\Users\\Admin\\Music\\vieneu-nghe-thu
Thêm --precision int8 để thử bản nhanh hơn (chỉ dùng trên CPU có VNNI).
"""
import argparse
import os
import sys
import time
from pathlib import Path

# Lưu mô hình tải về cạnh môi trường Python (ngoài repo), không vào thư mục người dùng.
os.environ.setdefault("HF_HOME", str(Path(sys.prefix).parent / "hf-cache"))
os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")  # Windows: bỏ lời cảnh báo vô hại

import numpy as np  # noqa: E402  (phải đặt HF_HOME trước khi nạp thư viện)
import lameenc  # noqa: E402
from vieneu import Vieneu  # noqa: E402

# Giọng mặc định để thử: 4 nữ + 1 nam Bắc + 1 nam Nam.
DEFAULT_VOICES = ["Ngọc Huyền", "Trúc Ly", "Quỳnh Anh", "Mỹ Duyên", "Thiện Minh", "Đức Trí"]


def to_mp3(wav, sample_rate, path, kbps=48, out_rate=24000):
    """Đổi sóng âm (số thực -1..1) thành MP3 mono, 48 kbps, 24 kHz: đủ cho giọng nói, file nhỏ."""
    pcm = (np.clip(wav, -1.0, 1.0) * 32767).astype(np.int16).tobytes()
    enc = lameenc.Encoder()
    enc.set_channels(1)
    enc.set_in_sample_rate(sample_rate)
    enc.set_out_sample_rate(out_rate)
    enc.set_bit_rate(kbps)
    enc.set_quality(2)  # 2 = chất lượng cao, vẫn nhanh
    Path(path).write_bytes(enc.encode(pcm) + enc.flush())


def main():
    ap = argparse.ArgumentParser(description="Nghe thử giọng VieNeu-TTS")
    ap.add_argument("--text", required=True, help="file .txt chứa đoạn văn (UTF-8)")
    ap.add_argument("--out", required=True, help="thư mục lưu MP3")
    ap.add_argument("--voices", default=",".join(DEFAULT_VOICES), help="tên giọng, cách nhau dấu phẩy")
    ap.add_argument("--precision", default="fp32", choices=["fp32", "int8"])
    args = ap.parse_args()
    sys.stdout.reconfigure(encoding="utf-8")  # để in được chữ tiếng Việt trong cửa sổ Windows

    text = Path(args.text).read_text(encoding="utf-8").strip()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)

    t0 = time.time()
    tts = Vieneu(precision=args.precision)
    print(f"Nạp mô hình ({args.precision}): {time.time() - t0:.1f} s, {len(text)} ký tự")

    total_audio = total_work = 0.0
    for voice in [v.strip() for v in args.voices.split(",") if v.strip()]:
        t1 = time.time()
        wav = tts.infer(text, voice=voice)
        work = time.time() - t1
        audio = len(wav) / tts.sample_rate
        total_audio += audio
        total_work += work
        suffix = "" if args.precision == "fp32" else f" ({args.precision})"
        to_mp3(wav, tts.sample_rate, out / f"Giọng {voice}{suffix}.mp3")
        print(f"{voice}: {audio:.1f} s âm thanh trong {work:.1f} s  -> x{audio / work:.2f}")

    if total_work:
        speed = total_audio / total_work
        print(f"Trung bình: x{speed:.2f} (sách nói 10 giờ ≈ {10 / speed:.1f} giờ máy chạy)")


if __name__ == "__main__":
    main()
