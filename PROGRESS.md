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

- Scope (2026-12-05): the project covers only truyện + phim; Anime/Manga/Game shelves removed from the library page. Mockups of 4 ways to split Truyện / Phim shown to the user (A filter tabs, B two shelves, C two rooms, D by status); waiting for their choice.

## Next steps
0. User picks how to split Truyện / Phim; then plan + build it.
1. User tries adding (3a+3b), editing (3c) and deleting (DECISIONS 15) a book on the dev preview, the sort buttons and the "Cài đặt" page (switch off, then open a book on another device after 1–2 min) (real phone: two-finger zoom was not tested by machine; a real save of an edit and a real delete were not tested; delete a test book, e.g. add one first).
2. `/len-mang` when the user wants.

## Waiting for the user
- Library and book pages on a real phone.

## Things to remember
- User's wishes: look good on phones; clean, sensible code.
- The project lives in Downloads (not `C:\Users\Admin\Projects`); moving it is possible later.
- `assets/thumbnail.png` = the user's original icon picture, kept uncommitted on purpose.
