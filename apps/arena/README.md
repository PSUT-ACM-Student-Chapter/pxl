# PXL Arena — PSUT ACM Codeforces Leaderboard & Duels

> Part of the PSUT ACM apps, next to [PXL Reviews](https://acm-anonymous-reviews.vercel.app/) (linked from the nav
> and footer with `rel="noreferrer"`, so Reviews never learns which Arena page someone came from).

Leaderboards and 1v1 duels for **PSUT** students, built on the public Codeforces API, by the
**PSUT ACM Student Chapter**. Sister app of [PXL Reviews](https://acm-anonymous-reviews.vercel.app/) — same
retro look and PXL mascot, **completely separate** code, database and login (see *Privacy rules*).

## What's in it

| Page | What it does |
| --- | --- |
| `/` | GIT GUD teaser, weekly gitgudders, live CRT feed of solves, top duelists |
| `/leaderboard` | Boards: **this week**, **this month**, **streaks**, **most improved** (season), **duels**, **CF rating** — filterable by **batch** |
| `/u/<handle>` | Profile: stats, 26-week heatmap, rating graph, top tags, recent solves, your head-to-head record |
| `/duels` | Challenge someone, incoming/outgoing challenges, your history, Arena feed |
| `/duels/<id>` | Live duel: countdown, problem link, both scoreboards, judge feed, resign, rematch |
| `/me` | Link and verify your Codeforces handle, batch year, hide yourself, log out |
| `/admin` | Sync now, season start, allowlist (alumni/trainers), members (ban/hide/admin/unlink) |

### Points
A problem at **your own rating is worth 10**; every 300 above it doubles, every 300 below halves (1–40).
Unrated members count as 800. Brand-new problems (not rated yet) score 5 until Codeforces rates them, then
the daily sync re-scores them. Only your **first** accepted submission per problem counts.

### Duels (CPC rules)
1. Challenger picks opponent, problem rating (800–3500) and time (30/45/60/90 min). Challenges expire in 15 min.
2. On accept, the site picks a random problem at that rating that **neither player has ever submitted to**
   (no interactive problems), after checking **no official Codeforces round is running** (slow judge queue).
3. 20-second countdown, then the problem appears. Submissions count only between start and end.
4. Score = time to accepted + **20 min per rejected attempt** before it. Compile errors are free. Lowest wins;
   ties → draw; nobody solves → draw. Decided early once the other player can't catch up.
5. Submissions still being judged when time ends are waited for (up to 10 min).
6. Duel rating: Elo (K=32), starts at 1200. At most **3 rated duels per pair per week** (anti-farming).

All timing comes from **Codeforces' submission timestamps**, never the browser.

### GIT GUD quests
Home page → pick a rating (and optionally a topic) → **GIT GUD** rolls a random problem you've never solved and
makes it your active quest (one at a time, expires after 7 days). Solve it on Codeforces, then press **✔ I SOLVED IT**
(or wait for the sync). Gud Points: solve points × 1.5, × 1.5 if accepted within an hour of rolling (× 1.25 within a
day), × 1.25 if never rerolled, × (1 − 0.1 per reroll after the first free one), × combo (×1 → 1.2 → 1.5 → 2 for
quests finished in a row; abandoning or expiring resets it). An accepted submission from *before* the roll voids the
quest (no GP, combo kept). Quest problems can be turned into an unrated duel. Weekly GP has its own board.

### From the PSUT TLE bot
| Page | TLE command | What it does here |
| --- | --- | --- |
| `/leaderboard` (Weekly / Monthly / All-time GG) | `;gitgudders`, `;mgg`, `;wgg` | GIT GUD points boards; top 3 of each finished week and month are saved (`weekly_results`, scopes `gg-week` / `gg-month`) for crown badges. Points are doubled in the month's last 7 days, and a quest can only be abandoned 2 h after rolling (`;nogud`). |
| `/gitgud` (tabs) | `;gitgud`, `;gimme`, `;upsolve`, `;retry`, `;training` | One page for everything practice: **Quest**, **Daily Gud**, **Training** (adaptive ladder: +100 on solve, −100 on skip; infinite / survival with 3 lives / time trials of 15, 30, 60 min with banked time; highscores per mode), and the practice tools — recommendation with rating range, ± tags and division (biased towards newer problems); unsolved problems from your rated contests; attempted-never-accepted problems. Any of them can become your quest. |
| `/minidiv` | `;mashup` | A real timed mini round: host schedules it, up to 12 members join, problems (±300 of average rating + offset, unsolved by all players) are revealed at the start, live ICPC standings. |
| `/contests` + `/api/contests.ics` | `;remind` | Upcoming Codeforces rounds, **AtCoder** contests and Mini Divs, plus a subscribable calendar with alarms 1 h and 10 min before each (`?only=codeforces` / `?only=atcoder` for one site). AtCoder has no contest API, so its upcoming table on atcoder.jp is read at most every 3 h and cached (`src/lib/atcoder.ts`, parser tested against a saved copy). |
| `/leaderboard?board=pace` | `;slackers` | **Below pace**: this week's solves vs the member's own last 10 weeks (z ≤ −0.5 and fewer than 2 solves). |
| `/wrapup` | `;wrapup` | Weekly wrap-up: top gitgudders, most solves, biggest rating gains, hardest solve, Daily Gud first bloods, duels and Mini Divs, with the last 8 weeks. |
| `/stalk` | `;stalk` | Filterable solved list for members (database) or any Codeforces handle (live). |
| Profile → GIT_GUD.STATS | `;gitgudplot` | GP per week, quests by rating, time to solve per rating. |

### Daily Gud
Every day at **08:00 Amman** (not midnight, so nobody races at 3 AM) four problems drop — 800, 1200, 1600, 2000 —
the same for all of PSUT and picked from problems no member has solved. Solves within the next 24 hours rank by time
after the drop; the first PSUT solver per tier takes FIRST BLOOD. `/daily` has full results and the last 7 rounds.

### Badges
45 badge families in `src/lib/badge-catalog.ts` (growth, habits, topic mastery, contests, duels, club, secret).
Each family is measured by one number with tier targets (e.g. UPSOLVER 1/10/50); `src/lib/badges.ts` measures
members after every sync (everyone on the daily run), after duels and imports, and when a profile is opened, and
stores each tier reached in `user_badges`. A member's first evaluation is stored quietly; later unlocks are
announced in the home feed. Profiles show progress bars, rarity ("12% of PSUT") and up to 3 pinned badges.
Weekly top 3 are saved at the Sunday reset in `weekly_results` for the crown badges.
Club badges (Marathon finalist, PCPC team…) are created and awarded by admins in `/admin`.

### Joining
- **Sign in with Google**, restricted to `@std.psut.edu.jo`. Graduates/trainers: an admin adds their email to the allowlist.
- **Handle verification:** submit a compile error to a problem we pick within 10 minutes. One handle per account.
- Admins: emails in `ADMIN_EMAILS` become admins on sign-in; admins can promote others in `/admin`.

## Privacy rules (do not break these)

- **The Arena never connects to the PXL Reviews database, and Reviews never uses Arena logins.** Separate repos,
  Vercel projects, Neon projects, domains.
- The session cookie is **host-only** (no `Domain`), so it is never sent to another subdomain.
- The Arena does **not** track attendance or anything tied to the lecture code.
- No IP addresses are stored.

## Syncing with Codeforces (free-tier friendly)

| Trigger | What runs |
| --- | --- |
| Page view, data older than 15 min | Background light sync (after the response) |
| GitHub Actions, every 30 min (`.github/workflows/sync.yml`) | `GET /api/cron/sync` (light) |
| Vercel Cron, daily 01:00 UTC (`vercel.json`) | `GET /api/cron/sync?daily=1` (+ problemset refresh) |
| Viewing a duel | Polls both players' latest submissions, at most every 6 s per duel |

A light sync makes **one** `user.info` call for everyone, then fetches new submissions only for members who were
online on Codeforces since the last sync, within a 40 s budget. Calls are spaced 2.1 s apart (Codeforces' limit).

## Local development

```bash
npm install
cp .env.example .env.local        # set APP_SECRET (openssl rand -base64 32); DEV_LOGIN=1 enables a fake login
npm run db:local                  # local Postgres (PGlite) on :5434, in another terminal
npx drizzle-kit migrate
npm run dev
npm test                          # scoring rules
```

## Deploying (Vercel Hobby + Neon free)

1. **Vercel:** import this repo as a **new** project (not the Reviews project). Region `fra1` is set in `vercel.json`.
2. **Neon:** add a **new** Neon database from the Vercel Marketplace (Storage → Neon) — not the Reviews one. It sets
   `DATABASE_URL`. Run migrations once: `DATABASE_URL=... npx drizzle-kit migrate`.
   Optional: a second Neon branch for previews → `PREVIEW_DATABASE_URL`.
3. **Google OAuth:** Google Cloud Console → APIs & Services → Credentials → *OAuth client ID* (Web). Authorized
   redirect URI: `https://<your-domain>/auth/google/callback`. OAuth consent screen: *External*, app name
   "PXL Arena", scopes `openid email profile`.
4. **Environment variables (Production):** `APP_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`,
   `ADMIN_EMAILS`, `CRON_SECRET`, `NEXT_PUBLIC_APP_URL`. Never set `DEV_LOGIN` in production (it's ignored anyway).
5. **GitHub secrets** for the scheduler: `ARENA_URL`, `CRON_SECRET`; for monthly backups: `BACKUP_DATABASE_URL`.
6. Sign in with an `ADMIN_EMAILS` account → `/admin` → **Sync now** (loads the problemset).

Neon free tier note: keep the compute at the minimum size (0.25 CU) so the 100 CU-hours/month last.
