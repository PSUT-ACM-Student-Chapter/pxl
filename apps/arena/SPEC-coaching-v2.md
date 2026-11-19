# Spec: Arena coaching v2 (training blocks, rules, hints, data)

Status: **built** (PRs #28, #30–#37, #40–#42 and phase 8's `coaching-dashboards`, 2026-11-20); approved 2026-11-18. Extends coaching v1 (`SPEC.md`, PRs #22, #24, #25,
#26), which stays as it is: nothing in v1 is rebuilt, renamed or dropped. Questions answered on 2026-11-18 are folded
in below.

## Objective

Coaching v1 lets members pair up and gives the coach a problem set, goals and private notes. v2 turns that into a
training program: the coach plans work in blocks, sets rules that check themselves after every contest, gives hints
that unlock over time and feedback the trainee can read; the trainee always sees what to do next and keeps their own
notebook; the coach gets the per-submission data and dashboards to see *why* someone is stuck; and the head of
training gets one table that shows who is stalling.

Users are v1's: **trainee**, **coach** (current coach of a pair), **past coach** (read-only on their old pairs) and
**manager** (head of training, admins).

Two bugs come first (phase 0): goal text showing up reversed on Android, and solved problems taking hours to tick.

### What we found before writing this

- **Ticks are slow because the cron is.** `arena-sync.yml` asks GitHub for every 30 minutes, but GitHub ran it only
  28 times between 2026-11-10 and 2026-11-18, every **4–8 hours**. Vercel's own cron runs once a day. Between those,
  only page views of `/` and `/leaderboard` start a light sync (`syncIfStale`, ≤ every 15 min). The tracker starts
  none, and doesn't use `ProfileRefresher`. On top of that, a member counts as "active" only if Codeforces' last-online
  time moved, which lags; otherwise they're refreshed after `STALE_AFTER_MS` (6 h). So a solve can take from minutes
  to 8+ hours to tick, depending on who happens to open the home page.
- **No user text in the Arena has `dir="auto"`** (grep finds no `dir=` or `unicode-bidi` anywhere in `src/`), and
  form input is stored as typed: invisible direction controls (U+202A–U+202E, U+2066–U+2069) are not stripped. The
  goal title is rendered inside `Meter`'s label in an LTR flex row. Phase 0 reproduces before deciding which of these
  is the cause.
- **Data that already exists**: `solves` (first AC, `submissionId`, `help`), `problem_tries` (wrong tries before the
  first AC, per problem), `rating_changes` (rated rounds), `contests` (start and length of finished rounds), and
  `live_events` (contest submissions with verdict and time, but only while /live polls and only for 60 days). None of
  them knows which contests a member took part in unrated, or each verdict: the rules and dashboards need the new
  `coach_submissions` table.

### Acceptance criteria

**Phase 0a: text direction** (`coach-text-direction`)
- Reproduced first, in Chrome DevTools' Android emulation and on a real Android phone (Gboard, and Samsung Keyboard if
  available), with Arabic, English and mixed text (Arabic with numbers or a problem ID, English with an Arabic word).
  The PR says what the cause was, with a before/after screenshot.
- Every user-written text in coaching renders in its own direction: goal titles, assignment notes, coach notes, coach
  bios, pool notes, offer messages, gym problem names typed by the coach, and every text v2 adds (block names, hints,
  feedback, trainee notes). Arabic reads right to left, English left to right, mixed text keeps its order, and the
  layout around it (badges, buttons, dates) doesn't move. Same in `ConfirmSubmit` messages and `aria-label`s that quote
  the text.
- If the repro shows stored direction controls cause it: unbalanced embedding/override/isolate controls are removed
  when text is saved (all coaching zod schemas go through one helper); text already saved is fixed on display, never
  by rewriting rows.
- A unit test pins the fix (the cleaning helper, and the shared `UserText` render with `dir="auto"`).

