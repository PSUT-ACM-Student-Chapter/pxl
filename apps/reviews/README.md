# PXL Reviews — ACM PSUT Anonymous Lecture Reviews

Anonymous feedback for the **PSUT ACM Student Chapter** problem-solving trainings.
After each lecture the trainer shows a short code / QR; students rate the session in under a minute,
and the committee gets real per-trainer statistics. Everything can be downloaded as a spreadsheet (CSV).

The UI follows the chapter's Instagram look: ACM blue + navy, halftone sky backgrounds, notebook paper,
checkerboard strips, pixel fonts, and **PXL** — the beige retro computer with the green CRT face — drawn as
pixel art in [`src/components/Pxl.tsx`](src/components/Pxl.tsx).

## How it works

```
 Student ──(code / QR)──▶ /r/CODE ──▶ review saved in Postgres (anonymous)
                                            │
 Trainer ──▶ /trainer  (own lectures, stats, comments, ⇩ CSV)
                                            │
 Committee ──▶ /admin  (all trainers & lectures, moderation, ⇩ CSV)
```

**Rated per lecture (1–5):** clarity, pace, interactivity, overall. Students also give perceived
difficulty (too easy / just right / too hard) and two optional comments.

### Who can see what

| Role | Logs in at | Can |
| --- | --- | --- |
| **Student** | nothing (live code / QR) | Submit one anonymous review per lecture |
| **Trainer** | `/trainer/login` (email + password) | See **only their own** stats, lectures and comments; create lectures, show the live code, set attendance, close/reopen reviews. Can delete a lecture only if it has no reviews. |
| **Admin** (committee) | `/admin/login` (own email + password) | Everything: all trainers, any lecture, trainer and admin accounts, comment moderation, activity log, exports |

**Giving a trainer access:** Admin → trainer → *Access* panel → enter their email → **Create invite link**
→ send them the link (valid 7 days, works once). They choose a password and land in their portal.
The same button issues a new link if they forget their password. **Revoke access** (or unchecking
*Active trainer*) logs them out everywhere immediately.

**Admin accounts:** the very first time, `/admin/login` shows a one-time setup form: enter the shared
`ADMIN_PASSWORD` plus your own name, email and password. After that, the shared password stops working
and every committee member has their own login: *Admins* → **Create invite link** (also used for
password resets), and **Remove** logs them out everywhere.

**Activity log** (`/admin/log`, plus *Recent activity* on each trainer's page): every admin and trainer
action, such as logins, lectures created/closed/reopened/deleted, attendance changes, comment
moderation and reports, account changes, and CSV downloads, with who did it and when. It can be
filtered by person and type. Student reviews are never logged and no IP addresses are stored.

Passwords are hashed with scrypt; only an HMAC of invite tokens is stored. Every server action
re-checks that the caller is an admin or the trainer who owns the lecture.

### Offensive comments

| Layer | What happens |
| --- | --- |
| **Auto-filter** | Comments with offensive words (English, Arabic, Franco/Arabizi; handles `f.u.c.k`, `fuuuck`, diacritics, و/ال prefixes) are **held**: the trainer never sees them. The student isn't told and their ratings still count. Word lists live in `src/lib/moderation.ts`. |
| **Report button** | Trainers can ⚑ report any comment; it disappears from their view immediately. |
| **Admin inbox** | `/admin/moderation`, with a red badge and a dashboard alert when anything is waiting. **Approve** shows it to the trainer; **Keep hidden** hides it for good. |

### Keeping reviews honest

| Protection | How it works |
| --- | --- |
| **Live rotating code** | The projector (`/admin/lectures/<id>/present`) shows a code + QR that change every 30 s (the previous code is still accepted, so each lasts up to ~1 minute). Entering it gives that browser a 45-minute pass for the lecture. A forwarded link or an old code does nothing. |
| **Auto-close** | Reviews close automatically **30 minutes** after a lecture is created, so create it at the end of the session. Trainers and admins can close early, or reopen for another 30 minutes. |
| **Review cap = attendance** | The head count is **required** when creating a lecture, and the live code/QR doesn't appear (or work) without it. Once a lecture has as many reviews as students, further reviews are refused (checked atomically, so simultaneous submits can't overshoot). Attendance can't be set below the reviews already received. Every turned-away review is counted and shown to admins, so a count set too low (to block reviews) stands out. |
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

