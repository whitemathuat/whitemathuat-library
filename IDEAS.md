# IDEAS

Parked ideas, found in the code as placeholders (not built yet).

- Sidebar pages: Đang đọc (reading now; now planned as the EPUB listening page, DECISIONS 20), Yêu thích (favourites), Annotation (all notes), Tất cả truyện (all stories), Giao diện (appearance), Cài đặt (settings).
- Later for phim (user parked/rejected for now, DECISIONS 22): quotes/moments by minute, where-to-watch links, "Hôm ấy" (with whom, memories) and "Gói gọn" (mood chips, rewatch?) cards, link a film to a book, a memory photo.
- Edit a book's review (text, rating, links) in a box on the website and save it (user asked 2026-11-25). Needs storage on Cloudflare (D1 database or KV) + a save function behind the login; pages would read the review from there instead of `review.md`. Big change: plan first.
- Free Vietnamese voice VieNeu-TTS (github.com/pnnbao97/VieNeu-TTS) instead of Azure, talked through 2026-12-05. Only worth it if listening goes over Azure's free tier (~0.5M chars/month) or for a custom/cloned voice. It cannot run on Cloudflare, and no free always-on GPU server exists, so the plan is pre-made MP3s:
  - Make them on Kaggle (free GPU ~30 h/week) with "Save & Run All", so the browser can be closed; max ~12 h per run. The user's part: open Kaggle, pick the book, run (~2 min).
  - One MP3 per chapter + a list of each paragraph's start second, so tapping a paragraph still plays from there (lock screen and saved position stay as now).
  - Kaggle uploads straight to Cloudflare R2 (10 GB free ≈ 30–50 books of ~200–300 MB; beyond that ~$0.015/GB/month and a card is needed).
  - "Xóa giọng đọc" button (delete the MP3s, keep the book), MP3s removed with the book, a small "x / 10 GB used" line.
  - Limits: mostly Vietnamese (v2 adds English, no Chinese, so keep Azure for zh). Big change: plan first.
