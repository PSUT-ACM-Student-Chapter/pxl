# Spec: Coaching polish (v3)

Status: **built** (PRs #47–#52 and phase 7's `help-github`, 2026-11-20); approved 2026-11-20.
Requests from 2026-11-20, split into modules that ship and test on their own (one PR each, like v1/v2).
Answers to the first round of questions are folded in (2026-11-20).

## Capability map

| Module id | What it does | Depends on | Schema change |
|---|---|---|---|
| `coach-labels` | "PROBLEM SET ▶" links on `/coach` say what they open ("MY PLAN ▶" / "MANAGE ▶") | — | no |
| `coach-sidemenu` | `/coach/<handle>` tabs become the vertical `SideMenu` the admin panel uses | — | no |
| `nav-redesign` | The top bar and the phone menu are redesigned; COACH becomes its own section for everyone; every page and every tab is findable in Ctrl+K search | — | no |
| `cheatsheet-export` | Cheat sheet: DOWNLOAD (.txt) and SAVE AS PDF (browser print, print stylesheet) | — | no |
| `nav-progress` | PXL loading bar at the top of every page while a link or form is loading, site-wide | — | no |
| `study-sessions` | Trainee clicks to start a study session on a problem or a topic, clicks again to stop; after 4 h the bot asks on Discord if they're still there; coach sees the sessions and totals | — | **yes** (1 new table) |
| `ide-timer` | A start/stop stopwatch in the IDE for everyone, kept in the browser | — | no |
| `help-github` | Admin turns a bug report or idea into a GitHub issue | — | yes (1 nullable column) |

Build order: `coach-labels` + `coach-sidemenu` (one PR) → `nav-redesign` → `cheatsheet-export` → `nav-progress` →
`study-sessions` → `ide-timer` → `help-github`.

## Decisions (2026-11-20)
1. GitHub issues are created by an admin button, never automatically. The repo (`PSUT-ACM-Student-Chapter/pxl`) is private.
2. The COACH section is shown to every signed-in member.
3. The whole menu (top bar + phone bottom bar) gets a redesign, not just one more tab. Proposal below; needs your OK.
4. Timer = study sessions: click to start, click again to stop. Both in coaching (coach sees it) and in the IDE (everyone).
5. Hints stay as they are: they unlock by wall-clock time from START, after the minutes the coach sets.
6. The loading bar uses PXL.
7. The menu proposal below is approved (2026-11-20), with every page **and every tab** reachable from Ctrl+K search.
8. A session running for 4 hours gets a Discord DM asking if the trainee is still there; no answer within 1 hour
   stops it. This DM is approved (on top of the four v2 coaching DMs). It is sent by the cron, never by a person.

## Assumptions (correct any now)
1. **"Search bar"** = the Ctrl/⌘+K command palette. Its page list (`PAGES` in `app/layout.tsx`) is static and misses
   coaching and every `?tab=`/`?section=` tab. It becomes one list built per user from the same data as the menu, so
   the menu and search can't drift apart. It covers every page and every tab (GITGUD sections, scoreboards, coaching
   tabs, admin sections, training tracks and trainer panels…), each only for people who can open it, plus per user:
   "My coaching plan", each of your trainees ("Coaching: <handle>") and "Coaching manager".
2. **Vertical tabs** only on `/coach/<handle>` (up to 10 tabs). `/coach` and `/coach/manage` have two tabs each and
   stay horizontal.
3. **"Problemset" wording**: only the buttons that *open* a coaching page change; the PROBLEM SET tab inside keeps its name.
4. **PDF**: no new dependency. SAVE AS PDF opens the print dialog on a print-only view of the sheet.
5. **Study sessions** (coaching):
   - A session belongs to one assigned problem or one TOPICS item. One running session per trainee at a time:
     starting a new one stops the old one.
   - **Still there?** When a session has run 4 hours, the bot DMs the trainee: "Your study session on <problem> has
     been running for 4 hours. Still on it?" with an **I'M STILL HERE** button (handled by the existing
     `/api/discord/interactions`). Pressing it keeps the session and asks again 4 hours later. No press within 1 hour:
     the session is stopped, ended at the moment the DM was sent, and flagged "auto-stopped".
   - The check runs in the existing sync cron (`/api/cron/sync`, every ~30 min), so the DM comes 4–4.5 h in and the
     stop 1–1.5 h after it. A `kv` claim per session makes each DM go out once.
   - Trainees without Discord linked (or with Discord off) get no DM: their session stops at 4 h, auto-stopped.
   - The same question also shows on the session's clock in the Arena, so they can answer there too.
   - Solving the problem (sync sets `solvedAt`) stops a running session on it.
   - Coach and managers see per problem/topic: total time, number of sessions, and a session list (start, length).
     DASHBOARD gets "time to solve by rating" (median minutes per 100-rating band).
   - Only the trainee starts/stops. The coach can't edit times.
