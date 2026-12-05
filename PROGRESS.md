# PROGRESS

Short status page: rewrite it, do not append a diary. Verification details go in commit messages.

## Where we are (2026-12-05)
- Live at https://whitemathuat-library.pages.dev (= `main`). Daily work on branch `dev`; it goes live only with `/len-mang`. What is not online yet: `git log online..HEAD --oneline`.
- Generator is JavaScript (DECISIONS 4): `npm run parse`, `npm run covers`, `npm run build`, `npm run check`.
- Look 2a done on all 3 pages (DECISIONS 5–7); login gate fixed (9); covers 600 px (8); test data cleaned (10).
- Add/edit books from the website (DECISIONS 11), 3 steps: all done on `dev`.
  - Step 1 (backend) done: `functions/api/save-book.js` + GitHub Action `build-books.yml`. Secrets set for Production and Preview; token check on the dev preview OK.
  - Step 2 done on `dev` (DECISIONS 12): page `books/add.html` ("+ Thêm sách" button on the library page). A real save on the dev preview worked (book `chim-hong-hac`, saved + auto-built by the GitHub Action).
  - Step 3a+3b done on `dev` (DECISIONS 13): cover drag/zoom frame (2:3, saved 600×900), reading links, rating, short note and review on the add page. Not yet tried by the user on the dev preview.
  - Step 3c done on `dev` (DECISIONS 14): "Sửa" button on each book page → `books/add.html?sua=<slug>`, pre-filled (cover in the crop frame, links, rating, note, review); Kindle file optional; only changed parts are sent; date becomes today. Not yet tried by the user online.
  - "Xóa sách" done on `dev` (DECISIONS 15): on the edit page, confirm box, server removes the whole book folder in one commit. Tested with a fake GitHub only; not yet tried online.
  - The dev preview is behind Cloudflare Access (email code) before the site's own login. Cloudflare loads changed variables only on a new deployment.
- Sub-chapters (on `dev`): Kindle headings like "- 4 > Page 27" give each entry a `chapter` ("4"); the book page shows them as small headings under the parent chapter (and indented in "Theo chương"), name only, no "Chương" prefix. Books without them are unchanged. First such book: `novels/chim-hong-hac` (saved by the user from the website on `dev`, re-parsed). Loose Kindle copies in the project root were deleted (2026-11-26, user asked).
- Reviews: user said they do not matter for now (Unknown Lover text kept, Even Better empty).

- Home quote (on `dev`, DECISIONS 16): one random highlight-with-note per day (Vietnam time) from all books; the pinned quote is gone. New/deleted books join/leave the list on the next rebuild.
- Library sort (on `dev`, DECISIONS 17): buttons "Mới thêm" / "A → Z" on the library page; `review.md` keeps the date a book was added (`added:`), editing does not change it. Checked by machine (desktop + 375 px); not yet tried by the user.
- "Cài đặt" page (on `dev`, DECISIONS 19): gear icon in the top menu of every page; switch "Hiện vị trí highlight" saved to `settings.json` on GitHub, shared by all devices (other devices after 1–2 min, this one at once). Replaces the "Ẩn vị trí" button of DECISIONS 18. Checked by machine (desktop + 375 px, fake save); a real save on the dev preview not yet tried.
- Kindle Bookmarks (on `dev`): bookmark lines (no text) are skipped; before, they stole the next heading and broke highlight+note pairs (Giam Cầm Trong Đêm Dài re-parsed: 137 pairs, 0 loose notes).

- Truyện + phim (2026-12-05): only these two (Anime/Manga/Game shelves removed). Design chosen = DECISIONS 22 (mockups in `docs/design-truyen-phim/`). 3 steps:
  - Step 1 DONE on branch `truyen-phim` (DECISIONS 24), merged into `dev`: new `review.md` keys (type, status, dates, drop, film info) read by `tools/books.js`; library page = filter Tất cả / Truyện / Phim + loan cards (truyện) / ticket cards (phim), drop look. The 4 books show as truyện, Đã xong. Checked by machine (fixture with phim + drop, desktop + 375 px screenshots); not yet seen by the user.
  - Step 2 DONE on branch `truyen-phim` (DECISIONS 25), merged into `dev`: truyện page header shared with the coming phim page (date line "đọc … – …", "DROP · …" or "Đang đọc" tag next to the rating, cover black-and-white when drop), card "Vì sao drop" (reason from `drop.md`, stop point, date) in the "Thông tin" tab. The 4 books look exactly as before (no new keys yet). Checked by machine (fixtures, desktop + 375 px screenshots); not yet seen by the user.
  - Step 3 DONE on branch `truyen-phim` (DECISIONS 26), merged into `dev`: phim page (poster with yellow frame, letter "Đôi lời muốn lói"; drop = letter "Vì sao drop" first). Add/edit page has a "Truyện / Phim" choice at the top + status, dates (dd/mm/yyyy), drop fields (stop point, drop date, reason); phim = film info + poster, no Kindle file. Server keeps all keys on edit, writes/removes `drop.md`, saves phim without a notebook. Checked by machine (fake GitHub, headless Edge driving the real page: add phim, add truyện drop, edit phim, edit truyện drop → done; desktop + 375 px screenshots); no real save online yet.

