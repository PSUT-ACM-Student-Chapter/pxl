# Tasks: Coaching problem set

Plan: `tasks/plan.md`. Spec: `SPEC-coach-problems.md`.

Every task's verification includes, in `apps/arena`:
`npm run lint && npm run typecheck && npm test`, and with `npm run db:local` running and migrated:
`DATABASE_URL=postgres://postgres:postgres@localhost:5434/postgres npx tsx --conditions=react-server --test --test-concurrency=1 --test-force-exit src/lib/characterization/coaching.test.ts`

## Task 1: Parse group links ✅
**Description:** `parseProblem` also reads `codeforces.com/group/<code>/contest/<id>/problem/<index>` and returns
`group: "<code>"` (`null` for IDs and other links). Key stays `<id>-<index>`. `parseProblemList` gets it for free.

**Acceptance criteria:**
- [x] Group links parse with and without scheme, on mirrors (`m1.`), with `?locale=en` / `#…`, index like `C2`
- [x] Every existing parse result gains `group: null`; nothing else changes
- [x] A pasted list mixing a group link, an ID and a gym link reads all three

**Verification:** `npm test` (new cases in `coach-stats.test.ts`)
**Dependencies:** none
**Files:** `src/lib/coach-stats.ts`, `src/lib/coach-stats.test.ts`
**Scope:** S

## Task 2: Store the group code and show the group ✅
**Description:** Migration adds `group_code` and `position` (nullable) to `coach_assignments`. `assign` stores the
group code (ASSIGN ALL goes through `assign`). `assignmentUrl` builds the group problem link. `SetList` uses it and,
for group problems, adds "(join group ↗)" → `https://codeforces.com/group/<code>` and the line "Join the group first,
or the problem won't open. Link your Codeforces API key so it ticks off when you solve it." ASSIGN placeholder and
ASSIGN ALL placeholder mention group links.

**Acceptance criteria:**
- [x] `assign` and `assignMany` accept group links (single, and mixed in a list) and store `groupCode`
- [x] `problemSet` returns `groupCode`; `assignmentUrl` gives group / gym / problemset links correctly (unit test)
- [x] Set shows the group link, join link and hint only for group problems

**Verification:** both test commands; migrate local PGlite; by hand: assign a group problem both ways, open both links
**Dependencies:** 1
**Files:** `src/db/schema.ts`, `drizzle/0039_coach_assignment_group_position.sql` + `drizzle/meta`, `src/lib/coaching.ts`,
`src/lib/coach-stats.ts` (+ test), `src/app/coach/[handle]/page.tsx`, `src/app/coach/forms.tsx`,
`src/lib/characterization/coaching.test.ts`
**Scope:** M (the migration is generated)

## Checkpoint A
- [x] All tests green, lint and typecheck clean
- [x] Group problem assigns via ASSIGN and ASSIGN ALL; problem and join links open the right pages

## Task 3: EDIT link, name, note, due date ✅
**Description:** Pull `assign`'s parse / problemset lookup / duplicate / name-fallback check into one helper.
`editAssignment(coach, id, { problem, name, note, dueAt })` uses it (duplicate check excludes the problem itself) and
updates key, name, rating, tags, group code, note, due. `editAssignmentAction` (zod like `assignAction`) and an
`EditAssignmentForm` behind an EDIT `<details>` in `SetList`, prefilled; empty due clears it.

**Acceptance criteria:**
- [x] Only the current coach can edit; removed problems can't be edited
- [x] Unreadable link, unknown problemset problem, and a duplicate of another problem in the set are refused
- [x] Problemset → group → problemset updates key, name, rating, tags, group code; empty name falls back; note and
      due change and clear; hints, sessions, feedback stay attached; existing assign tests still pass

**Verification:** both test commands; by hand: edit each field, trainee view updates
**Dependencies:** 2
**Files:** `src/lib/coaching.ts`, `src/app/coach/actions.ts`, `src/app/coach/forms.tsx`, `src/app/coach/[handle]/page.tsx`,
`src/lib/characterization/coaching.test.ts`
**Scope:** M

## Task 4: Hints editable after START, opened ones locked ✅
**Description:** `saveHints` updates rows by position, inserts new ones, deletes those past the new length (≤ 3).
After START it refuses a save that changes, moves or removes an opened hint, or changes a wait
before an opened hint (those decided when it unlocked). `SetList` shows `HintForm` after START
and after a solve; opened hints are read-only in the form (hidden inputs carry them). The form says a shorter wait
can unlock a hint at once.

**Acceptance criteria:**
- [x] Not started: behaves as today (old tests pass unchanged)
- [x] Started: unopened hints can be reworded, re-timed, removed, added; an opened hint's body and `openedAt` survive
      every save; changing or removing it is refused with a plain message
- [x] The two existing "started: can't change" assertions (`coaching.test.ts` ~660, ~677) are rewritten for the new rule

**Verification:** both test commands; by hand: start as trainee, open hint 1, edit hint 2 as coach
**Dependencies:** none (after 3 to keep `SetList` edits sequential)
**Files:** `src/lib/coaching.ts`, `src/app/coach/forms.tsx`, `src/app/coach/[handle]/page.tsx`,
`src/lib/characterization/coaching.test.ts`
**Scope:** M

## Checkpoint B
- [x] All tests green; only the coach can edit; trainee can still open hints

## Task 5: Reorder with ↑ / ↓ ✅
**Description:** `problemSet` sorts by `position` asc nulls first, then `assignedAt` desc. `moveAssignment(coach, id,
"up" | "down")`: in one transaction, load the pair's live problems in the same block in shown order (`for update`);
if any position is null, number them 1..n; swap with the neighbour. `moveAssignmentAction` and ↑/↓ buttons in
`SetList` (current coach only; first has no ↑, last no ↓).

**Acceptance criteria:**
- [x] Only the current coach can move; top can't go up, bottom can't go down (no-op, no error shown)
- [x] Order survives reload for trainee and coach; a newly assigned problem still lands on top
- [x] Moves stay inside a block; removing a problem doesn't break the order

**Verification:** both test commands; by hand: reorder, reload, check trainee view
**Dependencies:** 2 (migration)
**Files:** `src/lib/coaching.ts`, `src/app/coach/actions.ts`, `src/app/coach/[handle]/page.tsx`,
`src/lib/characterization/coaching.test.ts`
**Scope:** S–M

## Checkpoint C (done)
- [x] By hand on `DEV_LOGIN=1 npm run dev` with local PGlite: group assign (single + list), both links, edit every
      field, hints after START, reorder, phone width (trainee view not clicked through: it reads the same `problemSet`)
- [x] README coaching section updated if it describes the set
- [ ] Stop: the user runs `/ponytail:ponytail-review`; fix "must fix"; rerun checks; then open the PR
