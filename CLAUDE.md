# Working in the PXL repo (all PSUT ACM sites)

Rules every committee member (and every Claude session) follows, for every app. Each app's own `CLAUDE.md`
(`apps/*/CLAUDE.md`) adds what's specific to it; read it before changing that app.

## Where things are
- `apps/arena` (arena.psutacm.com), `apps/reviews` (reviews.psutacm.com), `apps/site` (psutacm.com),
  `apps/ide` (ide.psutacm.com). Each is its own Next.js project: run `npm` commands **inside its folder**.
- CI and deploys: `.github/workflows/<app>.yml` (plus `arena-sync`, `arena-backup`, `reviews-backup`).

## Branch → PR → merge (merging is deploying)
- Never commit or push to `main`. One branch per change, named after it. A change that spans apps (e.g. the IDE and
  the Arena's run endpoint) goes in **one** PR.
- Open a PR with what changed and how you tested it. Wait for every triggered check to pass.
- **Merge only when the person you're working for says "merge".** Use a merge commit (`gh pr merge --merge`).
- A merge to `main` deploys each app whose folder changed (migrations first for Arena and Reviews). Never deploy by
  hand, and never push to `main` to "just fix" something. After merging, watch those runs until `deploy` succeeds.

## Before every PR (in each app you touched)
- `npm run lint`, `npm run typecheck`, `npm test` (the site has no tests). Try it locally; say what you checked.

## Safety
- Never point a local copy at a production database (see each app's README for the local PGlite setup).
- Anything that deletes data: run that app's backup workflow first (`gh workflow run arena-backup.yml` /
  `reviews-backup.yml`) and say so in the PR. Migrations are additive while old code is live; never edit merged ones.
- Secrets never go in code, commits, PRs or chat. Set them with `gh secret set NAME` (it prompts) or in Vercel.
- Commit as your GitHub account (`<id>+<login>@users.noreply.github.com`): Vercel refuses unknown commit emails.
- Every site is an archive (semesters, committees, results): never delete past data to "clean up".

## Conventions
- Match the surrounding code: comment density, naming, plain-English UI text.
- Shared pieces are still copied between apps (the PXL mascot, styles, holiday effects in `look-fx`, `ide.ts`):
  change every copy, or move it into a shared package first.
- Pick work from the issues / PXL Roadmap board and write `Closes #N` in the PR.
