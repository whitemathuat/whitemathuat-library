# VieNeu-TTS on this PC (DECISIONS 39, 40)

Free Vietnamese voice that runs on the computer (CPU), used to make MP3s ahead of time. Nothing here runs on Cloudflare. `npm run check` tests only the parts that need no Python (`plan.js`, `/api/giong`) via `tools/check_vieneu.js`.

**Whole book in one click:** double-click `tools/vieneu/doc-ca-cuon.cmd`, press Enter (= `me-muoi`, or type another shelf folder name), then pick a voice by number (1 Ngọc Linh, 2 Đoan Trang, 3 Mai Anh; Enter = 1); it runs minimized, shows a self-updating line `Chương 5/90: 42% · cả cuốn: 4% · còn khoảng 6.8 giờ`, keeps the PC awake, uploads each chapter to R2 when done, and can be closed and restarted any time (finished chapters are skipped). Log: `C:\Users\Admin\Tools\vieneu\out\<slug>\nhat-ky.txt`.

## Make audio for a shelf book (`make_audio.py`)
- `C:\Users\Admin\Tools\vieneu\venv\Scripts\python.exe tools/vieneu/make_audio.py me-muoi --chapters 1-3` (chapters counted from 1 like "Chương 1 / 90" on the reader; no `--chapters` = whole book). Options: `--voice "Ngọc Linh"|"Đoan Trang"|"Mai Anh"` (only these 3, `VOICES` in the script; default Ngọc Linh), `--fp32` (default int8), `--branch main|dev` (default: where the EPUB is, main first), `--no-upload`, or a local `.epub` path with `--slug` + `--branch`.
- Steps: EPUB from R2 (`wrangler r2 object get`, read-only) → `node tools/vieneu/plan.js plan` (same chapter/paragraph code as the reader, so paragraph i = `data-i`) → one MP3 per chapter + `chNNN.json` (paragraph start seconds) in `C:\Users\Admin\Tools\vieneu\out\<slug>\<voice-id>\` → `plan.js manifest` → upload MP3s, then `manifest.json` (`wrangler r2 object put --remote`). `uploaded.json` remembers what was sent.
- R2 keys: `<branch>/giong/<slug>/<voice-id>/ch001.mp3` + `manifest.json` (bucket `doc-gay-epub`), served by `/api/giong`.

## Where things are (all OUTSIDE the repo, never committed)
- `C:\Users\Admin\Tools\vieneu\python312\` : Python 3.12.10 from python.org (signed installer, no PATH change, no `py` launcher).
- `C:\Users\Admin\Tools\vieneu\venv\` : the Python environment with `vieneu`, `lameenc` (MP3 encoder) and `sea-g2p==0.10.0`.
- `C:\Users\Admin\Tools\vieneu\hf-cache\` : the downloaded voice model (set by the scripts through `HF_HOME`).
- `C:\Users\Admin\Tools\uv\uv.exe` : fast package installer (only used to install packages).

## Set it up again (new PC)
1. Download `python-3.12.10-amd64.exe` from python.org, then in PowerShell:
   `.\python-3.12.10-amd64.exe /quiet InstallAllUsers=0 TargetDir=C:\Users\Admin\Tools\vieneu\python312 PrependPath=0 Include_launcher=0 Shortcuts=0`
2. `C:\Users\Admin\Tools\vieneu\python312\python.exe -m venv C:\Users\Admin\Tools\vieneu\venv`
3. `C:\Users\Admin\Tools\vieneu\venv\Scripts\python.exe -m pip install vieneu lameenc "sea-g2p==0.10.0"`
4. Try it: `C:\Users\Admin\Tools\vieneu\venv\Scripts\python.exe tools/vieneu/try_voices.py --text doan-van.txt --out C:\Users\Admin\Music\vieneu-nghe-thu`
   (the model, ~1 GB, downloads on the first run).

## Windows quirks
- Smart App Control blocks unsigned/unknown program files: uv's own Python builds and `sea-g2p` 0.11.0 / 0.9.1 are blocked, python.org Python and `sea-g2p` 0.10.0 are allowed. Keep `sea-g2p` pinned at 0.10.0.
- No ffmpeg on this PC: MP3s are made with `lameenc` (mono, 24 kHz, 48 kbps ≈ 21 MB per hour of audio).
