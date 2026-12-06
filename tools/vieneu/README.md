# VieNeu-TTS on this PC (DECISIONS 39)

Free Vietnamese voice that runs on the computer (CPU), used to make MP3s ahead of time. Nothing here runs on Cloudflare and nothing is part of `npm run check`.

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