**Phase 0b: fresh ticks** (`coach-fresh-ticks`)
- Opening the tracker (`/coach/[handle]`) as the trainee, their coach or a manager brings that trainee up to date in
  the background (the existing `/api/refresh/[handle]` and `ProfileRefresher`), then re-renders. A problem solved on
  Codeforces shows DONE within ~15 seconds of opening the page (about 2–3 Codeforces calls).
- A **CHECK NOW** button on the problem set (trainee and their current coach only) does the same at most once a
  minute per trainee; the page says when the trainee was last synced.
- No new path to Codeforces: it's the same `refreshMember`, the same `refresh:<id>` kv lock and the same 2-second
  queue in `cf.ts`. Opening the page refreshes at most every 5 minutes (as profiles do); CHECK NOW at most every 60
  seconds. A burst of requests still makes one refresh.
- The global cron is left as it is; its real cadence is written in the README as a known limit.

**Phase 0c: who can make PXL send a DM** (`coach-dm-guard`)
- Rule (2026-11-18): a coaching DM is only ever triggered by an approved coach, a manager, or the cron. A member who
  isn't verified by someone above them can't make the bot message anyone.
- v1's "someone starred you" DM breaks that rule: any member in the pool can star (and unstar and star again, one DM
  each time). It goes. The coach still sees who starred them first on `/coach`.
- v1's other DMs stay: offers come from approved coaches; "offer accepted" and "pair ended" can only follow a coach's
  offer or a manager's pairing, at most once per pair; KEEP/END reminders come from the cron, once per semester.
- `dm()` in `coaching.ts` documents the rule, and the README's Discord list is updated.

**Phase 1: training blocks** (`coach-blocks`)
- The coach creates named blocks (≤80 chars) with Amman start and end dates, 14–28 days long, that don't overlap
  within the pair. Each shows as PAST, ACTIVE or UPCOMING. The coach can rename and re-date a block; an UPCOMING block
  can be deleted (its problems and goals go back to "no block").
- Assignments and goals can belong to a block (picked when adding, changeable later) or to none (v1 rows stay in none).
  The problem set and goals tabs group by block, active first.
- A block's report (shown on the block once it has started, final once it's past): block problems done / total; all
  solves during the block and their average rating; rating change during the block (last rating at the end minus last
  rating before the start); each compared with the same-length period just before the block.
- Adding problems: by ID or link (v1), **paste a list** (up to 30 IDs or links separated by spaces, commas or lines;
  says which were added and why any weren't), and **from their unsolved contest problems**: problems the trainee tried
  and never solved (`problem_tries` without a solve, non-gym), newest first, each with one-click ASSIGN.
- DM, new problems (to the trainee): when the coach assigns problems (any way), at most one DM per pair per Amman
  day, claimed in `kv` before sending (`coaching:assigned-dm:<pairId>:<day>`).
- DM, block report (to both): from the cron, once per block after its end date (`coaching:block-dm:<blockId>`).

**Phase 2: submissions data** (`coach-submissions`)
- While a member has an active coach, the sync stores each of their judged submissions in `coach_submissions`:
  verdict, the failing test (passed tests + 1, for a rejected verdict), participant type, seconds into the contest (only
  for contest participation) and time. Members without a coach get nothing stored.
- When a pair starts, the trainee's full history is backfilled once with **one** `user.status` call (the same call
  `importMember` makes), through the CF queue: by the tracker refresh, or by the cron for at most 2 trainees per run
  inside the sync lock and time budget. Backfill is idempotent (insert-or-skip by submission id).
- When the pair ends, rows are kept (archive) and adding stops. A new coach later backfills the gap.
- Size: about 200 bytes per row with indexes. A typical member has 1k–5k submissions (≤ 1 MB); a heavy one ~20k
  (~4 MB). 40 coached members ≈ 25 MB typical, ~160 MB worst case. Neon's free plan allows 1 GB per project (raised
  from 0.5 GB in October 2026; past the cap, writes that grow storage fail). Before phase 2 merges, the PR records the
  database's current size from the Neon console, and the README says how to check it.

