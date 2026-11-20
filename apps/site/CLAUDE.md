@AGENTS.md

# Working on the PSUT ACM site (psutacm.com)

Rules every committee member (and every Claude session) follows, so we all ship the same way. Details live in the
README; this is the checklist. (`AGENTS.md` above is rewritten by `next dev`: put project rules here, not there.)

## Branch → PR → merge (merging is deploying)
- Never commit or push to `main`. One branch per change, named after it.
- After the checks and the ponytail review below (run by the person you're working for), open a PR with what changed and how you tested it. Wait for CI (`check`) to pass.
- **Merge only when the person you're working for says "merge".** Use a merge commit (`gh pr merge --merge`).
- A merge to `main` deploys to production through CI (`.github/workflows/site.yml` (repo root)). Never deploy by hand, and never
  push to `main` to "just fix" something. After merging, watch the run until `deploy` succeeds and check the page.

## Before every PR
- `npm run lint` and `npm run typecheck` (it also catches broken JSON in `src/data/`). Look at the page locally
  (`npm run dev`), on a phone width too. Say in the PR what you checked.
- Then **stop and wait for the person you're working for to run the ponytail review** of the branch
  (`/ponytail:ponytail-review` in Claude Code). Claude sessions never run it in their place and never open a PR or
  merge before that person says the review is done. Then fix its "must fix" findings (or say in the PR why not), rerun
  the checks, and put the verdict and what you fixed in the PR.

## Content
- Almost every yearly update is a data edit: `src/data/` (see src/data/README.md) plus photos in `public/`.
  README → "Updating content each year" has the recipes.
- The site is an archive: add the new committee, contests and timeline moments; never delete past ones.
- Photos: resize before committing (committee photos 320 × 320 JPG). Only use photos people agreed to share.

## Commits, secrets, accounts
- Commit as your GitHub account (`<id>+<login>@users.noreply.github.com`): Vercel refuses unknown commit emails.
- Secrets never go in code, commits, PRs or chat. Set them with `gh secret set NAME` (it prompts) or in Vercel.

## Code conventions
- Match the surrounding code: comment density, naming, plain-English text.
- The page is static (served from the CDN) with a strict Content-Security-Policy (`next.config.ts`): no third-party
  scripts, and new outside connections must be added to `connect-src` on purpose.

## The other apps in this repo (see the root CLAUDE.md)
- `apps/arena` (arena.psutacm.com; this site reads its public contest calendar), `apps/reviews`, `apps/ide`.