- Comments and CSV rows are shown in **random order** so position can't be matched to who left first.
- Duplicate protection is per browser: clearing cookies / another device allows a second review.
  The lecture code (only given out in the room) is what keeps outsiders out.

## Stack

- **Next.js 16** (App Router, Server Actions) + **Tailwind CSS 4**
- **PostgreSQL** via **Drizzle ORM** (`postgres.js` driver)
- CSV exports (Excel / Google Sheets compatible)
- Deploys to **Vercel**

### Which database?

Postgres. The data is small and relational (trainers → lectures → reviews) and stats are plain SQL
aggregates. Recommended free host: **[Neon](https://neon.tech)** (it's one click from the Vercel
Marketplace and auto-sets `DATABASE_URL`). **Supabase** works just as well.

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
| Hosting | **Vercel Hobby** | Non-commercial use (a student club fits) |
| Database | **Neon Free** (via Vercel Marketplace) | 0.5 GB storage, which is years of reviews |
| Code | GitHub | — |

1. Import this repo at vercel.com → *Add New → Project*.
2. In the project: *Storage → Create → Neon* (free plan). This sets `DATABASE_URL`.
3. *Settings → Environment Variables*: `APP_SECRET` (`openssl rand -base64 32`), `ADMIN_PASSWORD`,
   and `NEXT_PUBLIC_APP_URL`.
4. Create the tables once: `DATABASE_URL="<neon url>" npm run db:migrate`.
5. Redeploy. Your site is `https://<project>.vercel.app`; set `NEXT_PUBLIC_APP_URL` to it.

## Preview deployments and backups

- **Previews use their own database.** Every pushed branch gets a preview URL; those deployments
  connect to a separate free Neon database (`PREVIEW_DATABASE_URL`), never the live one. The code
  refuses to start a preview without it. To log in as admin on a preview, add `ADMIN_PASSWORD` to the
  Preview environment and do the one-time setup there.
- **Database changes:** before pushing a change that adds tables or columns, run the migration on both
  databases:
  `vercel env run -e production -- sh -c 'DATABASE_URL="$DATABASE_URL_UNPOOLED" npx drizzle-kit migrate'`
  and the same with `-e preview` and `$PREVIEW_DATABASE_URL_UNPOOLED`.
- **Monthly backups:** `.github/workflows/backup.yml` dumps the live database on the 1st of each month
  and keeps each dump for 90 days (GitHub → Actions → *Database backup* → a run → *Artifacts*). Use
  **Run workflow** for an on-demand backup. Restore with
  `pg_restore --clean --no-owner -d "<database url>" acm-reviews-YYYY-MM-DD.dump`.
  The dump contains trainer emails and hashed passwords, so only repo collaborators should have access.

## Exporting reviews

Every view has a **⇩ CSV** download (opens in Excel or Google Sheets):

| Where | What you get |
| --- | --- |
| Admin dashboard → *Download all reviews* | Every review from every trainer |
| Admin → a trainer → *Download CSV* | That trainer's reviews |
| Trainer portal → *Download CSV* | The trainer's own reviews only |
| Any lecture page → *CSV* | That lecture's reviews |

Rows contain only ratings, difficulty, comments and the lecture's details, shuffled within each lecture.
Comments that are held or hidden show as "(under committee review)" / "(hidden by admin)" in a trainer's export. Cells that start with
`=`, `+`, `-` or `@` are escaped so a comment can never run as a spreadsheet formula.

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
    export/                CSV download (same access rules as the pages)
  components/              Pxl mascot, Window, Meter
  db/                      Drizzle schema + client
  lib/                     auth, crypto, stats, export, csv, criteria
```
