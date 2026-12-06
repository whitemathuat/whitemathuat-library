# PROGRESS

Short status page: rewrite it, do not append a diary. Verification details go in commit messages.

## Where we are (2026-12-06, VieNeu feature complete on dev)
- Live at https://whitemathuat-library.pages.dev (= `main`). Daily work on branch `dev`; it goes live only with `/len-mang`. Not online yet: `git log online..HEAD --oneline`.
- Generator is JavaScript (DECISIONS 4): `npm run parse`, `npm run covers`, `npm run build`, `npm run check`.
- Done on `dev`, checked by machine, mostly NOT yet tried by the user online:
  - Add / edit / delete books from the website (DECISIONS 11–15), cover crop, links, rating, review.
  - Home daily quote (16), library sort (17), "Cài đặt" page + `settings.json` (19), Kindle sub-chapters and bookmarks.
  - Truyện + phim (22–26): library filter + loan/ticket cards, status/dates/drop, phim page, add/edit page for both.
  - "Đang đọc" EPUB listening, Steps A–C (20, 21, 23, 27): shelf, reader, Azure voice player, locked screen, position on all devices.
  - EPUB files in Cloudflare R2 + "Dung lượng" panel (28).
  - **EPUB highlight → library (29) ALL 3 STEPS DONE**: 1 truyện without Kindle (30), 2 highlight + notes on the reader in KV (31), 3 "Thêm vào thư viện" / "Cập nhật thư viện (n mới)" / "Drop" + delete-from-shelf confirms (32). Step 3 checked by machine (fake GitHub/KV) + headless Edge desktop and 375 px with a stub server. Not tested: real GitHub commit + Action build of an EPUB book, real KV, real phones.

