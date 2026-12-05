# PROGRESS

Short status page: rewrite it, do not append a diary. Verification details go in commit messages.

## Where we are (2026-12-05)
- Live at https://whitemathuat-library.pages.dev (= `main`). Daily work on branch `dev`; it goes live only with `/len-mang`. Not online yet: `git log online..HEAD --oneline`.
- Generator is JavaScript (DECISIONS 4): `npm run parse`, `npm run covers`, `npm run build`, `npm run check`.
- Done on `dev`, checked by machine, mostly NOT yet tried by the user online:
  - Add / edit / delete books from the website (DECISIONS 11–15), cover crop, links, rating, review.
  - Home daily quote (16), library sort (17), "Cài đặt" page + `settings.json` (19), Kindle sub-chapters and bookmarks.
  - Truyện + phim (22–26): library filter + loan/ticket cards, status/dates/drop, phim page, add/edit page for both.
  - "Đang đọc" EPUB listening, Steps A–C (20, 21, 23, 27): shelf, reader, Azure voice player, locked screen, position on all devices.
  - EPUB files in Cloudflare R2 + "Dung lượng" panel (28).
  - **EPUB highlight → library (29), Step 1 DONE (30): truyện without a Kindle file.** Title/author typed on the add page (kept in `review.md`), library card "chưa có highlight", book page without the Annotation tab, yellow "Nghe lại trên kệ Đang đọc" when the same slug is on the shelf. Checked by machine (fixtures, fake GitHub, desktop + 375 px screenshots of library/book pages); the add page itself was not driven in a browser this time.

## User must do (Claude guides step by step, never keys in chat)
1. Azure Speech key (free F0) → Cloudflare secrets `AZURE_SPEECH_KEY` + `AZURE_SPEECH_REGION` (Production AND Preview).
2. KV link: Pages project → Settings → Bindings → KV namespace `VI_TRI` = `doc-gay-vi-tri` (Production AND Preview).
3. R2: add a card + enable R2, bucket `doc-gay-epub`, bind as `SACH_EPUB` (Production AND Preview). Until then "Tải EPUB" on the dev preview says "Chưa gắn kho R2".
4. Then a new dev deployment (push) and try on the dev preview.

## Next steps
1. **Next chat: DECISIONS 29 Step 2** (highlight + notes on the EPUB reader, saved in KV). Read DECISIONS 29 + mockup `docs/design-epub-highlight/1-trang-doc-highlight.html` first. Then Step 3 (Thêm vào thư viện / Cập nhật / Drop from the reader, delete-from-shelf confirms).
2. User tries on the dev preview: "+ Thêm" → Truyện without a Kindle file (type title + author, cover) → library card "chưa có highlight", book page; edit it; add a Phim; set a truyện to Drop and back; delete a test book.
3. Real phones (not testable by machine): listening with the screen locked on Android Chrome + iPhone Safari, lock-screen buttons, "Nghe tiếp" across devices. Known limits: iPhone usually no chapter buttons on the lock screen, may stop if Safari is closed; Android battery saver; seek bar is an estimate.
4. "Đang đọc" Step D: Google Cloud TTS backup, usage counting (stop at 90%), 1 USD budget alert, usage table on Cài đặt.
5. `/len-mang` when the user wants.

## Things to remember
- Website saves land on `main` directly: `git pull origin main` into `dev` at the start of a session.
- The dev preview is behind Cloudflare Access (email code) before the site's own login. Cloudflare loads changed variables only on a new deployment.
- User's wishes: look good on phones; clean, sensible code. Reviews do not matter for now.
- The project lives in Downloads (not `C:\Users\Admin\Projects`). `assets/thumbnail.png` = the user's original icon picture, kept uncommitted on purpose.
