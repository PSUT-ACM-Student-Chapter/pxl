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
| GitHub `PSUT-ACM-Student-Chapter` | The `pxl` monorepo, CI/CD (`arena.yml` → dev, `arena-prod.yml` → prod), secrets | Add the new admins as org owners; remove leavers |
| VPS & Coolify (project `pxl`) | `arena-prod`, `arena-dev`, `pxl-postgres` (PostgreSQL 16), `pxl-piston` (IDE runner), env vars, scheduled tasks, backups, logs | Give the new admins Coolify admin access and VPS SSH access |
| Google Cloud (OAuth client) | "Sign in with Google" (`GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`, redirect URIs for `arena` and `dev-arena`) | Add them as project owners |
| Discord developer portal | The PXL bot (`DISCORD_BOT_TOKEN`, plus separate PXL Dev bot for `arena-dev`) | Transfer the application to a team that includes them |
| Resend | Outbound notification emails (`RESEND_API_KEY`) | Transfer or add the new admins to the chapter account |
| Domain `psutacm.com` (Porkbun) | `arena.psutacm.com`, `dev-arena.psutacm.com`, and sister sites | Keep it on a chapter account with auto-renew on |

**Environment variables** (Coolify → project `pxl` → `arena-prod` / `arena-dev` → Environment Variables; see `infra/DEPLOY.md` and `README.md`): `DATABASE_URL`, `DATABASE_POOL_MAX`, `IDE_RUNNER_URL`, `APP_SECRET`, `PXL_SSO_SECRET`, `REVIEWS_POLICY_SYNC_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `ADMIN_EMAILS`, `CRON_SECRET`, `DISCORD_BOT_TOKEN`, `RESEND_API_KEY`, `EMAIL_FROM`, `GITHUB_ISSUES_TOKEN`, `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_REVIEWS_URL`.
- Update `ADMIN_EMAILS` to the new admins (anyone listed becomes admin when they sign in).
- **Don't** change `APP_SECRET` casually: it signs sessions and encrypts members' saved Codeforces API keys; changing it
  signs everyone out and makes those keys unreadable (members re-enter them).
- Keep **`PXL_SSO_SECRET`** identical across `arena-prod`, `reviews`, and `ide` (it signs Reviews/Judge SSO handoff tokens and cross-app policy snapshots). If rotating it, update all three apps together.
- If a leaver had a token's value, rotate it: `CRON_SECRET`, `COOLIFY_TOKEN`, `DISCORD_BOT_TOKEN`
  (Discord portal → Bot → Reset), `RESEND_API_KEY`, `GITHUB_ISSUES_TOKEN`, `PXL_SSO_SECRET`.

**Before anything risky:** take a Postgres backup in Coolify (`pxl-postgres` → Backups → **Backup Now**).

## For whoever changes the code next

- Read `README.md` (setup, architecture), [`infra/DEPLOY.md`](../../infra/DEPLOY.md) (VPS & Coolify), and the `README.md` in each folder (what every file does).
- Database changes go through `drizzle/` migrations: never edit one that's already on `main`; add columns with
  defaults; drop things in a later deploy than the one that stops using them (`drizzle/README.md`). Migrations run
  automatically on container startup (`scripts/migrate.mjs`) before traffic shifts.
- Every PR runs the tests, typecheck and lint. Merging to `main` deploys to **`dev-arena.psutacm.com`** immediately;
  `arena-prod.yml` promotes to **`arena.psutacm.com`** daily at 01:00 UTC (04:00 Amman) or on demand via `workflow_dispatch`.
