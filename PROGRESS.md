# PROGRESS

Short status page: rewrite it, do not append a diary. Verification details go in commit messages.

## Where we are (2026-11-26)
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
  - Step 1 DONE on branch `truyen-phim` (DECISIONS 24), NOT yet merged into `dev`: new `review.md` keys (type, status, dates, drop, film info) read by `tools/books.js`; library page = filter Tất cả / Truyện / Phim + loan cards (truyện) / ticket cards (phim), drop look. The 4 books show as truyện, Đã xong. Checked by machine (fixture with phim + drop, desktop + 375 px screenshots); not yet seen by the user.
  - Step 2 DONE on branch `truyen-phim` (DECISIONS 25), NOT yet merged: truyện page header shared with the coming phim page (date line "đọc … – …", "DROP · …" or "Đang đọc" tag next to the rating, cover black-and-white when drop), card "Vì sao drop" (reason from `drop.md`, stop point, date) in the "Thông tin" tab. The 4 books look exactly as before (no new keys yet). Checked by machine (fixtures, desktop + 375 px screenshots); not yet seen by the user.
  - Step 3 DONE on branch `truyen-phim` (DECISIONS 26), NOT yet merged: phim page (poster with yellow frame, letter "Đôi lời muốn lói"; drop = letter "Vì sao drop" first). Add/edit page has a "Truyện / Phim" choice at the top + status, dates (dd/mm/yyyy), drop fields (stop point, drop date, reason); phim = film info + poster, no Kindle file. Server keeps all keys on edit, writes/removes `drop.md`, saves phim without a notebook. Checked by machine (fake GitHub, headless Edge driving the real page: add phim, add truyện drop, edit phim, edit truyện drop → done; desktop + 375 px screenshots); no real save online yet.

- "Đang đọc" listening page (DECISIONS 20, plan + design OK'd 2026-12-05). 4 steps, one plan each:
  - Step A DONE on `dev` (DECISIONS 21): menu "Đang đọc" → shelf `dang-doc/index.html` ("↑ Tải EPUB": file + language, preview of title/author/chapters/cover, "Lưu lên kệ"); click a book → `dang-doc/doc.html?sach=<slug>` (chapter list + chapter text, prev/next, "Xóa khỏi kệ"). Checked by machine (fake GitHub, desktop + 375 px screenshots with test EPUBs); a real upload on the dev preview not yet tried. Shelf is empty for now.
  - Step B: player with Microsoft Edge voices streamed by a Cloudflare Function: play/pause, ±15 s, speed 0.75–2×, previous/next chapter, chapter list, voice pick, tap a paragraph to listen from it, highlight the current paragraph; next chapter fetched ahead.
  - Step C: lock-screen playback and controls (Media Session) on Android + iPhone, auto next chapter, remember position on all devices.
  - Step D: backup voice sources (Azure, Google Cloud, Gemini, Cloudflare Workers AI, browser) with usage counting (stop at 90%) and a usage table on the Cài đặt page; step-by-step guide for the user to make each key (never in chat).

## Next steps
0. Truyện + phim: all 3 steps done on branch `truyen-phim`. Merge into `dev`, then on the dev preview the user tries: "+ Thêm sách" → choose Phim, add a real film (poster, dates, review); open it from the library (filter Phim); "Sửa" it; set a truyện to Drop with a reason, then back to Đã xong; delete a test film.
0b. User tries Step A on the dev preview: upload a real EPUB (Vietnamese; a big one near 25 MB too), wait 1–2 min, open it, switch chapters, try "Xóa khỏi kệ" on a test book. Then "Đang đọc" steps B → D, in order.
1. User tries adding (3a+3b), editing (3c) and deleting (DECISIONS 15) a book on the dev preview, the sort buttons and the "Cài đặt" page (switch off, then open a book on another device after 1–2 min) (real phone: two-finger zoom was not tested by machine; a real save of an edit and a real delete were not tested; delete a test book, e.g. add one first).
2. `/len-mang` when the user wants.

## Waiting for the user
- Library and book pages on a real phone.

## Things to remember
- User's wishes: look good on phones; clean, sensible code.
- The project lives in Downloads (not `C:\Users\Admin\Projects`); moving it is possible later.
- `assets/thumbnail.png` = the user's original icon picture, kept uncommitted on purpose.