- "Đang đọc" listening page (DECISIONS 20). 4 steps; A–C done on `dev`, all checked by machine only (fake voice + fake KV, headless Edge desktop + 375 px):
  - Step A (21): shelf `dang-doc/index.html` ("↑ Tải EPUB") + reader `dang-doc/doc.html?sach=<slug>`. Shelf is empty for now.
  - Step B (23): player (play/pause, ±15 s, speed, chapters, voice, tap a paragraph, highlight, auto next chapter). Voice = official Azure Speech F0.
  - Step C (27): goes on with the screen locked (next part / next chapter), lock-screen controls (title, cover, play/pause, ±15 s, chapter buttons), listening place remembered on every device + "Nghe tiếp từ chương X" button (never plays by itself). Without the KV link it remembers only on that device.
  - **User must do (Claude guides step by step, never keys in chat):** 1) Azure Speech key (free F0) → Cloudflare secrets `AZURE_SPEECH_KEY` + `AZURE_SPEECH_REGION` (Production AND Preview). 2) Link the KV store: Pages project → Settings → Bindings → Add → KV namespace, name `VI_TRI`, namespace `doc-gay-vi-tri` (Production AND Preview). 3) New dev deployment (push), then try it.
  - **Try on real phones (not testable by machine):** Android Chrome + iPhone Safari: play, lock the screen, listen across a chapter end; lock-screen buttons; a phone call in the middle, then play again; stop on phone, open on computer → "Nghe tiếp". Known limits: iPhone shows ±15 s but usually no chapter buttons; iPhone may stop if Safari is closed from the app switcher or after very long silence; Android battery saver can kill a background tab; the seek bar is an estimate.
  - Reader extras (on `dev`): "Đổi ngôn ngữ" button under the chapter list (fixes a wrong language chosen at upload; voices change with it); on desktop the left column scrolls on its own when taller than the screen (confirm boxes always reachable). Not yet tried by the user.
  - Step D: Google Cloud TTS as backup, usage counting (stop at 90%), 1 USD budget alert, usage table on the Cài đặt page.

- EPUB storage → Cloudflare R2 + "Dung lượng" on the Cài đặt page (DECISIONS 28, on `dev`, checked by machine with a fake R2 only). **Until the user turns on R2 and binds it, "Tải EPUB" on the dev preview says "Chưa gắn kho R2".** User must do (Claude guides): add a card + enable R2 in Cloudflare, create bucket `doc-gay-epub`, bind it to the Pages project as `SACH_EPUB` (Production AND Preview), then a new dev deployment. Old test book `me-muoi` deleted (user asked, 2026-12-05); the shelf is empty.

- EPUB highlight → library (DECISIONS 29): design OK'd 2026-12-05 (mockups `docs/design-epub-highlight/`), nothing built yet. 3 steps, one chat each:
  - Step 1: truyện without a Kindle file (title/author in `review.md`; card "chưa có highlight"; page without Annotation tab; add/edit page, save-book and `npm run check` accept it).
  - Step 2: highlight + notes on the EPUB reader, saved in KV (all devices).
  - Step 3: "Thêm vào thư viện / Cập nhật thư viện" + "Drop" from the reader (prefilled add page), delete-from-shelf confirms.

## Next steps
00. **Next chat: DECISIONS 29 Step 1** (truyện without Kindle). Read DECISIONS 29 + mockup 2 (part 3) and 3 (parts 1–2) first.
0. Truyện + phim: all 3 steps done and merged into `dev`. On the dev preview the user tries: "+ Thêm sách" → choose Phim, add a real film (poster, dates, review); open it from the library (filter Phim); "Sửa" it; set a truyện to Drop with a reason, then back to Đã xong; delete a test film.
0b. User: Azure key + 2 secrets + KV link (above), upload a real EPUB on the dev preview, listen on Android + iPhone with the screen locked. Then Step D (Google backup + usage counting).
1. User tries adding (3a+3b), editing (3c) and deleting (DECISIONS 15) a book on the dev preview, the sort buttons and the "Cài đặt" page (switch off, then open a book on another device after 1–2 min) (real phone: two-finger zoom was not tested by machine; a real save of an edit and a real delete were not tested; delete a test book, e.g. add one first).
2. `/len-mang` when the user wants.

## Waiting for the user
- Library and book pages on a real phone.

## Things to remember
- User's wishes: look good on phones; clean, sensible code.
- The project lives in Downloads (not `C:\Users\Admin\Projects`); moving it is possible later.
- `assets/thumbnail.png` = the user's original icon picture, kept uncommitted on purpose.
