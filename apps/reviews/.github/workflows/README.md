# `.github/workflows/` — GitHub Actions

| File | Runs | What it does |
| --- | --- | --- |
| `ci.yml` | Every push, any branch; "Run workflow" button | **check**: `npm ci`, lint, typecheck, tests. On `main` only, after check passes, **deploy**: apply database migrations to production, then deploy to Vercel production with the Vercel CLI. |
| `backup.yml` | 03:00 UTC on the 1st of every month; "Run workflow" button | `pg_dump` of the production database, kept as a downloadable artifact for 90 days |

## Secrets they need (repo → Settings → Secrets and variables → Actions)

| Secret | Used by | Notes |
| --- | --- | --- |
| `VERCEL_TOKEN` | `ci.yml` | Vercel token for the team that owns the project. **Expires yearly** — when deploys fail with "missing token value", create a new one in Vercel (Account → Tokens) and update it here. |
| `BACKUP_DATABASE_URL` | `ci.yml`, `backup.yml` | Production Postgres URL (from Neon / Vercel env). Used for migrations and backups. |

The Vercel team and project ids are not secret and are written directly in `ci.yml`.

## Why not Vercel's automatic Git deploys?

This is a private repository owned by the `PSUT-ACM-Student-Chapter` organization. Vercel's free Hobby
plan can't auto-deploy those, so the workflow uploads the code itself. Side effects: no automatic preview
URL per branch (use `vercel deploy` by hand if needed), and deploys show up under the Actions tab.

## Reading a failed run

Actions tab → the red run → the red step. `check` failures are code problems (reproduce with
`npm run lint`, `npm run typecheck`, `npm test`). Deploy failures are usually an expired token, a failed
migration, or a build error (the Vercel dashboard shows the build log).
