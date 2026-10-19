# GitHub Actions workflows

| File | Trigger | What it does | Secrets |
| --- | --- | --- | --- |
| `ci.yml` | every push; manual "Run workflow" | **check** job: `npm ci`, lint, typecheck, tests. On `main` only, then **deploy** job: `drizzle-kit migrate` against production, then `vercel deploy --prod` | `VERCEL_TOKEN`, `BACKUP_DATABASE_URL` |
| `sync.yml` | every 30 min (:11, :41); manual | Calls `GET $ARENA_URL/api/cron/sync` with the cron secret (Vercel's free cron only runs daily, so this is the frequent scheduler) | `ARENA_URL`, `CRON_SECRET` |
| `backup.yml` | 03:00 UTC on the 1st of each month; manual | `pg_dump` of production, kept 90 days as a downloadable artifact | `BACKUP_DATABASE_URL` |

Why deploys go through Actions: the repo is a private repo owned by the `PSUT-ACM-Student-Chapter` organization,
which Vercel's free plan won't auto-deploy. The CLI deploy uploads the checked-out code to the Vercel project
(`VERCEL_ORG_ID` / `VERCEL_PROJECT_ID` are in `ci.yml`; they're ids, not secrets) and Vercel builds it with the
env vars from its dashboard.

Maintenance:
- `VERCEL_TOKEN` expires (yearly). Create a new one in Vercel (Account Settings → Tokens, scoped to the team) and update
  the repo secret; until then deploys fail but the live site keeps running.
- Off-peak minutes (:11, :41) are deliberate: GitHub delays or skips scheduled runs at busy times like :00.
- Check runs under the repo's **Actions** tab; a red ✗ on a commit links to the log.