## Cloudflare setup: DONE (checked 2026-12-05)
- Production AND Preview have `AZURE_SPEECH_KEY` (secret), `AZURE_SPEECH_REGION = southeastasia`, KV `VI_TRI`, R2 `SACH_EPUB`. The user heard the Azure voice on the dev preview (book `me-muoi`).
- Voices for Vietnamese books: HoàiMy, NamMinh (Azure's only 2 native vi-VN voices) + Emma and Evelyn "Multilingual" (English voices told to read Vietnamese, slight accent; user picked them, DECISIONS 33). Emma/Evelyn not yet heard in the app.
- **Google voices (DECISIONS 35, 37)**: 7 voices on `dev` (Chirp 3 HD Aoede, Callirrhoe, Leda, Vindemiatrix, Charon + WaveNet A, B). Secret `GOOGLE_TTS_KEY` is on Cloudflare Production AND Preview (checked 2026-12-06), dev preview redeployed. Not yet heard by the user; 1 USD budget alert = user's job on Google Cloud. Since DECISIONS 38 a Google voice prefetches only 1 chunk, ~30 s before the current one ends (trying a voice now costs ~120–400 chars, not ~1,000).

## VieNeu-TTS (free Vietnamese voice, pre-made MP3s): ALL 4 STEPS DONE on `dev` (DECISIONS 39–42)
- Made on this PC (`C:\Users\Admin\Tools\vieneu`, `tools/vieneu/README.md`), voices Ngọc Linh / Đoan Trang / Mai Anh (DECISIONS 45, Ngọc Huyền dropped; samples = files 9–11 in `C:\Users\Admin\Music\vieneu-nghe-thu`), int8 ≈ 7 h of PC time per 10-hour book per voice, ~22 MB per hour of listening. Stored in R2 `<branch>/giong/<slug>/<voice>/`, played by the reader (top of the voice menu: "<name> · VieNeu (đọc sẵn)"). Chapters without MP3 are read by the last normal voice (default HoàiMy) with a small note.
- On R2 now: `dev/giong/me-muoi/doan-trang/` = me-muoi "Giới thiệu" only, and the same copied to `main/giong/me-muoi/doan-trang/` (2026-12-06). Old `ngoc-huyen` audio deleted from R2 (2026-12-06). Since `main/me-muoi.epub` exists, `doc-ca-cuon.cmd` now makes audio for the live site (main first).
- **Make the whole book**: double-click `tools\vieneu\doc-ca-cuon.cmd`, type the book, pick voice 1–3 (≈ 5 h for me-muoi, runs minimized, shows chapter % + book % + time left, can be stopped and started again, uploads each chapter as it finishes).
- Checked by machine (fake R2 / fake `<audio>`) + headless Edge desktop and 375 px with a stub server. NOT yet tried on Cloudflare (real R2 + login) or a real phone.
- **User tries on the dev preview** (after this push, wait 1–2 min): https://dev.whitemathuat-library.pages.dev/dang-doc/doc.html?sach=me-muoi&chuong=2
  1. Voice menu → "Đoan Trang · VieNeu (đọc sẵn)" → tap a paragraph in "Giới thiệu" (jumps there) → listen; "Chương 1" switches to HoàiMy with the note.
  2. Cài đặt (gear) → "Dung lượng": "Kho R2 · tổng" x / 10 GB, "Sách EPUB", "Giọng đọc VieNeu" (≈ 2 MB now).
  3. Optional (deletes the 2 test chapters for real; to get them back run `doc-ca-cuon.cmd`): reader left column, bottom → "Xóa giọng đọc" → read the box → confirm → the VieNeu voice leaves the menu. "Xóa khỏi kệ" now also deletes a book's audio (the box says so).

## Next steps
- **NEW (DECISIONS 47)**: "Giọng cao / trầm" (pitch −3…+3) in the speed box, only for Azure + WaveNet voices. Checked by machine (fake Azure/Google); not heard with real Azure/Google (no `.dev.vars` on this PC). User tries on the dev preview (wait 1–2 min after the push): https://dev.whitemathuat-library.pages.dev/dang-doc/doc.html?sach=me-muoi
  1. Voice HoàiMy → press play → tap the speed pill (1.0×) → "Giọng cao / trầm" + / − : the voice re-reads the paragraph higher/lower. 2. Pick a Chirp voice (Aoede): the row disappears.
- **NEW (DECISIONS 46)**: the reader page follows the voice + yellow "Về chỗ đang đọc" pill. Checked by machine + headless Edge test page (desktop + 375 px); not yet on the real reader with real audio. User tries on the dev preview (wait 1–2 min after the push): https://dev.whitemathuat-library.pages.dev/dang-doc/doc.html?sach=me-muoi
  1. Press play: each new paragraph slides to about 1/3 from the top. 2. Scroll away: the pill appears above the player (arrow points to the paragraph). 3. Tap it: back to the paragraph, following again.
- User checks Kẻ Song Trùng's chapter list on the dev preview (DECISIONS 43, 44): https://dev.whitemathuat-library.pages.dev/dang-doc/doc.html?sach=ke-song-trung — first entries should read Bìa sách, Mục Lục, Trang đầu, TÁC GIẢ, TÁC GIẢ (tiếp) ×2, CUỘC VÂY BẮT, then "1", "2"… indented under it. Indent not yet seen in a browser (local stub server was blocked).
0. User tries the new speed box on the reader (DECISIONS 34: − / + by 0.05, quick 0.9–1.5). User tries Emma + Evelyn in the reader's voice menu.
1. User tries DECISIONS 29 on the dev preview, on the shelf book: select words → Tô / Ghi chú → "Thêm vào thư viện" (check prefilled add page, save, wait 1–2 min, book page Annotation shows "đoạn N") → tô one more → "Cập nhật thư viện (1 mới)" → "Drop" (prefilled) → "Xóa khỏi kệ" (read the confirm) → upload the same EPUB again (same folder name): old highlights come back.
2. User tries on the dev preview: "+ Thêm" → Truyện without a Kindle file (type title + author, cover) → library card "chưa có highlight", book page; edit it; add a Phim; set a truyện to Drop and back; delete a test book.
3. Real phones (not testable by machine): listening with the screen locked on Android Chrome + iPhone Safari, lock-screen buttons, "Nghe tiếp" across devices. Known limits: iPhone usually no chapter buttons on the lock screen, may stop if Safari is closed; Android battery saver; seek bar is an estimate.
4. "Đang đọc" Step D DONE on `dev`: part 1 Google voices + backup (35), part 2 Azure usage estimate + Azure/Google rows on Cài đặt "Dung lượng" + small 80% note in the player (36). User: try the 7 Google voices; listen a few minutes with an Azure voice, pause, open Cài đặt and see "Giọng đọc · Azure" go up. Not seen in a real browser yet (Cài đặt rows, the player note).
5. `/len-mang` when the user wants.

## Things to remember
- Website saves land on `main` directly: `git pull origin main` into `dev` at the start of a session.
- R2 files are split by site: `main/…` (live) and `dev/…` (preview). EPUBs and VieNeu audio made on the preview do NOT show on the live site; copy them (`wrangler r2 object get` dev → `put` main). Done for me-muoi + ke-song-trung EPUBs and me-muoi Đoan Trang audio on 2026-12-06 (first deploy of "Đang đọc").
- The dev preview is behind Cloudflare Access (email code) before the site's own login. Cloudflare loads changed variables only on a new deployment.
- User's wishes: look good on phones; clean, sensible code. Reviews do not matter for now.
- The project lives in Downloads (not `C:\Users\Admin\Projects`). `assets/thumbnail.png` = the user's original icon picture, kept uncommitted on purpose.
