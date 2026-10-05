# PXL Reviews — ACM PSUT Anonymous Lecture Reviews

Anonymous feedback for the **PSUT ACM Student Chapter** problem-solving trainings.
After each lecture the trainer shows a short code / QR; students rate the session in under a minute,
and the committee gets real per-trainer statistics. Reports are exported to a **Google Drive folder per trainer**.

The UI follows the chapter's Instagram look: ACM blue + navy, halftone sky backgrounds, notebook paper,
checkerboard strips, pixel fonts, and **PXL** — the beige retro computer with the green CRT face — drawn as
pixel art in [`src/components/Pxl.tsx`](src/components/Pxl.tsx).

## How it works

```
 Student ──(code / QR)──▶ /r/CODE ──▶ review saved in Postgres (anonymous)
                                            │
 Committee ──▶ /admin  (trainers, lectures, │ stats, comments, QR codes)
                                            │
 Vercel Cron (daily) / "Sync" button ───────┴──▶ Google Drive
                                                  └─ <Trainer> — ACM Reviews/
                                                       ├─ 00 — <Trainer> — Summary   (Google Sheet)
                                                       └─ 2026-10-05 — <Lecture>     (Google Sheet)
```

**Rated per lecture (1–5):** clarity, pace, problem set, engagement, preparation, overall — plus perceived
difficulty (too easy / just right / too hard) and two optional comments.

### Anonymity — what is and isn't stored

| Stored | Not stored |
| --- | --- |
| Ratings, difficulty, optional comments | Names, emails, student IDs, logins |
| The day the review was submitted (no time) | IP addresses, user agents, exact timestamps |
| `HMAC(secret, random-browser-id + lecture)` — only to block double-submits | Anything linking two reviews by the same student |

- Comments and Drive rows are shown in **random order** so position can't be matched to who left first.
- Lectures with fewer than `MIN_REVIEWS_FOR_EXPORT` (default 3) reviews are **not exported** to Drive.
- Duplicate protection is per browser: clearing cookies / another device allows a second review.
  The lecture code (only given out in the room) is what keeps outsiders out.

## Stack

- **Next.js 16** (App Router, Server Actions) + **Tailwind CSS 4**
- **PostgreSQL** via **Drizzle ORM** (`postgres.js` driver)
- **Google Drive API** (`googleapis`) for exports
- Deploys to **Vercel** (cron in `vercel.json`)

### Which database?

Postgres. The data is small and relational (trainers → lectures → reviews) and stats are plain SQL
aggregates. Recommended free host: **[Neon](https://neon.tech)** (it's one click from the Vercel
Marketplace and auto-sets `DATABASE_URL`). **Supabase** works just as well. Google Drive is the *report
destination*, not the database — Sheets make poor databases (no constraints, rate limits, no concurrent writes).

## Local development

```bash
npm install
cp .env.example .env.local      # then fill APP_SECRET and ADMIN_PASSWORD
npm run db:local                # terminal 1: local Postgres (PGlite) on :5433, no Docker needed
npm run db:migrate              # create tables
npm run dev                     # terminal 2: http://localhost:3000
```

Admin panel: `/admin` (password = `ADMIN_PASSWORD`). Create a trainer → create a lecture → show the QR.

Schema changes: edit `src/db/schema.ts`, then `npm run db:generate && npm run db:migrate`.

## Deploying to Vercel

1. Import this repo in Vercel.
2. Add a Neon database from the Marketplace (sets `DATABASE_URL`).
3. Set `APP_SECRET` (`openssl rand -base64 32`), `ADMIN_PASSWORD`, `CRON_SECRET`, `NEXT_PUBLIC_APP_URL`.
4. Run migrations once against production: `DATABASE_URL=... npm run db:migrate`.
5. (Optional) add the Google Drive variables below.

## Google Drive setup

The app writes to Drive **as the chapter's Google account** using an OAuth refresh token.
(A service account won't work with a regular "My Drive" folder — service accounts have no storage quota.)

1. In [Google Cloud Console](https://console.cloud.google.com/) create a project and **enable the Google Drive API**.
2. *OAuth consent screen* → External → add the chapter account as a test user (or publish the app).
3. *Credentials* → **Create OAuth client ID** → *Web application* → authorised redirect URI:
   `https://developers.google.com/oauthplayground`. Copy the client ID/secret.
4. Open the [OAuth Playground](https://developers.google.com/oauthplayground), click ⚙️ →
   *Use your own OAuth credentials* → paste them. Authorise scope `https://www.googleapis.com/auth/drive`,
   signed in as the chapter account, then *Exchange authorization code for tokens* → copy the **refresh token**.
5. In Drive, create a folder like `ACM Trainer Reviews`; copy its ID from the URL
   (`drive.google.com/drive/folders/<THIS_PART>`).
6. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`, `GOOGLE_DRIVE_ROOT_FOLDER_ID`.

Each trainer gets a sub-folder automatically on the first sync (or paste an existing folder ID on the
trainer's settings page). Share each trainer's folder with that trainer so they can see their own reports.
Sync runs daily via Vercel Cron (`/api/cron/drive-sync`) or on demand from the admin dashboard.

> If the OAuth app stays in "Testing" mode, Google expires refresh tokens after 7 days — publish the
> consent screen (no verification needed for a single internal account) to keep it working.

## Project layout

```
src/
  app/
    page.tsx               landing + code entry
    r/[code]/              review form
    thanks/
    admin/login/
    admin/(panel)/         dashboard, trainers/[id], lectures/[id] (QR + comments)
    admin/actions.ts       admin server actions (every one calls requireAdmin)
    actions.ts             public submit action
    api/cron/drive-sync/   cron endpoint (Bearer CRON_SECRET)
  components/              Pxl mascot, Window, Meter
  db/                      Drizzle schema + client
  lib/                     auth, crypto, stats, drive, criteria
```
