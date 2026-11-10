# PXL — the PSUT ACM Student Chapter's sites

**Repo:** `PSUT-ACM-Student-Chapter/pxl` (private). Every PSUT ACM site lives here, one folder each:

| Folder | Site | What it is | Docs |
| --- | --- | --- | --- |
| [`apps/arena`](apps/arena) | https://arena.psutacm.com | PXL Arena: Codeforces scoreboards, gitguds, duels, Mini Divs, training, the IDE, the shop | [README](apps/arena/README.md) · [HANDOVER](apps/arena/HANDOVER.md) |
| [`apps/reviews`](apps/reviews) | https://reviews.psutacm.com | PXL Reviews: anonymous lecture reviews for trainers | [README](apps/reviews/README.md) |
| [`apps/site`](apps/site) | https://psutacm.com | The chapter's landing page: story, committees, contests | [README](apps/site/README.md) |
| [`apps/ide`](apps/ide) | https://ide.psutacm.com | PXL IDE: an open online compiler (code runs on the Arena) | [README](apps/ide/README.md) |

Each app is a separate Next.js project with its own `package.json`, lockfile, database (Arena and Reviews) and Vercel
project. They never share a database or logins. Until 2026-11 they were four repos (`pxl-arena`, `pxl-reviews`,
`psutacm-site`, `pxl-ide`); their full history is here under each folder.

## Which folder do I need?

- Work inside the app's folder: `cd apps/arena && npm install && npm run dev` (each README has the full setup).
- The IDE runs code through the Arena: to try ▶ Run locally, run `apps/arena` too (see `apps/ide/README.md`).
- Small text or data edits (a committee photo, a typo): press `.` on github.com to edit in the browser and open a PR.

## Making a change

Branch → PR → CI passes → merge (only when the person you're working for says so). A merge to `main` deploys **only the
apps whose folders changed**, each through its own workflow in [`.github/workflows/`](.github/workflows/README.md). The
rules everyone follows are in [`CLAUDE.md`](CLAUDE.md); each app's `CLAUDE.md` adds its own.

## To-do

Issues, labels (`feature`, `bug`, `polish`, `good first task`, `idea`) and the PXL Roadmap board under the org's
**Projects** tab.
