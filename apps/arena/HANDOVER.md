# Handing PXL Arena over

The Arena is built to outlive any one committee. Members, solves, ratings, badges, duels, Daily Guds and every
semester's training stay in the database; nothing resets when people change. This page is the checklist for the two
moments that do change things: **a new semester** and **a new committee**.

## Every semester (head of training or an admin, ~5 minutes)

1. **/admin → TRAINING → START THE NEXT SEMESTER.** Name it (the form suggests the next one: Fall → Spring → Summer →
   Fall), pick its first day, choose whether the trainers and the head of training carry over, and type the name to
   confirm.
   - The old semester goes to the **archive**: its lectures, resources, announcements, trainers and students stay on
     `/training?semester=<name>`, read-only, forever. Nothing is deleted.
   - Students never carry over: trainers add the new semester's students from their panel.
   - The scoreboards' **season** (the "most improved" board) restarts from the new semester's first day. Every
     semester's GIT GUD points and rating gains stay on /leaderboard under **BY SEMESTER**.
2. **Trainers and head of training:** add or remove them under /admin → TRAINING (they're per semester).
3. **Discord channels:** check each track still posts to the right channel (same section).
4. **Announcement:** post the new semester's first announcement (/admin → ANNOUNCEMENT, or the head of training's
   📣 SITE ANNOUNCEMENT button on /training).
5. **Reviews site (reviews.psutacm.com):** /admin → *Semesters archive* → **▶ Start the next semester**, same name as
   here. Untick the trainers who aren't continuing (their history stays), then add the new ones. The old semester's
   stats, attendance plot and CSV stay under its SEMESTER tab.

## A new committee (outgoing and incoming admins together)

**Inside the Arena** (no code or accounts needed):
- New admins sign in once with their PSUT Google account, then an outgoing admin presses **+ADMIN** on them under
  /admin → MEMBERS. Remove admins who are leaving the same way. Non-PSUT emails need an /admin → ALLOWLIST entry first.
- Everything admins do is in /admin → ACTIVITY LOG, so the new committee can see what was changed and why.

**Accounts the Arena runs on** (each must be transferred by its current owner, ideally to a chapter-owned account or
organization so the next handover is just adding people):

| Service | What it holds | Transfer |
| --- | --- | --- |
| GitHub `PSUT-ACM-Student-Chapter` | The code, CI, the scheduled sync and the monthly database backups (Actions) | Add the new admins as org owners; remove leavers |
| Vercel project | The website, its environment variables, the daily cron | Add the new admins to the Vercel team (or transfer the project) |
| Neon | The production database | Add them to the Neon project / organization |
| Google Cloud (OAuth client) | "Sign in with Google" (`GOOGLE_CLIENT_ID`) | Add them as project owners |
| Discord developer portal | The PXL bot (`DISCORD_BOT_TOKEN`) | Transfer the application to a team that includes them |
| Domain `psutacm.com` | `arena.psutacm.com` | Whoever registered it: keep it on a chapter account |

**Environment variables** (Vercel → Settings → Environment Variables; see README → Environment variables): `DATABASE_URL`,
`PREVIEW_DATABASE_URL`, `APP_SECRET`, `GOOGLE_CLIENT_ID`, `ADMIN_EMAILS`, `CRON_SECRET`, `DISCORD_BOT_TOKEN`,
`GOOGLE_GENERATIVE_AI_API_KEY`, `GROQ_API_KEY`, `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_REVIEWS_URL`.
- Update `ADMIN_EMAILS` to the new admins (anyone listed becomes admin when they sign in).
- **Don't** change `APP_SECRET` casually: it signs sessions and encrypts members' saved Codeforces API keys; changing it
  signs everyone out and makes those keys unreadable (members re-enter them).
- If a leaver had a token's value, rotate it: `CRON_SECRET` (also update the GitHub Actions secret), `DISCORD_BOT_TOKEN`
  (Discord portal → Bot → Reset), the AI keys.

**Before anything risky:** run GitHub → Actions → **Database backup** → Run workflow. Backups are kept 90 days; the
README explains restoring one.

## For whoever changes the code next

- Read `README.md` (setup, architecture) and the `README.md` in each folder (what every file does).
- Database changes go through `drizzle/` migrations: never edit one that's already on `main`; add columns with
  defaults; drop things in a later deploy than the one that stops using them (`drizzle/README.md`).
- Every PR runs the tests, typecheck and lint; merging to `main` migrates the database and deploys.
