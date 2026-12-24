@AGENTS.md

# Working on PXL Reviews (reviews.psutacm.com)

Rules every committee member (and every Claude session) follows, so we all ship the same way. Details live in the
README; this is the checklist. (`AGENTS.md` above is rewritten by `next dev`: put project rules here, not there.)

## Branch → PR → merge (merging is deploying)
- Never commit or push to `main`. One branch per change, named after it.
- After the checks and the ponytail review below, open a PR with what changed and how you tested it. Wait for CI (`check`) to pass.
- **Merge only when the person you're working for says "merge".** Use a merge commit (`gh pr merge --merge`).
- A merge to `main` deploys to production through CI (`.github/workflows/reviews.yml` (repo root)): migrations first, then the deploy.
  Never deploy by hand, and never push to `main` to "just fix" something.
- After merging, watch the CI run until `deploy` succeeds, and check the live page.

## Before every PR
- `npm run lint`, `npm run typecheck`, `npm test`. Try it locally. Say in the PR what you checked and what you didn't.
- Then a ponytail review of the branch (`/ponytail:ponytail-review` in Claude Code). No PR before it: fix its "must
  fix" findings (or say in the PR why not), rerun the checks, and put the verdict and what you fixed in the PR.

## Local development
- Full guide: [`../../LOCAL_DEV.md`](../../LOCAL_DEV.md).
- `.env.local` needs `DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres`, `DATABASE_POOL_MAX=1`, **`APP_SECRET`** (32+ random chars: `openssl rand -base64 32` — throws if missing/short), and `ADMIN_PASSWORD` (for first-time setup if not seeding).
- `npm run db:local` (PGlite on :5433), then with `L=postgres://postgres:postgres@localhost:5433/postgres`:
  `DATABASE_URL=$L DATABASE_URL_UNPOOLED=$L npm run db:migrate`, `DATABASE_URL=$L npm run db:seed` (`-- --reset` to wipe & re-seed; refuses non-local DBs), and `DATABASE_URL=$L DATABASE_URL_UNPOOLED=$L DATABASE_POOL_MAX=1 npm run dev`.
- **Never point a local copy at production.** Always override `DATABASE_URL` and `DATABASE_URL_UNPOOLED` to point at
  local PGlite as above.
- Test accounts (`/admin/test-accounts`) and seeded data stay local; remove them when you're done.

## Anonymity comes first
- Reviews must never be traceable to a student: no names, emails, IPs or exact times stored with a review (dates only),
  comments shown in random order, nothing about reviewers in the activity log. Read README → "Anonymity — what is and
  isn't stored" before touching reviews, exports or logging.

## Database migrations (`drizzle/`)
- Edit `src/db/schema.ts`, `npm run db:generate`, rename the file to say what it does, keep the journal in step.
- Additive only while old code is live; drop things in a later PR. Never edit a migration that's already on `main`.
- Anything that deletes data: take a manual backup in Coolify (`pxl-postgres` → Backups → **Backup Now**) first and say so in the PR.
- The site is an archive of semesters: never delete a past semester's lectures or reviews to "clean up".

## Commits, secrets, accounts
- Commit as your GitHub account (`<id>+<login>@users.noreply.github.com`).
- Secrets never go in code, commits, PRs or chat. Set them with `gh secret set NAME` (it prompts) or in Coolify.
- Accounts and hand-over: README → "Accounts & hand-over checklist".

## Code conventions that bite
- Match the surrounding code: comment density, naming, plain-English UI text.
- Every server action re-checks who's asking (`requireAdmin`, `requireTrainerScope`): they're reachable by direct POST.
- React 19 clears forms after an action: use `useKeptForm` (src/lib/use-kept-form.ts) for forms that must keep values.
- Drizzle leaves columns unqualified in a one-table select: spell out `table.column` in raw `sql` subqueries.

## Central policy sync (`@pxl/policy`)
- When `PXL_SSO_SECRET` is set (and `POLICY_SYNC_MODE !== "local"`), Reviews syncs staff roles & `reviews.*` feature policies from Arena via a 3-tier cache (RAM → Postgres `policy_sync_cache` → local DB fallback) fed by push (`/api/policy/sync`) + ETag pull (`GET /api/policy/snapshot?app=reviews`).
- Central principals fail closed while local break-glass admins remain usable; student `/r/[code]` reviews must stay 100% anonymous and never depend on Arena logins.
- Keep `POLICY_SYNC_MODE=local` working as a clean standalone escape hatch.

## The other apps in this repo (see the root CLAUDE.md)
- `apps/arena`, `apps/site`, `apps/ide`, plus shared packages `packages/pxl-ui` and `packages/pxl-policy`. Reviews never shares a database or student logins with Arena.
