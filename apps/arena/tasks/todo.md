# Coaching polish (v3) — tasks

Spec: `SPEC-coach-polish.md`. Plan: `tasks/plan.md`. One PR per phase.

## Phase 1 — `coach-ui` (coach-labels + coach-sidemenu)
- [x] T1: Rename the coaching-page buttons on /coach
  - Acceptance: trainee side "MY PLAN ▶" (was "YOUR PROBLEM SET ▶"); coach side per trainee "MANAGE ▶" (was "PROBLEM SET ▶"). PROBLEM SET tab unchanged.
  - Verify: /coach as trainee and as coach.
  - Files: `src/app/coach/page.tsx`
- [x] T2: `/coach/<handle>` tabs as a SideMenu
  - Acceptance: `LABELS` gains a hint and color per tab; page uses `WithSideMenu`/`SideMenu` like /admin; `?tab=` URLs unchanged; phones get the 2-column grid. README row updated.
  - Verify: every tab as self / coach / manager / past coach (history only: no menu); 360 px and desktop.
  - Files: `src/app/coach/[handle]/page.tsx`, `src/app/README.md`
- [x] Checkpoint: checks, **wait for your ponytail review**, fixes, PR, merge. (PR #47)

## Phase 2 — `nav-redesign`
- [x] T3: One nav data module
  - Acceptance: `components/nav/menu.ts` builds per user the five sections (PRACTICE, LEARN, COACH, COMPETE, COMMUNITY + account) and the search list (every page + every tab, access-filtered). Inline tab lists it needs are exported from their pages (gitgud, leaderboard, admin, coach, coach/manage, training). COACH: Coaching, My plan, one per trainee, Coaching manager.
  - Verify: unit test `src/lib/…` or `components/nav/menu.test.ts`: every menu item and tab id is in the search list; access filtering (plain member doesn't get admin sections).
  - Files: `src/components/nav/menu.ts` (+ test), `src/app/layout.tsx`, pages whose tab lists get exported
- [x] T4: Desktop top bar with five sections
  - Acceptance: COACH dropdown for every signed-in member; Coaching gone from LEARN; current section underlined.
  - Verify: desktop width, signed in and out.
  - Files: `src/app/layout.tsx`, `src/components/nav/Dropdown.tsx`
- [x] T5: Phone bar Home · Practice · Coach · Compete · More, with the More sheet
  - Acceptance: More opens a full-height sheet with every other section and hints, search on top; Escape/back closes; every old menu link reachable in ≤ 2 taps at 360 px.
  - Verify: 360 px, keyboard and screen-reader labels.
  - Files: `src/components/nav/MobileTabs.tsx`, new `src/components/nav/MoreSheet.tsx`, `src/app/globals.css`
- [x] T6: Search uses the per-user list
  - Acceptance: Ctrl+K finds every page and tab by name or hint ("upsolve", "coach", "discord" for admins).
  - Verify: by hand as member / coach / admin.
  - Files: `src/components/nav/CommandPalette.tsx`, `src/app/layout.tsx`
- [x] T7: Tour and READMEs
  - Acceptance: `data-tour` anchors exist in the new bar; tour steps mention COACH and More; READMEs describe the menu.
  - Verify: run the tour on desktop and phone.
  - Files: `src/components/PxlTour.tsx`, `src/app/README.md`, `src/components/README.md`
- [x] Checkpoint: checks, **wait for your ponytail review**, fixes, PR, merge. (PR #48)

## Phase 3 — `cheatsheet-export`
- [x] T8: DOWNLOAD and SAVE AS PDF on the cheat sheet
  - Acceptance: DOWNLOAD saves `cheatsheet-<handle>.txt`; SAVE AS PDF prints a view with only title (handle, date) and the sheet, black on white. For anyone who can see the sheet.
  - Verify: both buttons in Chrome and Safari; print preview has no nav/footer; Arabic text keeps its direction.
  - Files: `src/app/coach/[handle]/notebook.tsx`, new client component, `src/app/globals.css`
- [x] Checkpoint: checks, **wait for your ponytail review**, fixes, PR, merge. (PR #49)

## Phase 4 — `nav-progress`
- [x] T9: PXL loading bar
  - Acceptance: bar + walking PXL after 100 ms on in-site link click or form submit; finishes on route change or action end (`pxl:done` from `SubmitButton`); 10 s safety; none for hash/external/new-tab; reduced motion = no walking.
  - Verify: throttled network (DevTools "Slow 4G") on a few pages and forms; no stuck bar after a failing action.
  - Files: new `src/components/nav/LoadingBar.tsx`, `src/components/SubmitButton.tsx`, `src/app/layout.tsx`, `src/app/globals.css`
- [x] Checkpoint: checks, **wait for your ponytail review**, fixes, PR, merge. (PR #50)

## Phase 5 — `study-sessions` (migration 0035)
- [x] T10: Table and session logic (migration approved 2026-11-20; the pure math is `sessionCheck`/`sessionTotal` in `coach-stats.ts`, DB tests in `characterization/coaching.test.ts`)
  - Acceptance: `coach_sessions` + partial unique index (one running per pair); `lib/coach-sessions.ts` with start (stops the running one), stop, totals, `nextCheck`.
  - Verify: `src/lib/coach-sessions.test.ts`: totals, DM at 4 h, stop at DM time after 1 h unanswered, keep after answer, no-Discord stop at 4 h, stop on solve, one running. Migration applies on local PGlite.
  - Files: `src/db/schema.ts`, `drizzle/0035_coach_sessions.sql` + journal, `src/lib/coach-sessions.ts` (+ test)
- [x] T11: Trainee controls
  - Acceptance: START SESSION / STOP on unsolved problems (PROBLEM SET, NEXT) and topic items; live clock; running session on NEXT; only the trainee sees the buttons.
  - Verify: as trainee and coach; start one, start another (first stops).
  - Files: `src/app/coach/[handle]/page.tsx`, `topics.tsx`, `src/app/coach/actions.ts`, `forms.tsx`
- [x] T12: Coach view and dashboard
  - Acceptance: per problem/topic total, session count, session list; DASHBOARD "time to solve by rating" (median per 100 band).
  - Verify: seed sessions locally, check numbers by hand.
  - Files: `src/app/coach/[handle]/page.tsx`, `dashboard.tsx`, `src/lib/coach-stats.ts`
- [x] T13: Still-there DM and auto-stop (solves are stopped by the cron's `sessionChecks`, not a hook in `sync.ts`)
  - Acceptance: cron DMs once at 4 h with I'M STILL HERE (`session:here:<id>`); press keeps it and re-asks 4 h later; no answer in 1 h → stopped at DM time, auto-stopped; no Discord → stop at 4 h; solve stops it; same question answerable on the Arena clock.
  - Verify: fake Discord server (`DISCORD_API_BASE=http://localhost:5999`), sessions with backdated `started_at`, run the cron route twice.
  - Files: `src/lib/coach-sessions.ts`, `src/lib/discord-play.ts`, `src/app/api/cron/sync/route.ts`, `src/lib/sync.ts` (solve hook)
- [x] Checkpoint: checks, characterization tests, **wait for your ponytail review**, fixes, PR (say the DM is approved), merge. (PR #51)

## Phase 6 — `ide-timer`
- [x] T14: Stopwatch in both IDEs (the math is in both `ide.ts` copies, tested in Arena's `ide.test.ts`)
  - Acceptance: ⏱ start/stop in the header of Arena `/ide/<id>` and ide.psutacm.com; today's total per file; survives reload; no network calls; same file in both apps.
  - Verify: both apps locally (`npm run dev` in each); reload mid-session; CSP console clean on the IDE.
  - Files: `apps/arena/src/app/ide/IdeTimer.tsx`, `Workspace.tsx`, `apps/ide/src/components/IdeTimer.tsx`, `apps/ide/src/app/Compiler.tsx`
- [ ] Checkpoint: checks in both apps, **wait for your ponytail review**, fixes, PR, merge.

## Phase 7 — `help-github` (migration 0036)
- [x] T15: OPEN AS GITHUB ISSUE in /admin → FEEDBACK (migration 0036 approved 2026-11-20; the issue text is `issueFor` in `lib/github-issues.ts`)
  - Acceptance: nullable `feedback.github_issue`; admin-only action claims the row then creates the issue (title, body, kind label, page, report id; no name/email/handle); report links the issue; button hidden without `GITHUB_ISSUES_TOKEN`; failure shows a fixed message and frees the claim.
  - Verify: unit test for the issue body (no personal fields); locally with a token on a throwaway repo, never the real one; double press = one issue.
  - Files: `src/db/schema.ts`, `drizzle/0036_feedback_github_issue.sql` + journal, `src/lib/feedback.ts`, `src/app/admin/actions.ts`, `src/app/admin/sections/Feedback.tsx`
- [ ] You: create the fine-grained token (Issues: write, this repo) and set `GITHUB_ISSUES_TOKEN` in Vercel.
- [ ] Final: delete `tasks/`, mark the spec built, checks, **wait for your ponytail review**, fixes, PR, merge.
