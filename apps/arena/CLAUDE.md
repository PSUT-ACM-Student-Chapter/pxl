@AGENTS.md

# Working on PXL Arena (arena.psutacm.com)

Rules every committee member (and every Claude session) follows, so we all ship the same way. Details live in the
README; this is the checklist. (`AGENTS.md` above is rewritten by `next dev`: put project rules here, not there.)

## Branch → PR → merge (merging is deploying)
- Never commit or push to `main`. One branch per change, named after it (`shop`, `minidiv-solo`…).
- After the checks and the ponytail review below (started by the person you're working for), open a PR with what changed and how you tested it. Wait for CI (`check`) to pass.
- **Merge only when the person you're working for says "merge".** Use a merge commit (`gh pr merge --merge`).
- A merge to `main` deploys through CI (`.github/workflows/arena.yml` (repo root)). Never deploy by hand, and never push to `main` to "just fix" something.
- After merging, watch the CI run until `deploy` succeeds, and check the live page.

## Before every PR
- `npm run lint`, `npm run typecheck` (route types + `tsc`), `npm test` (`src/lib/*.test.ts`).
- Try it locally (below). Say in the PR what you checked and what you didn't.
- Then **stop and wait for the person you're working for to start the ponytail review** of the branch
  (`/ponytail:ponytail-review` in Claude Code). Claude never starts it on its own, and never opens a PR or merges
  before that person says the review is done. Then fix its "must fix" findings (or say in the PR why not), rerun
  the checks, and put the verdict and what you fixed in the PR.

## Local development
- Full guide: [`../../LOCAL_DEV.md`](../../LOCAL_DEV.md).
- `.env.local` needs `DATABASE_URL=postgres://postgres:postgres@localhost:5434/postgres`, **`APP_SECRET`** (32+ random chars: `openssl rand -base64 32` — throws if missing/short), `DEV_LOGIN=1`, and `ADMIN_EMAILS=admin@seed.local`.
- `npm run db:local` (PGlite on :5434), then
  `DATABASE_URL=postgres://postgres:postgres@localhost:5434/postgres npx drizzle-kit migrate`, `npm run db:seed` (`-- --reset` to wipe & re-seed demo data; refuses non-local DBs), and `npm run dev`.
- **Never point a local copy at production.** Always override `DATABASE_URL` to point at local PGlite as above.
  Previews use `PREVIEW_DATABASE_URL`, never production's.
- `DEV_LOGIN=1` gives "sign in as any email" on `/login` (e.g. `admin@seed.local`, dev only). `/admin?section=test-accounts` creates ephemeral sandboxed accounts. `IDE_LOCAL_RUNNER=1` runs IDE code on your machine.
- Discord: test against a fake server (`DISCORD_API_BASE=http://localhost:5999`, `DISCORD_BOT_TOKEN=fake`), never the club's.
- Throwaway scripts go in `.tmp-test/` inside the repo (so `@/` resolves) and are deleted afterwards.

## Database migrations (`drizzle/`, see drizzle/README.md)
- Edit `src/db/schema.ts`, `npm run db:generate`, rename the file to say what it does, keep the journal in step.
- Additive only while old code is live (new tables, nullable or defaulted columns). Drop things in a later PR,
  after the code that used them is gone.
- Never edit, rename or delete a migration that's already on `main`; fix forward.
- Anything that deletes data: take a manual backup in Coolify (`pxl-postgres` → Backups → **Backup Now**) first and say so in the PR.

## Commits, secrets, accounts
- Commit as your GitHub account (`git config user.email <id>+<login>@users.noreply.github.com`).
- Secrets never go in code, commits, PRs or chat. Set them with `gh secret set NAME` (it prompts) or in Coolify.
- External accounts (Coolify/VPS, Discord, Google, GitHub org) and what to hand over: `HANDOVER.md`.

## Code conventions that bite
- Match the surrounding code: comment density, naming, plain-English UI text.
- **Calm Retro UI kit (`src/components/ui/`, see `src/components/ui/README.md`)**:
  - Prefer server-safe primitives from `@/components/ui` (`Button`, `ButtonLink`, `Badge`, `PageHeader`, `Card`, `Inset`, `LinkTabs`, `Field`, `FilterBar`) and leaf client imports (`@/components/ui/ActionMenu`, `@/components/ui/Dialog`, `@/components/ui/ClientTabs`) over ad-hoc `.btn`/`.chip` markup or custom `fixed inset-0` modals.
  - Follow the 3-level surface hierarchy: Level 1 `Window` (top-level sections only) → Level 2 `Card` (flat nested items, no stacked shadows) → Level 3 `Inset`/`FilterBar` (filter/hint strips).
  - Max **1 `primary` button** per card/section; put extra utility or destructive actions into `ActionMenu` (`⋯`). Use `<Badge>` (never `.chip`) for non-interactive labels.
  - Keep semantic tokens in sync across light mode and **both** dark-mode blocks in `src/app/globals.css`. Keep playful PXL touches (mascot, cats, screensaver, holiday looks) intact.
- **Policy Engine & permissions (`src/lib/policy.ts`, `src/lib/policy-catalog.ts`)**:
  - Always gate pages, actions, and API routes with `policy.can(...)` / `requireCapability(...)` / `requireAnyCapability(...)` instead of checking `user.isAdmin` directly.
  - Guard feature reads with `checkFeature(...)` and mutations with `guardFeatureWrite(...)` so disabled/read-only feature policies are respected everywhere.
- React lint rules: no `Date.now()`/`new Date()` in render (use `serverNow()` from `@/lib/clock` or an effect); set
  state in effects inside a `setTimeout`; don't reassign variables during render.
- `.chip` lives in `@layer components` now, but still use `<Badge>` for colored non-interactive labels.
- Raw `sql` can't take `Date` parameters: pass ISO strings with `::timestamptz`.
- Times are Amman time (`dayKey`, `ammanMidnight` in `src/lib/scoring.ts`).
- **Codeforces handle lookups (`src/lib/cf-handles.ts`)**: always use `resolveUserByHandle`, `resolveUsersByHandles`, or `findMemberByHandleAlias`/`findMembersByHandleAliases` instead of raw `users.cfHandleLower` queries so annual Codeforces renames resolve seamlessly; callers remain responsible for `hidden`/`banned`/`testExpiresAt` gates.
- New or moved pages: update PXL's tour (`src/components/PxlTour.tsx`, `data-tour` anchors) and the README.

## The other apps in this repo (see the root CLAUDE.md)
- `apps/worker` (`pxl-worker`) is the zero-Docker Go sandbox runner for Native ICPC Judging (default for new contests) and `ide.psutacm.com` runs (default unless `IDE_NATIVE_WORKER_POOL=0` pins Piston). DOMjudge and PC² are isolated optional backups (`/icpc?tab=domjudge`, `/icpc?tab=pc2`).
- Slim LAN mode (`ARENA_PROFILE=lan-contest`, optional `LAN_CONTEST_SLUG=<slug>`) enforces a strict contest-only allowlist in `src/proxy.ts` (`src/lib/lan-profile.ts`); deployment kit lives in `infra/lan/`.
- `apps/ide` (ide.psutacm.com) runs code through `/api/ide/public-run` here and shares wire contracts (`ide.ts`, Contest Mode, Cloud Workspace, and ICPC Cockpit types) via `packages/pxl-ide-protocol` (`@pxl/ide-protocol`). Keep wire changes additive across rolling deploys.
- `apps/reviews` (reviews.psutacm.com) and `apps/site` (psutacm.com) never share a database or logins with the Arena.
