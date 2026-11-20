@AGENTS.md

# Working on PXL IDE (ide.psutacm.com)

Rules every committee member (and every Claude session) follows, so we all ship the same way. Details live in the
README; this is the checklist. (`AGENTS.md` above is rewritten by `next dev`: put project rules here, not there.)

## Branch → PR → merge (merging is deploying)
- Never commit or push to `main`. One branch per change, named after it.
- After the checks and the ponytail review below (run by the person you're working for), open a PR with what changed and how you tested it. Wait for CI (`check`) to pass.
- **Merge only when the person you're working for says "merge".** Use a merge commit (`gh pr merge --merge`).
- A merge to `main` deploys to production through CI (`.github/workflows/ide.yml` (repo root), needs the `VERCEL_TOKEN` repo
  secret). Never deploy by hand. After merging, watch the run until `deploy` succeeds and check the page.

## Before every PR
- `npm run lint`, `npm run typecheck`, `npm test`. Try it locally. Say in the PR what you checked.
- Then **stop and wait for the person you're working for to run the ponytail review** of the branch
  (`/ponytail:ponytail-review` in Claude Code). Claude sessions never run it in their place and never open a PR or
  merge before that person says the review is done. Then fix its "must fix" findings (or say in the PR why not), rerun
  the checks, and put the verdict and what you fixed in the PR.

## Local development
- `npm run dev` runs code on the live Arena, which only accepts calls from ide.psutacm.com: locally, run `apps/arena`
  too (`IDE_LOCAL_RUNNER=1`, port 3100) and start this with
  `NEXT_PUBLIC_RUN_URL=http://localhost:3100/api/ide/public-run npm run dev`.
- Files live in the browser's localStorage; nothing about visitors or their code is stored on a server. Keep it that way.

## It depends on PXL Arena
- Code runs on the Arena's `POST /api/ide/public-run` (sandbox, CORS to this site, only an anti-abuse cap of 400 runs an hour per network; usage shows in the Arena's /admin → IDE).
  Changes to what's sent or returned change `apps/arena` too: do both in one PR.
- `src/lib/ide.ts` is a copy of the Arena's `src/lib/ide.ts` (only the header comment differs): change both together.
- Every run spends the club's shared sandbox allowance (the same one members' Arena IDE uses). That cap, and any
  tighter run limits, live in `apps/arena`'s `public-run` route.

## Commits, secrets, dependencies
- Commit as your GitHub account (`<id>+<login>@users.noreply.github.com`): Vercel refuses unknown commit emails.
- Secrets never go in code, commits, PRs or chat. Set them with `gh secret set NAME` (it prompts) or in Vercel.
- `lightningcss` is pinned to 1.32 in `overrides`: 1.33's native module doesn't load in this Next.js version.

## Code conventions
- Match the surrounding code: comment density, naming, plain-English UI text.
- The page is static with a strict Content-Security-Policy (`next.config.ts`): the only outside connection allowed
  is the Arena's run endpoint.
