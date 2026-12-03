# .github/workflows

GitHub Actions is the CI and deploy gatekeeper for the VPS (**Coolify**). Auto Deploy is **OFF** on every Coolify app; each app workflow runs only when its folder changes (`paths:`), checks the code, and then POSTs to that app's Coolify deploy webhook with `Authorization: Bearer $COOLIFY_TOKEN`.

| Workflow | Runs | Does | Secrets / Variables |
| --- | --- | --- | --- |
| `arena.yml` | push touching `apps/arena` (or `workflow_dispatch`) | `lint`, `typecheck`, `test`; on `main`: triggers Coolify deploy for **`dev.arena.psutacm.com`** | `COOLIFY_TOKEN`, `COOLIFY_ARENA_DEV_WEBHOOK` |
| `arena-prod.yml` | daily at `01:00 UTC` (`04:00 Amman`), or `workflow_dispatch` (`force`, `skip_dev_health`) | if `apps/arena/` changed since `arena-prod`: runs `lint`, `typecheck`, `test`, `build`, checks `dev.arena` `/api/health`, pushes `arena-prod` branch, and triggers Coolify deploy for **`arena.psutacm.com`** | `COOLIFY_TOKEN`, `COOLIFY_ARENA_PROD_WEBHOOK`, optional `ARENA_DEV_URL`; repo var `ARENA_PROD_PAUSED=true` freezes scheduled releases |
| `reviews.yml` | push touching `apps/reviews` (or `workflow_dispatch`) | `lint`, `typecheck`, `test`; on `main`: triggers Coolify deploy for **`reviews.psutacm.com`** | `COOLIFY_TOKEN`, `COOLIFY_REVIEWS_WEBHOOK` |
| `site.yml` | push touching `apps/site` (or `workflow_dispatch`) | `lint`, `typecheck`; on `main`: triggers Coolify deploy for **`psutacm.com`** | `COOLIFY_TOKEN`, `COOLIFY_SITE_WEBHOOK` |
| `ide.yml` | push touching `apps/ide` (or `workflow_dispatch`) | `lint`, `typecheck`, `test`; on `main`: triggers Coolify deploy for **`ide.psutacm.com`** | `COOLIFY_TOKEN`, `COOLIFY_IDE_WEBHOOK` |
| `arena-sync.yml` | every 3 hours (`06:11`–`21:11 UTC`), or `workflow_dispatch` | legacy fallback scheduler that pings `/api/cron/sync` (disable once Coolify's `*/30` scheduled task on `arena-prod` is active) | `ARENA_URL`, `CRON_SECRET` |
| `arena-backup.yml` | 1st of each month (`03:17 UTC`), or `workflow_dispatch` | `pg_dump` of the Arena database, uploaded as an artifact kept 90 days (only runs if `ARENA_DATABASE_URL` is reachable) | `ARENA_DATABASE_URL` |
| `reviews-backup.yml` | 1st of each month (`03:29 UTC`), or `workflow_dispatch` | same for Reviews (`03:29 UTC`) | `REVIEWS_DATABASE_URL` |
| `uptime.yml` | every 15 minutes (`*/15 * * * *`), or `workflow_dispatch` (`notify_ok`) | external `/api/health` check for all 5 PXL sites (with 10s retry); alerts Discord only if a site is down | `DISCORD_ALERTS_WEBHOOK` |

## Notes

- **Discord notifications (`.github/actions/discord-notify`):** All deploy, release, backup, sync, and uptime workflows post formatted embeds to Discord when configured. Set `DISCORD_ALERTS_WEBHOOK` (and optionally a separate `DISCORD_DEPLOYS_WEBHOOK` if you want rollout logs in a different channel — otherwise both use the same webhook). Missing webhooks skip cleanly, and Discord delivery errors never fail a deploy.
- **Database migrations do not run in GitHub Actions anymore:** Postgres (`pxl-postgres`) stays private on the VPS's internal Docker network. Both `apps/arena` and `apps/reviews` run `node scripts/migrate.mjs` (with a Postgres advisory lock) automatically on container startup before `node server.js` starts. If a migration fails, the container exits before `/api/health` passes and Traefik keeps serving the previous healthy container.
- **Missing secrets skip safely:** any deploy/sync/backup job whose secrets aren't configured prints a `::notice::` and exits cleanly instead of failing the run.
- **Emergency Arena prod deploy:** Actions → **arena prod release** → **Run workflow** (optionally tick `force` to redeploy without code changes, or `skip_dev_health` to bypass the `dev.arena` health check).
- See [`infra/DEPLOY.md`](../../infra/DEPLOY.md) for the full Coolify setup and scheduled tasks.
