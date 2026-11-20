# Plan: Coaching polish (v3)

Spec: `apps/arena/SPEC-coach-polish.md` (approved 2026-11-20). Checklist: `tasks/todo.md`.

Seven PRs, one per phase, each branched from `main` (not `perf-fixes`), each merged before the next phase that
touches the same files starts. Every PR: lint, typecheck, test, local check on PGlite with `DEV_LOGIN=1`, then
**stop until you have run the ponytail review yourself** (no PR, no merge before that), fix its findings, then the PR (see the PR rules in the root `CLAUDE.md`). The last PR deletes `tasks/` and marks the spec built.

## Phases

| # | Branch | Modules | Migration | Touches |
|---|---|---|---|---|
| 1 | `coach-ui` | coach-labels, coach-sidemenu | — | `app/coach/page.tsx`, `app/coach/[handle]/page.tsx`, `components/SideMenu.tsx` (read only) |
| 2 | `nav-redesign` | nav-redesign | — | `app/layout.tsx`, `components/nav/*`, `components/PxlTour.tsx`, `globals.css`, READMEs |
| 3 | `cheatsheet-export` | cheatsheet-export | — | `app/coach/[handle]/notebook.tsx`, a small client component, `globals.css` (print) |
| 4 | `nav-progress` | nav-progress | — | new `components/nav/Progress…tsx`, `app/layout.tsx`, `globals.css` |
| 5 | `study-sessions` | study-sessions | 0035 `coach_sessions` | schema, `lib/coach-sessions.ts` (+ test), coach pages, `discord-play.ts`, cron |
| 6 | `ide-timer` | ide-timer | — | Arena `app/ide/Workspace.tsx` + `apps/ide/src/app/Compiler.tsx`, one copied component |
| 7 | `help-github` | help-github | 0036 `feedback.github_issue` | schema, `lib/feedback.ts`, `app/admin/sections/Feedback.tsx`, admin actions |

Order reasoning: 1 is tiny and visible. 2 rebuilds the layout that 4 hooks into, so 4 waits for 2. 5 is the
biggest and the only one with DMs; it goes after the UI is settled so its tabs and search entries land in the new
menu. 6 and 7 are independent and can swap. Phases 3, 6 and 7 touch nothing the others touch and can be built in
parallel if wanted.

Migration numbers assume nothing else lands on `main` first; if something does, renumber before generating (never
after merge).

## Key design choices

**Nav data in one place (phase 2).** A new `components/nav/menu.ts` builds, per user, the sections (desktop groups,
phone "More" sheet) and the search entries. Search entries = every menu item + every tab of every page, taken from
the tab lists the pages already export (`GIT_GUD_SECTIONS`, `BOARDS`, admin section groups, coaching `LABELS`), each
filtered by the same access rule the page uses. Pages that keep their tab list inline get it moved into an exported
constant so both use it. `CommandPalette` already takes `pages`; it just gets the per-user list instead of `PAGES`.
A unit test asserts every menu item and every tab id is in the search list.

**Desktop bar:** PRACTICE · LEARN · COACH · COMPETE · COMMUNITY, reusing `Dropdown`. **Phone bar:** Home · Practice ·
Coach · Compete · More; More opens a `<dialog>` sheet (same pattern as the command palette) listing every other
section with hints, search button on top. `MobileTabs` takes a "more" tab that opens the sheet instead of linking.

**Loading bar (phase 4).** One client component in the layout. Starts on a capture-phase `click` on a same-origin
`<a>` (no modifier keys, no `target`, no hash-only) and on `submit`; shows after 100 ms; finishes on
`usePathname()`/`useSearchParams()` change, or for forms on the next `pageshow`/route change, with a 10 s safety
timeout. Server actions that don't navigate: finish when `SubmitButton`'s pending ends (it dispatches a `pxl:done`
event). The bar is a 3 px amber line; `<Pxl>` at small size rides its tip. Reduced motion: no walking animation.

**Study sessions (phase 5).** Table `coach_sessions` (id, coaching_id → cascade, assignment_id → set null,
topic_id → set null, started_at, ended_at, check_sent_at, auto_stopped). Partial unique index on
`(coaching_id) where ended_at is null` enforces one running session per pair in the database, not just in code.
Pure functions in `lib/coach-sessions.ts`: `sessionTotal`, `nextCheck(session, now, hasDiscord)` returning
`"none" | "dm" | "stop"` and the stop time. The cron calls one `sessionChecks()` next to `ruleDms`; each DM is claimed
once in `kv` (`coach:session-check:<id>:<n>`). The DM's button `session:here:<id>` goes through the existing
`pressButton` (DM presses arrive as `interaction.user`, already handled). Solve detection: where sync sets an
assignment solved, also end its running session at `solvedAt`.

**IDE timer (phase 6).** `IdeTimer.tsx`, copied into both apps like `Editor.tsx`: localStorage key per file id +
Amman day, start/stop, today's total. No network, so the IDE's strict CSP is unaffected.

**GitHub issues (phase 7).** `fetch("https://api.github.com/repos/PSUT-ACM-Student-Chapter/pxl/issues")` with
`GITHUB_ISSUES_TOKEN`. The admin action first claims the row (`update … set github_issue = 'pending' where
github_issue is null returning`) so a double press makes one issue; on API failure it clears the claim and shows a
plain error (never the token or raw response). The body is title, body, kind, page path and the Arena report id only.

## Risks

| Risk | Mitigation |
|---|---|
| Menu redesign breaks the tour or some page's reachability | Phase 2 test asserts coverage; check every old menu link by hand at 360 px |
| Loading bar sticks on (e.g. an action that errors) | 10 s timeout; finish on `pxl:done`, route change and `pageshow` |
| A forgotten session's DM spams | One `kv` claim per session per check; one running session per pair (DB index) |
| DM fails (DMs closed) | Treated as "no Discord": stop at 4 h, as the spec says |
| Two IDE copies drift | Same component file byte-for-byte; the PR diff shows both |
| GitHub token leaks via error text | Catch and replace with a fixed message; never log the request headers |
| Migration numbering collides with another PR | Renumber before generating; never edit after merge |

## Checkpoints
After each phase: checks green, local run as trainee / coach / manager / plain member at 360 px and desktop, then stop
for your ponytail review, fix its findings, PR open, wait for "merge", watch the deploy. Update the memory note with the PR number.