**Phase 3: training rules** (`coach-rules`)
- Two rules, each switched on per pair by the coach, with their numbers:
  - **Stretch**: after each contest, solve at least `count` (default 1) problems from that contest rated at least
    `peak + offset` (default offset 100, i.e. above the peak), within `days` (default 7).
  - **Bare minimum**: every problem from that contest they submitted to during the contest and rated at most
    `peak + offset` (default 0) is solved within `days` (default 7).
- A contest counts if the trainee submitted during it as a contestant or out of competition (rated or not; virtual
  and practice don't), and it started after the rule was switched on (old contests never fail retroactively).
- Peak = the highest rating in `rating_changes` before the contest started; 800 if they were unrated.
- Solving during the contest counts. Problems without a rating yet don't count either way.
- Per contest and rule: PASS, FAIL or OPEN (window still running), listed on the tracker with the problems that
  decide it. Switching a rule off hides it; switching back on counts only contests from then.
- Computed when read, from `coach_submissions`, `solves`, `problems`, `rating_changes` and `contests`; nothing ends
  or locks on a FAIL.
- DM, rule FAIL (to the trainee): from the cron, once per pair, rule and contest
  (`coaching:rule-dm:<pairId>:<rule>:<contestId>`), naming the contest and what was missing.

**Phase 4: manager table** (`coach-manage-table`)
- `/coach/manage` gets a TRAINEES tab next to the tree: one row per active pair with trainee, coach, days since last
  solve, solves in the last 14 days, overdue assignments, rule failures (last 30 days), active block progress
  (done/total). Sortable by any column (`?sort=…`, server-rendered). Red flags: ≥7 days since a solve, 0 solves in 14
  days, any overdue, any failure.
- Works on a phone (the table scrolls inside its window, like `BoardTable`).

**Phase 5: roadmap** (`coach-roadmap`)
- The trainee's tracker opens on a **NEXT** tab: active block (name, days left, progress), overdue assignments, the
  next open assignment (earliest due, then oldest), open rule windows with what's still needed and their deadline, and
  the next upcoming block. Empty states say what to do ("no coach: join the pool", "nothing open: ask your coach").
- The coach sees the same tab (it's what the trainee sees).

**Phase 6: hints** (`coach-hints`)
- The coach adds up to 3 hints (≤1000 chars each) to an assignment, each with "unlocks N minutes after the previous
  one" (N 1–1440; the first counts from the start). The coach can edit hints until the trainee starts.
- The trainee presses START on the assignment; the page shows when each hint unlocks. A locked hint's text is never
  sent to the trainee's browser before its time (checked on the server, Amman clock from the database).
- Opening a hint is recorded. If it was opened before the trainee's first AC, that solve is marked **helped**
  (`solves.help = true`) when the sync stores it, and PROGRESS's "solo?" toggle can't set it back to solo. A hint
  opened after the problem was already solved changes nothing.
- The coach sees started / which hints were opened and when.

**Phase 6b: learning plan** (`coach-topics`, added 2026-11-19)
- The TOPICS tab becomes the pair's learning plan: a list of topics or techniques the coach writes for the trainee
  to learn ("Binary search on the answer", "Exchange arguments", …). Each item has a title (≤200 chars), an optional
  link (a blog, video or lecture; http/https only) and an optional note (≤1000 chars). The coach adds, edits,
  reorders and deletes items.
- Each item has a status: **TO LEARN**, **LEARNING** or **GOT IT**. The trainee and the current coach can both set
  any status (the coach can move LEARNING back to TO LEARN when they agree there's too much at once). The tab shows
  who changed it last and when.
- Optionally, the coach ties assigned problems to an item (a topic picker on the assign forms and a MOVE on each
  problem, like blocks); the item then shows its problems done/total, ticked by the sync. Deleting an item keeps its
  problems, tied to none.
- No Codeforces tags anywhere in the plan (they're too broad and often wrong). The automatic tag stats (critical /
  practice / not pushed) leave the tab, and PROBLEM SET's tag-based "suggestions for their weakest topics" are
  removed (2026-11-19, ahead of this phase, in the hints PR).
- The trainee, their current coach and managers see the plan; past coaches see it read-only in HISTORY with the
  rest of their pair. Empty state: "no topics yet" (coach: "add the first one").
- No DM.

**Phase 7: notebook and feedback** (`coach-notebook`)
- Trainee notes: notes on a problem (key idea, what went wrong), general notes, and one cheat sheet (a single long
  note they edit). They belong to the trainee and stay theirs across coaches. Their **current coach and managers can
  read them** (read-only); past coaches and everyone else can't.
- Coach feedback the trainee can read: on a done assignment or on the pair in general (≤2000 chars), separate from the
  private notes (which stay coach-and-manager only, unchanged).
- Each done assignment links to its accepted submission on Codeforces (`solves.submissionId`, contest or gym URL), so
  the coach can read the code there. No source is copied or scraped.
- DM, new feedback (to the trainee): at most one per pair per Amman day (`coaching:feedback-dm:<pairId>:<day>`).

**Phase 8: time frames and dashboards** (`coach-dashboards`)
- Every number on the tracker's overview takes a time frame: 7 / 30 / 90 days, since coaching started, this block, or
  custom dates (`?frame=…`), and shows the previous period of the same length next to it (+/−).
- A DASHBOARD tab where the coach builds charts from menus: **count** (submissions, solves, rejected tries, each
  verdict, average solved rating, help share) **by** (verdict, tag, rating band of 100, week, contest, minutes into the
  contest, failing test). Each chart is saved on the pair with its frame; the coach can reorder and delete them. The
  trainee and managers see the saved charts. Starts empty.

**Throughout**
- No sample or seed data in code or database; every new view has an empty state.
- Only Arena components and classes: `Window`, `Tabs`, `Meter`, badge classes, `.field`, `.chip`, `globals.css`
  tokens; light, dark and "follow device"; works at phone width.
- No new services or dependencies.

## Capability map

| Module id | Responsibility | Depends on |
|---|---|---|
| `coach-text-direction` | `UserText` render + text cleaning for every coaching text | v1 |
| `coach-fresh-ticks` | Tracker refresh on open, CHECK NOW | v1, `sync.ts` refresh path |
| `coach-dm-guard` | Only approved coaches, managers or the cron trigger DMs; star DM goes | v1 `dm()` |
| `coach-blocks` | Blocks, block report, paste a list, assign from unsolved tries | v1 pair |
| `coach-submissions` | `coach_submissions`, sync hook, backfill | `coach-fresh-ticks` (refresh path), v1 pairs |
| `coach-rules` | Rule settings, pure evaluation, per-contest results | `coach-submissions` |
| `coach-manage-table` | Red-flag table on `/coach/manage` | `coach-blocks`, `coach-rules` |
| `coach-roadmap` | The trainee's NEXT tab | `coach-blocks`, `coach-rules` |
| `coach-hints` | Hints, START timer, help marking | v1 assignments |
| `coach-topics` | The learning plan on the TOPICS tab, problems tied to items | v1 assignments |
| `coach-notebook` | Trainee notes, cheat sheet, coach feedback, submission links | v1 pair |
| `coach-dashboards` | Time frames on stats, saved charts | `coach-submissions`, `coach-blocks` |

Build order, one PR each: **0a text-direction → 0b fresh-ticks → 0c dm-guard → 1 blocks → 2 submissions → 3 rules → 4 manage-table
→ 5 roadmap → 6 hints → 6b topics → 7 notebook → 8 dashboards.** 6 and 7 depend only on v1 and can move earlier if wanted.

## New tables and columns (for approval in one go)

Each phase adds one migration (`0027_…` onward, numbered in merge order), additive only. FKs to `users` are `on delete
set null` for the coaching archive (as in v1); FKs to `coachings` match v1's child tables (pairs are never deleted, so
nothing cascades in practice). Personal data is noted.

| Phase | Migration | Change |
|---|---|---|
| 1 | `0027_coach_blocks` | **`coach_blocks`**: `id` uuid pk, `coaching_id` → coachings, `name` text, `starts_on` date, `ends_on` date, `created_at`. Index `(coaching_id, starts_on)`. |
| 1 | same | **`coach_assignments.block_id`** uuid null → coach_blocks `on delete set null`. **`coach_goals.block_id`** the same. |
| 2 | `0028_coach_submissions` | **`coach_submissions`**: `submission_id` bigint pk, `user_id` → users `on delete cascade` (Codeforces data, like `solves`), `contest_id` int, `problem_key` text, `verdict` text, `passed_tests` int, `participant_type` text, `relative_sec` int null, `at` timestamptz. Indexes `(user_id, at)`, `(user_id, contest_id)`. Backfill state in `kv` (`coaching:subs-backfill:<pairId>`), no column. |
| 3 | `0029_coach_rules` | **`coach_rules`**: `coaching_id` → coachings, `rule` text (`stretch` \| `minimum`), `count` int, `offset` int, `days` int, `on_since` timestamptz null (null = off). pk `(coaching_id, rule)`. No results table: computed on read. |
| 6 | `0031_coach_hints` | **`coach_hints`**: `id` uuid pk, `assignment_id` → coach_assignments, `position` smallint 1–3, `body` text, `after_min` int, `opened_at` timestamptz null. Unique `(assignment_id, position)`. **`coach_assignments.started_at`** timestamptz null. |
| 6b | `0032_coach_topics` | **`coach_topics`** (added 2026-11-19): `id` uuid pk, `coaching_id` → coachings, `title` text, `link` text null, `note` text null, `status` text (`todo` \| `learning` \| `done`, default `todo`), `status_by` → users `on delete set null` null, `status_at` timestamptz null, `position` int, `created_at`. Index `(coaching_id, position)`. **`coach_assignments.topic_id`** uuid null → coach_topics `on delete set null`. |
| 7 | `0033_coach_notebook` | **`trainee_notes`**: `id` uuid pk, `user_id` → users `on delete cascade` (the member's own notebook goes with their account), `kind` text (`problem` \| `general` \| `cheatsheet`), `problem_key` text null, `body` text, `created_at`, `updated_at`. Unique partial index: one cheatsheet per user. Index `(user_id, updated_at)`. |
| 7 | same | **`coach_feedback`**: `id` uuid pk, `coaching_id` → coachings, `assignment_id` null → coach_assignments, `author_id` → users `on delete set null`, `body` text, `created_at`. Index `(coaching_id, created_at)`. |
| 8 | `0034_coach_charts` | **`coach_charts`**: `id` uuid pk, `coaching_id` → coachings, `count` text, `by` text, `frame` text, `position` int, `created_at`. Values checked against fixed lists in code. |

Phases 0a, 0b, 0c, 4 and 5 change no schema. Numbers moved up by one on 2026-11-19: `0030_developer_role` (PR #38)
merged first. Approved on 2026-11-18; phase 6b's table and column approved on
2026-11-19.

## Tech stack

The Arena's, unchanged: Next.js 16 / React 19 server components and server actions, Drizzle on Postgres (PGlite
locally), zod for form input, node:test via tsx. The CF client (`cf.ts`, one 2-second queue per server instance) and
`refreshMember` are the only way to Codeforces. No new dependencies or services.

## Commands (run in `apps/arena`)

```
npm run db:local                                                     # PGlite on :5434
DATABASE_URL=postgres://postgres:postgres@localhost:5434/postgres npx drizzle-kit migrate
DEV_LOGIN=1 DATABASE_URL=postgres://postgres:postgres@localhost:5434/postgres npm run dev
npm run db:generate                                                  # after editing src/db/schema.ts
npm run lint
npm run typecheck
npm test                                                             # src/lib/*.test.ts
DATABASE_URL=postgres://postgres:postgres@localhost:5434/postgres npx tsx --conditions=react-server --test --test-concurrency=1 --test-force-exit src/lib/characterization/*.test.ts
```

## Project structure

```
src/db/schema.ts                      the tables above, next to v1's coaching tables
drizzle/0027_… – 0034_…               one per phase that changes schema, journal kept in step
src/lib/coaching.ts                   v1 DB logic; v2 adds blocks, rules settings, hints, feedback, charts here
src/lib/coach-stats.ts                v1 pure rules; v2 adds blockState, blockReport, parseProblemList,
                                      ruleResults, frameWindow, chartRows, roadmap, hintState, flags
src/lib/coach-stats.test.ts           unit tests for all of the above
src/lib/user-text.ts                  cleanText (direction controls) — shared by every coaching zod schema
src/components/UserText.tsx           <bdi>/dir="auto" wrapper for user-written text
src/lib/sync.ts                       hook: store coach_submissions for coached members; backfill step
src/lib/characterization/coaching.test.ts   v1 + v2 DB rules
src/app/coach/[handle]/page.tsx       tabs: NEXT, overview (frames), set (blocks, hints, CHECK NOW), goals, rules,
                                      topics (learning plan), notebook, notes (private), dashboard, history
src/app/coach/manage/page.tsx         TREE and TRAINEES tabs
src/app/coach/actions.ts, forms.tsx   new actions and forms, same patterns as v1
src/app/api/refresh/[handle]/route.ts CHECK NOW's shorter limit for the trainee and their coach
src/components/PxlTour.tsx, README    new tabs
```

If `coaching.ts` passes ~1200 lines, rules and charts move to `coach-rules.ts` / `coach-charts.ts` (one module per
job, as the rest of `src/lib/`).

## Code style

As v1: one module per job, a doc comment on each export that states the rule, plain-English UI text,
`{ error } | { ok }` results, every write re-checks the caller, raw `sql` takes ISO strings with `::timestamptz`, Amman
time from `scoring.ts`, no `Date.now()` in render. Rules are pure and tested without a database:

```ts
/**
 * A rule's result for one contest: OPEN until `days` after it ended, then PASS
 * or FAIL. Problems without a rating don't count either way.
 */
export function ruleResult(rule: Rule, c: ContestTaken, peak: number, now: Date): RuleResult {
  const deadline = new Date(c.endsAt.getTime() + rule.days * DAY);
  const bar = peak + rule.offset;
  const rated = c.problems.filter((p) => p.rating !== null);
  const ok = rule.rule === "stretch"
    ? rated.filter((p) => p.rating! >= bar && p.solvedAt && p.solvedAt <= deadline).length >= rule.count
    : rated.filter((p) => p.tried && p.rating! <= bar).every((p) => p.solvedAt && p.solvedAt <= deadline);
  return ok ? "pass" : now < deadline ? "open" : "fail";
}
```

## Testing strategy

Each phase: unit tests for its pure logic (`coach-stats.test.ts`), characterization tests for its DB rules (local
PGlite), and a manual walkthrough with `DEV_LOGIN=1` written in the PR.

| Phase | Unit | Characterization | Manual |
|---|---|---|---|
| 0a | `cleanText` keeps Arabic/English/mixed and strips unbalanced controls; `UserText` sets `dir="auto"` | saving a goal with U+202E stores it cleaned | Android emulation + phone: Arabic, English, mixed in every coaching text field |
| 0b | — | refresh refused within 60 s / 5 min; lock stops a burst | solve on CF, open tracker, DONE within ~15 s; CHECK NOW twice in a minute does one sync |
| 0c | — | starring a coach sends no DM; an offer still does | star/unstar against the fake Discord server: no DM |
| 1 | `blockState`, overlap check, 14–28 days, `blockReport` (with and without rating changes), `parseProblemList` | only the current coach writes blocks; deleting an upcoming block frees its items | make 3 blocks, assign into them, paste 5 IDs (one bad), assign from unsolved tries |
| 2 | submission → row (failing test, relative time null for practice) | stored only with an active coach; backfill once per pair, idempotent; rows kept after end | pair two members, see backfill, submit on CF, see the row |
| 3 | `ruleResult` for pass/fail/open, unrated problems, peak before contest, unrated trainee = 800, rule switched on after contest | settings only by current coach | switch both rules on, check a real recent contest of a test handle |
| 4 | `flags`, sort | manager only (404 otherwise) | sort each column; phone width |
| 5 | `roadmap` ordering and empty states | trainee sees only their own | trainee with/without block, rule, overdue |
| 6 | `hintState` unlock times | locked hint text never returned early; hint opened before AC → help true, solo toggle refused; opened after → unchanged | start, wait out a 1-minute hint, open it, solve, check PROGRESS |
| 6b | — | only the current coach adds/edits/deletes items; trainee and current coach set status, nobody else; deleting an item keeps its problems | add 3 items, tie a problem, solve it, trainee marks LEARNING, coach moves it back |
| 7 | — | trainee notes: owner, current coach, manager read; past coach and stranger can't; feedback visible to trainee; private notes still not | write each kind, switch coach, check access |
| 8 | `frameWindow` (each frame and its previous period), `chartRows` per count × by | charts only by current coach | build 3 charts, change frame, trainee view |

## Boundaries

- **Always**: everything v1 says (re-check the caller in every action, zod on every form, `logAdmin` for manager
  actions, lint/typecheck/tests before the PR, tour and README for new tabs); route every user-written text through
  `cleanText` on save and `UserText` on display; reach Codeforces only through `cf.ts` and `refreshMember`; keep
  `recordTries` before solves are stored.
- **Ask first**: any table or column not listed above; any Discord DM beyond the four v2 adds (a new one must also
  follow the 0c rule: triggered only by an approved coach, a manager or the cron); changing who counts as a
  manager; widening who can read trainee notes; storing submissions for members without a coach; a scheduler change
  for the global sync.
- **Never**: edit a merged migration (0026 and earlier); show a coach's private notes to the trainee; send a locked
  hint early; scrape or store source code; end, lock or punish anything automatically on a rule FAIL; delete ended
  pairs or their data; cascade-delete coaching archive rows; post coaching in public Discord channels; add seed or
  sample data; point local at production or Discord tests at the club's server.

## Success criteria

1. `npm run lint`, `npm run typecheck`, `npm test` and the coaching characterization tests pass on every phase's PR.
2. Each migration applies on a fresh local PGlite after the ones before it, and on a copy of the current schema.
3. Arabic, English and mixed goal titles render the same on Android Chrome as on desktop (screenshots in PR 0a).
4. A solve on Codeforces ticks DONE within ~15 s of opening the tracker, with no more Codeforces calls than a profile
   view.
5. The four-account walkthrough from v1 still works, plus each phase's manual check above.
6. A fresh database shows empty states everywhere: no sample blocks, rules, hints, notes or charts.

## Decided (2026-11-18)

- Managers can read trainee notes (as well as the current coach).
- Neon free plan: 1 GB per project; `coach_submissions` worst case ~160 MB fits, size checked before phase 2 merges.
- DMs only from approved coaches, managers or the cron (phase 0c).
- All four DM candidates approved: new problems (phase 1), block report (phase 1), rule FAIL (phase 3), new feedback
  (phase 7). Each is claimed in `kv` before sending, like v1's DMs, so it's never repeated; a failed DM never fails
  the action; unlinked members get nothing.

## Open questions

1. **CF queue per instance**: `cf.ts`'s 2-second queue is per server instance, so two Vercel instances can call at
   once. v2 doesn't change that and adds no parallel caller; say if you want it moved into a kv lock.
