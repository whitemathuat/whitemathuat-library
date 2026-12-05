# CLAUDE.md — white đọc gây (whitemathuat-library)

General rules (who the user is, Vietnamese replies, working rules, notes system, this PC's quirks, local dev server, /xong and /len-mang routines) are in the shared file `C:\Users\Admin\.claude\CLAUDE.md`, loaded in every project. This file holds only what is specific to this app.

## What this project is
A private personal reading library, "white đọc gây". Kindle notebook exports (highlights + notes per chapter) become a static website: home page, library page (book cards), and one page per book with an "Annotation" tab (notes by chapter) and an "Info" tab (reading links, rating, review from `review.md`).
Status and next steps: PROGRESS.md. Rules in force + decisions: DECISIONS.md. Ideas: IDEAS.md.
Taken over 2026-11-24 with `/du-an-cu` (notes only, no code changed).

## Older AI rule files (still in force)
`README_PROJECT.md` and `PROJECT_STRUCTURE.md` were written for an AI before this setup. Follow them (small focused changes, CSS first → template → generator script, list files to change and wait for OK on big changes); they agree with the shared rules.
Out of date in both files: the generator is now JavaScript, not Python (DECISIONS 4), so "Python" there means the `.js` scripts in `tools/`; `build_index.py` is `build_home.js` + `build_library.js`; `note.json` is really `novels/<book>/notes.json` (one per book).

## Tech stack (as found)
- Static site: plain HTML + CSS (`css/theme.css` shared look + one CSS per page), fonts stored in `fonts/` (`css/fonts.css`). No JavaScript framework, no npm libraries (`package.json` holds only scripts).
- Generator: Node.js scripts in `tools/` (plain JS, no libraries) fill the templates in `templates/` and write the pages:
  - `templates/home.html` → `index.html` (book count), `templates/library.html` → `books/index.html`, `templates/detail.html` → `novels/<book>/index.html`.
  - `tools/parse_notebook.js`: `novels/<book>/notebook.html` (Kindle export) → `notes.json`. The reader itself is `js/notebook.js`, shared with the browser.
  - `templates/add.html` → `books/add.html` ("Thêm sách" page, `tools/build_add.js`); its browser code is `js/add-book.js` + `js/cover-crop.js` (drag/zoom cover frame) + `js/add-book-helpers.js` (no-DOM maths and rules, tested by `tools/check_add.js`) (plain JS modules, only work online, not from file://). The same page edits a book: `books/add.html?sua=<slug>` (the "Sửa" button on each book page); `js/review.js` reads `review.md` for both the page and `tools/books.js`.
  - `templates/settings.html` → `settings/index.html` ("Cài đặt" page, gear in the top menu, `tools/build_settings.js`); browser code `js/settings.js` (reads `settings.json`, shared with book pages) + `js/settings-page.js`.
  - Shared helpers: `tools/utils.js` (files, escape, counts), `tools/layout.js` (top menu, footer, icons, rating), `tools/books.js` (book data, `review.md`).
- Generated pages ARE committed (Cloudflare serves the folder as is, no build step). Edit templates/CSS/`tools/`, then rebuild; never hand-edit generated `index.html` files.
- One book = one folder `novels/<slug>/`: `notebook.html`, `notes.json`, `cover.jpg`, `review.md` (header lines `link: URL | text`, `note_text:`, `rating:`, `added:` (date the book was added, kept on edit; library "Mới thêm" sort), then `---`, then the review text).
- "Đang đọc" (EPUB listening, DECISIONS 20, 21, 23, 27; Steps A–C built): `templates/dang-doc.html` → `dang-doc/index.html` (shelf + "Tải EPUB") and `templates/dang-doc-reader.html` → `dang-doc/doc.html?sach=<slug>` (chapter list + text), both by `tools/build_dang_doc.js`; CSS `css/dang-doc.css`. One book = `dang-doc/<slug>/`: `book.epub` (≤ 25 MB), `info.json` (title, author, lang vi/en/zh, added, cover), `cover.jpg` if any. Browser code: `js/dang-doc-upload.js`, `js/dang-doc-reader.js` (paragraphs = `<p class="para" data-i>` in `#chapter-text`), no-DOM helpers `js/dang-doc-helpers.js`, EPUB reader `js/epub-zip.js` + `js/epub-book.js` + `js/epub-text.js` (no library; Node-tested). Server: `functions/api/upload-epub.js` (streams the file to GitHub as a blob) then `functions/api/save-reading.js` (one commit; `{ slug, delete: true }` removes a book). Tests: `tools/check_dang_doc.js` (test EPUBs from `tools/make_test_epub.js`).
- Voice player on the reader page (Step B): `functions/api/voice.js` (POST `{ text, voice }` → MP3 from Azure Speech; Cloudflare secrets `AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION`), no-DOM `js/voice-helpers.js` (voices, SSML, paragraph chunks; shared with the Function), engine `js/voice-player.js` (one `<audio id="pl-audio">`, chunk queue, prefetch), buttons `js/voice-ui.js` (`#player` in `templates/dang-doc-reader.html`). Tests `tools/check_voice.js` (also the engine with a fake `<audio>`); `npm run try-voice` = real Azure call with the key in git-ignored `.dev.vars` (not part of `npm run check`).
- Locked screen + position (Step C, DECISIONS 27): lock-screen controls `js/voice-media.js` (Media Session); position per book `js/listen-position.js` (localStorage `dang-doc:pos:<slug>` + server), no-DOM `js/position-helpers.js` (shared with the Function), server `functions/api/position.js` (GET `?sach=` / POST; Cloudflare KV binding `VI_TRI` = namespace `doc-gay-vi-tri`, id `06f9808fcd9647618841cebd3cda1927`, bound in the Pages dashboard, NOT via a `wrangler.toml`). "Nghe tiếp" pill `#resume` on the reader page. Tests `tools/check_position.js`.
- `settings.json` (site root): settings shared by all devices (now `show_location`). Saved from the Cài đặt page by `functions/api/save-settings.js` (same token and rules as save-book); pages read it in the browser, no rebuild needed.
- Password gate online: `functions/_middleware.js` (browser login box, Cloudflare variables `USERNAME` and `PASSWORD`; no secret in code).
- Save books from the website: `functions/api/save-book.js` (GET = test the token, POST = commit book files to GitHub, or `{ slug, delete: true }` = remove the whole book folder in one commit; Cloudflare secret `GITHUB_TOKEN`, a fine-grained token for this repo only, Contents read/write). `.github/workflows/build-books.yml` (GitHub Action) then runs parse + check and commits the built pages (DECISIONS 11). Website saves land on `main` directly, so run `git pull origin main` into `dev` at the start of a session.

## Commands
- View locally: double-click `index.html` (opens in the browser, no server needed; no password locally). No dev server, no port.
- Rebuild pages: `npm run build` (`tools/build_all.js`).
- Add a book: put `notebook.html` + `cover.jpg` (+ `review.md`) in `novels/<slug>/`, run `npm run parse` (makes `notes.json`), `npm run covers` (shrinks `cover.jpg` to 600 px wide), then `npm run build`.
- Checks: `npm run check` (`tools/check.js`) rebuilds all pages, then checks that each book has its files, that `notes.json` matches `notebook.html`, that no cover is over 300 KB, and that no link (HTML href/src, CSS url) is broken. Rebuilding must leave the committed pages unchanged unless a template/CSS/generator change was intended.
- `review.md` may hold `date: dd/mm/yyyy` (the "Cập nhật" date); without it the file's modified time is used, which changes when files move to another PC.
- GitHub: https://github.com/whitemathuat/whitemathuat-library. Work on branch `dev` (commit + push there after each task); `main` = what is live.
- Online: https://whitemathuat-library.pages.dev (Cloudflare Pages project `whitemathuat-library`, password-protected).
- Deploy: Cloudflare is connected to GitHub, so **every push to `main` goes live automatically**; pushes to `dev` only make a Cloudflare preview (DECISIONS 2, 3). Deploy (`/len-mang`, only when asked) = run checks, merge `dev` into `main` (fast-forward), push `main`, move tag `online` to it and push the tag, switch back to `dev`.
- Wrangler is not installed here; for read-only Cloudflare checks use the copy in `C:\Users\Admin\Downloads\white_translator\node_modules\.bin\wrangler`.
