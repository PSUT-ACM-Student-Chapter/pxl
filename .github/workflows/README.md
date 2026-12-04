# .github/workflows

GitHub Actions is the CI and deploy gatekeeper for the VPS (**Coolify**). Auto Deploy is **OFF** on every Coolify app; each app workflow runs only when its folder changes (`paths:`), checks the code, and then POSTs to that app's Coolify deploy webhook with `Authorization: Bearer $COOLIFY_TOKEN`.

| Workflow | Runs | Does | Secrets / Variables |
| --- | --- | --- | --- |
| `arena.yml` | PR or push to `main` touching `apps/arena` (or `workflow_dispatch`) | `lint`, `typecheck`, `test`; on `main`: triggers Coolify deploy for **`dev-arena.psutacm.com`** | `COOLIFY_TOKEN`, `COOLIFY_ARENA_DEV_WEBHOOK` |
| `arena-prod.yml` | 4x daily at `01:17, 07:17, 13:17, 19:17 UTC` (`04:17, 10:17, 16:17, 22:17 Amman`), or `workflow_dispatch` (`force`, `skip_dev_health`) | resolves the exact healthy commit live on `dev-arena` (`/api/health`), verifies it is on `main` and has `apps/arena/` changes since `arena-prod`, runs `lint`, `typecheck`, `test`, `build` in an isolated read-only job, then fast-forwards `arena-prod`, triggers Coolify deploy for **`arena.psutacm.com`**, and waits for rollout completion | `COOLIFY_TOKEN` (`deploy` + `read`), `COOLIFY_ARENA_PROD_WEBHOOK`, optional `ARENA_DEV_URL`; repo var `ARENA_PROD_PAUSED=true` freezes scheduled releases |
| `reviews.yml` | PR or push to `main` touching `apps/reviews` (or `workflow_dispatch`) | `lint`, `typecheck`, `test`; on `main`: triggers Coolify deploy for **`reviews.psutacm.com`** | `COOLIFY_TOKEN`, `COOLIFY_REVIEWS_WEBHOOK` |
| `site.yml` | PR or push to `main` touching `apps/site` (or `workflow_dispatch`) | `lint`, `typecheck`; on `main`: triggers Coolify deploy for **`psutacm.com`** | `COOLIFY_TOKEN`, `COOLIFY_SITE_WEBHOOK` |
| `ide.yml` | PR or push to `main` touching `apps/ide` (or `workflow_dispatch`) | `lint`, `typecheck`, `test`; on `main`: triggers Coolify deploy for **`ide.psutacm.com`** | `COOLIFY_TOKEN`, `COOLIFY_IDE_WEBHOOK` |
| `arena-sync.yml` | every 3 hours (`06:11`–`21:11 UTC`), or `workflow_dispatch` | legacy fallback scheduler that pings `/api/cron/sync` (disable once Coolify's `*/30` scheduled task on `arena-prod` is active) | `ARENA_URL`, `CRON_SECRET` |
| `uptime.yml` | every 15 minutes (`*/15 * * * *`), or `workflow_dispatch` (`notify_ok`) | external `/api/health` check for all 5 PXL sites (with 10s retry); alerts Discord only if a site is down | `DISCORD_ALERTS_WEBHOOK` |

## Notes

- **Discord notifications (`.github/actions/discord-notify`):** All deploy, release, sync, and uptime workflows post formatted embeds to Discord when configured. Set `DISCORD_ALERTS_WEBHOOK` (and optionally a separate `DISCORD_DEPLOYS_WEBHOOK` if you want rollout logs in a different channel — otherwise both use the same webhook). Missing webhooks skip cleanly, and Discord delivery errors never fail a deploy.
- **Database backups do not run in GitHub Actions:** On a public repo, workflow artifacts are publicly downloadable, and `pxl-postgres` stays private on the VPS's internal Docker network. Configure Coolify's built-in Scheduled Backups to a private S3/R2 bucket instead (see [`infra/DEPLOY.md`](../../infra/DEPLOY.md)).
- **Database migrations do not run in GitHub Actions anymore:** Postgres (`pxl-postgres`) stays private on the VPS's internal Docker network. Both `apps/arena` and `apps/reviews` run `node scripts/migrate.mjs` (with a Postgres advisory lock) automatically on container startup before `node server.js` starts. If a migration fails, the container exits before `/api/health` passes and Traefik keeps serving the previous healthy container.
- **Missing secrets skip safely:** any deploy/sync job whose secrets aren't configured prints a `::notice::` and exits cleanly instead of failing the run.
- **Emergency Arena prod deploy:** Actions → **arena prod release** → **Run workflow** (optionally tick `force` to redeploy without code changes, or `skip_dev_health` to bypass the `dev-arena` health check).
- See [`infra/DEPLOY.md`](../../infra/DEPLOY.md) for the full Coolify setup, backups, branch protection, and scheduled tasks.
