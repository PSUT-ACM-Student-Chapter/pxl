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

**Rated per lecture (1–5):** clarity, pace, interactivity, overall. Students also give perceived
difficulty (too easy / just right / too hard) and two optional comments.

### Who can see what

| Role | Logs in at | Can |
| --- | --- | --- |
| **Student** | nothing (live code / QR) | Submit one anonymous review per lecture |
| **Trainer** | `/trainer/login` (email + password) | See **only their own** stats, lectures and comments; create lectures, show the live code, set attendance, close/extend reviews. Can delete a lecture only if it has no reviews. |
| **Admin** (committee) | `/admin/login` (shared `ADMIN_PASSWORD`) | Everything: all trainers, any lecture, trainer accounts, Drive sync |

**Giving a trainer access:** Admin → trainer → *Access* panel → enter their email → **Create invite link**
→ send them the link (valid 7 days, works once). They choose a password and land in their portal.
The same button issues a new link if they forget their password. **Revoke access** (or unchecking
*Active trainer*) logs them out everywhere immediately.

Passwords are hashed with scrypt; only an HMAC of invite tokens is stored. Every server action
re-checks that the caller is the admin or the trainer who owns the lecture.

### Keeping reviews honest

| Protection | How it works |
| --- | --- |
| **Live rotating code** | The projector (`/admin/lectures/<id>/present`) shows a code + QR that change every 60 s. Entering it gives that browser a 45-minute pass for the lecture. A forwarded link or an old code does nothing. |
| **Auto-close** | Each lecture accepts reviews for a chosen window (1–24 h, default 3 h). Admins can close early, extend, or reopen. |
| **Attendance check** | Admins enter the head count. The response rate is shown, and lectures with more reviews than attendees are flagged in red. |
| **Rate limiting** | Caps per network on reviews, wrong codes and failed admin logins. The key is `HMAC(secret, network + time window)`: no IP is stored, and rows expire with the window. |
| **One review per browser** | A signed anonymous cookie blocks repeat reviews; the page and a pop-up tell the student. |

> Campus Wi-Fi usually puts a whole room behind one public IP, so the per-network review limit is
> deliberately generous (120 / 10 min). Tune it with `RATE_LIMIT_REVIEWS`.

### Anonymity — what is and isn't stored

| Stored | Not stored |
| --- | --- |
| Ratings, difficulty, optional comments | Names, emails, student IDs, logins |
| The day the review was submitted (no time) | IP addresses, user agents, exact timestamps |
| Short-lived hashed rate-limit counters (deleted after 10–15 min) | Which network a review came from |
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

Admin panel: `/admin` (password = `ADMIN_PASSWORD`). Create a trainer → create a lecture → **▶ PRESENT**
shows the live code and QR. To test from a phone on the same Wi-Fi, add your LAN IP to `allowedDevOrigins` in
`next.config.ts` and open the admin page via that IP, so the QR points at your machine.

Schema changes: edit `src/db/schema.ts`, then `npm run db:generate && npm run db:migrate`.

## Deploying for free

| Piece | Free service | Limits that matter here |
| --- | --- | --- |
| Hosting + cron | **Vercel Hobby** | Cron runs once a day (enough for Drive sync) |
| Database | **Neon Free** (via Vercel Marketplace) | 0.5 GB storage, which is years of reviews |
| Reports | **Google Drive API** | Free; no billing account needed |
| Code | GitHub | — |

1. Import this repo at vercel.com → *Add New → Project*.
2. In the project: *Storage → Create → Neon* (free plan). This sets `DATABASE_URL`.
3. *Settings → Environment Variables*: `APP_SECRET` (`openssl rand -base64 32`), `ADMIN_PASSWORD`,
   `CRON_SECRET` (`openssl rand -hex 32`), and the four `GOOGLE_*` values from `.env.local` (see below).
4. Create the tables once: `DATABASE_URL="<neon url>" npm run db:migrate`.
5. Redeploy. Your site is `https://<project>.vercel.app`; set `NEXT_PUBLIC_APP_URL` to it.

## Google Drive setup (one time, ~5 minutes)

Each trainer gets a folder inside **ACM Trainer Reviews** on the chapter's Drive, containing one Google
Sheet per lecture plus a summary sheet. The folder is **shared automatically with the trainer's portal
email**. Sheets refresh daily (Vercel Cron) or when an admin clicks **Sync to Drive**.

1. Go to [console.cloud.google.com](https://console.cloud.google.com/), signed in as the **chapter** Google
   account, and create a project (free, no billing).
2. *APIs & Services → Library* → enable **Google Drive API**.
3. *APIs & Services → OAuth consent screen* (Google Auth Platform): app name "PSUT ACM Reviews",
   audience **External**, then **Publish app** (needed so the connection doesn't expire after 7 days; no
   review is needed for the `drive.file` scope this app uses).
4. *Credentials → Create credentials → OAuth client ID* → type **Desktop app** → copy the client ID and secret.
5. In this folder, in your own terminal: `npm run drive:connect`, then paste the ID and secret when asked,
   and approve in the browser **with the chapter account**.
   The script creates the **ACM Trainer Reviews** folder and saves the `GOOGLE_*` settings to `.env.local`.
6. Restart `npm run dev`, then click **Sync to Drive** in the admin dashboard.

The app only has the `drive.file` permission: it can see the files it created and nothing else in that Drive.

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
