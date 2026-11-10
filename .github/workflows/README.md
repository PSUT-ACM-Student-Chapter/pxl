# .github/workflows

One workflow per app, each running only when its folder changes (`paths:`), inside that folder.

| Workflow | Runs | Does | Secrets |
| --- | --- | --- | --- |
| `arena.yml` | push touching `apps/arena` | lint, typecheck, test; on `main`: migrate, deploy arena.psutacm.com | `VERCEL_TOKEN`, `ARENA_DATABASE_URL` |
| `reviews.yml` | push touching `apps/reviews` | same for reviews.psutacm.com | `VERCEL_TOKEN`, `REVIEWS_DATABASE_URL` |
| `site.yml` | push touching `apps/site` | lint, typecheck; on `main`: deploy psutacm.com | `VERCEL_TOKEN` |
| `ide.yml` | push touching `apps/ide` | lint, typecheck, test; on `main`: deploy ide.psutacm.com | `VERCEL_TOKEN` |
| `arena-sync.yml` | every ~30 min (:11, :41) | pings the Arena's light Codeforces sync | `ARENA_URL`, `CRON_SECRET` |
| `arena-backup.yml` | 1st of each month, or by hand | `pg_dump` of the Arena database, kept 90 days | `ARENA_DATABASE_URL` |
| `reviews-backup.yml` | 1st of each month, or by hand | same for Reviews | `REVIEWS_DATABASE_URL` |

`VERCEL_TOKEN` is one Vercel token for the PSUT ACM team (it expires yearly: see the Arena's HANDOVER.md). Any job
whose secrets are missing skips itself with a notice instead of failing. Each deploy runs `vercel deploy` from the
app's folder with that app's `VERCEL_PROJECT_ID`, so the Vercel projects need no "root directory" setting.