6. **IDE timer**: a ⏱ button in the IDE header (Arena `/ide` and ide.psutacm.com, same component in both copies),
   start/stop, showing today's total for that file. Stored in localStorage only, nothing sent to a server. Not linked
   to coaching (opening an assigned problem in the IDE doesn't start a coaching session).
7. **Loading bar**: a thin amber bar under the header with the PXL sprite walking along its tip. No dependency.
   Starts on a same-site link click or form submit, finishes when the URL changes or the action returns.
8. **GitHub token**: fine-grained, Issues: write, this repo only, `GITHUB_ISSUES_TOKEN` in Vercel (you set it).

## Menu redesign (`nav-redesign`) — approved 2026-11-20
Today: desktop has 4 dropdowns (practice, learn, compete, community) + search + theme + account; phones have a
6-tab bottom bar (Home, Practice, Learn, Compete, Ranks, Me) that duplicates them.

Proposal:
- **Desktop top bar**: five sections as plain tabs that go straight to a hub page, with the dropdown on hover/click:
  PRACTICE · LEARN · **COACH** · COMPETE · COMMUNITY, then search, theme, account. The current section is underlined.
- **Phone bottom bar**: 5 tabs only — Home, Practice, Coach, Compete, **More**. "More" opens a full-height sheet
  with every other section (Learn, Community, Settings, Help, Admin), each item with its one-line hint, plus search
  at the top.
- **COACH section** items: Coaching (find a coach / coach someone), My plan (if you have a coach), one line per
  trainee (if you coach), Coaching manager (managers).
- PXL's tour, the README and every `data-tour` anchor are updated.

## Acceptance criteria

**coach-labels**: `/coach` trainee side says "MY PLAN ▶"; coach side, per trainee, "MANAGE ▶". No other text changes.

**coach-sidemenu**: `/coach/<handle>` shows its tabs as a `SideMenu` (icon, label, one-line hint): a column on the
left on wide screens, a 2-column grid above the content on phones, same as `/admin`. `?tab=` URLs unchanged.

**nav-redesign**
- Desktop and phone menus match the agreed design; COACH is visible to every signed-in member.
- Ctrl+K finds every page and every tab in the Arena by its name or hint, only the ones you can open
  (e.g. "coach" → the coaching entries; "upsolve" → GITGUD's UPSOLVE; "discord" → /admin → DISCORD for admins).
- A unit test checks that every menu item and every tab id appears in the search list.
- Every page in today's menus is still reachable in ≤ 2 taps on a 360 px wide phone.
- Tour and README updated.

**cheatsheet-export**: NOTEBOOK → CHEAT_SHEET.TXT has DOWNLOAD and SAVE AS PDF for anyone who can see the sheet.
The print view has only a title (handle, date) and the sheet, black on white, no nav or footer.

**nav-progress**: the PXL bar appears within ~100 ms of an in-site link click or form submit if the page hasn't
changed yet, and finishes when the new page renders or the action returns. No bar for hash links, external links or
new-tab clicks. With `prefers-reduced-motion`, PXL doesn't walk (the bar still shows).

**study-sessions**
- Migration adds `coach_sessions` (id, coaching_id, assignment_id null, topic_id null, started_at, ended_at null,
  check_sent_at null, auto_stopped boolean default false), cascade on the pair; additive.
- Still-there flow as in Assumption 5: DM once per 4 h stretch, I'M STILL HERE keeps it, no answer in 1 h stops it
  at the DM time; no Discord means a stop at 4 h. Tested against the fake Discord server, never the club's.
- Trainee: ▶ START SESSION / ■ STOP on each unsolved problem and each topic item; a running session shows a live clock
  and appears on NEXT.
- Coach/managers see totals, session counts and session lists; DASHBOARD shows time to solve by rating.
- Unit tests (`src/lib/*.test.ts`) for the session math: totals, when to DM, when to stop (answered, unanswered, no
  Discord), stop on solve, one running at a time.

**ide-timer**: ⏱ in both IDEs starts/stops; shows today's total for the open file; survives a reload; no network calls.

**help-github**
- /admin → FEEDBACK: OPEN AS GITHUB ISSUE on a report (bugs and ideas) creates an issue with the title, body, a
  `bug`/`idea` label and the page path, with **no name, email or handle**. The report then links to the issue and the
  button is gone (a second press can't make a duplicate).
- Without `GITHUB_ISSUES_TOKEN` the button is hidden. The token never appears in code, logs or errors shown to users.

## Commands (in `apps/arena`; `apps/ide` for its copy of the IDE timer)
`npm run lint` · `npm run typecheck` · `npm test` · `npm run db:local` then
`DATABASE_URL=postgres://postgres:postgres@localhost:5434/postgres npx drizzle-kit migrate` · `DEV_LOGIN=1 npm run dev`

## Project structure
Pages `src/app/coach/**`, nav `src/app/layout.tsx` + `src/components/nav/*`, menu `src/components/SideMenu.tsx`,
logic `src/lib/coaching.ts` / `coach-stats.ts` (sessions in a new `src/lib/coach-sessions.ts`), help `src/app/help/*`
+ `src/app/admin/sections/Feedback.tsx`, IDE `src/app/ide/Workspace.tsx` and `apps/ide/src/app/Compiler.tsx`,
schema `src/db/schema.ts` + `drizzle/`.

## Code style
Match the surrounding code: server components, server actions with zod, `SubmitButton`, uppercase pixel labels,
plain-English hints, one-line "why" comments. Example to follow: `SideMenu`/`WithSideMenu` in `app/admin/page.tsx`.

## Testing
Unit tests for new pure logic (session math) in `src/lib/*.test.ts`; the rest checked by hand on local PGlite with
`DEV_LOGIN=1` as trainee, coach, manager and a plain member, at 360 px and desktop width.

## Boundaries
- Always: one branch + PR per module (first two together), lint/typecheck/test + ponytail review before each PR.
- Ask first: the `study-sessions` and `help-github` migrations, the final menu design, any new dependency.
- Never: put member names/handles/emails in GitHub issues; commit the token; edit merged migrations.

## Open questions
1. **IDE timer**: in both IDEs (Arena `/ide` for members, ide.psutacm.com for anyone), or only the Arena's?
   Recommendation: both; it's a small component copied like `Editor.tsx`.
