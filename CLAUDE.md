# CLAUDE.md — white đọc gây (whitemathuat-library)

General rules (who the user is, Vietnamese replies, working rules, notes system, this PC's quirks, local dev server, /xong and /len-mang routines) are in the shared file `C:\Users\Admin\.claude\CLAUDE.md`, loaded in every project. This file holds only what is specific to this app.

## What this project is
A private personal reading library, "white đọc gây": book and film pages built as a static website from Kindle exports, `review.md` files and EPUB highlights, plus a "Đang đọc" EPUB listening page (Azure/Google voices).
Status and next steps: PROGRESS.md. Rules in force + decisions: DECISIONS.md. Ideas: IDEAS.md.
**Which file does what: `docs/CODE-MAP.md`** (open only the part needed for the task; update it when files are added or moved).

## Working rules for this app
- UI changes: CSS first, then template (`templates/`), then generator script (`tools/`). Reuse existing CSS classes; keep the current layout unless asked to redesign.
- A screenshot from the user = the design reference: match spacing, colours, fonts and layout closely; if something is impossible, say why.
- Small focused changes; do not touch unrelated files. Before a change to several files: say which files, why, and what else it may affect.
- Generated pages ARE committed (Cloudflare serves the folder as is, no build step). Edit templates/CSS/`tools/`, then rebuild; never hand-edit generated `index.html` files.
- Plain HTML/CSS/JS, Node scripts without npm libraries (`package.json` holds only scripts). Keys only as Cloudflare secrets / git-ignored `.dev.vars`.
- Website saves land on `main` directly, so run `git pull origin main` into `dev` at the start of a session.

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
