# Spec: Coaching problem set: group problems, editing, order

Status: **built** on branch `coach-problems` (2026-11-23); approved 2026-11-23.
Builds on PR #56 (`fix/gymbulk`, merged: gym problems without a name default to their ID).

## Capability map

| Module id | What it does | Depends on | Schema change |
|---|---|---|---|
| `group-problems` | Codeforces **group** problem links can be assigned (one at a time and in ASSIGN ALL); the set shows the problem link plus "(join group ↗)" | — | yes (1 nullable column) |
| `edit-assignment` | The coach edits everything about an assigned problem: link/ID, name, note, due date, and hints even after START | `group-problems` (an edited link may be a group link) | no |
| `reorder-assignments` | The coach moves problems up and down in the set; everyone sees that order | — | yes (1 nullable column) |

Build order: `group-problems` → `edit-assignment` → `reorder-assignments`. **One PR** (branch `coach-problems`
from `main`), one commit per module: they touch the same few files, so one review and one deploy.

## The bug (found, not guessed)
`parseProblem` (`src/lib/coach-stats.ts:40`) only reads `problemset/problem`, `contest` and `gym` links. A group link
looks like `https://codeforces.com/group/AbC123xyz/contest/512345/problem/A`, so it returns null and the coach gets
"Paste a Codeforces problem link or ID". `assignMany` calls `parseProblemList` → `parseProblem` and then `assign`, so
**single assign and ASSIGN ALL fail the same way**: one root cause, fixed once.

A second problem hides behind it: even once parsed, the set builds links with `problemUrl(key)` (`src/lib/cf.ts:173`),
which turns contest ids ≥ 100000 into `/gym/<id>/problem/<x>`. A group contest isn't reachable there, so the group
code must be stored with the assignment.

## Objective
Coaches build a trainee's set from any Codeforces problem, including problems in Codeforces groups, fix mistakes in
what they assigned, and put the set in the order the trainee should solve it.

### `group-problems`
- `parseProblem` also reads `[http(s)://][xx.]codeforces.com/group/<code>/contest/<id>/problem/<index>` (with
  `?locale=en`, `#…` etc. like the others) and returns `group: "<code>"` (`null` for every other kind). The key stays
  `<id>-<index>`, so solves from sync still tick it off.
- New column `coach_assignments.group_code text` (nullable). `assign` stores it.
- Group problems are named like gym problems: the name the coach types, else the key (`fix/gymbulk` behaviour).
- In the problem set (`SetList`, the only place an assignment's link is built), a group problem links to `https://codeforces.com/group/<code>/contest/<id>/problem/<index>`, followed by
  **(join group ↗)** → `https://codeforces.com/group/<code>`, with the hint "Join the group first, or the problem
  won't open. Link your Codeforces API key so it ticks off when you solve it." (one line under the problem).
- ASSIGN ALL accepts group links mixed with IDs and other links; its placeholder shows one group link.

### `edit-assignment`
- Each problem in the set gets **EDIT** (current coach only), next to REMOVE: one form, prefilled, with the problem
  (ID or link), name, note and due date (Amman; empty clears it). Block and topic already change with MOVE.
- Saving runs the same checks as `assign`: readable link/ID, problemset problems must exist, no duplicate of another
  problem still in the set (the problem itself doesn't count). Changing the problem also updates its rating, tags
  and group code; an empty name falls back to the problemset name, else the key.
- What hangs off the assignment stays with it: block, topic, hints, study sessions, feedback.
- **Hints after START** (today they lock at START, `saveHints`): the HINTS form stays open after START and after a
  solve, with one rule: a hint the trainee **already opened** can't be changed or removed (they've read it, and it
  marks the solve "needed help"). The waits up to an opened hint can't change either: they decided when it unlocked, and a
  longer one would lock it again. Unopened hints can be reworded, re-timed or removed, and new ones added (still at
  most 3). Hints are updated in place instead of deleted and re-inserted, so `openedAt` is never lost. Unlock times
  still count from START, so a shorter wait can unlock a hint at once; the form says so.

### `reorder-assignments`
- New column `coach_assignments.position integer` (nullable). The set is sorted by `position` (nulls first), then
  newest first, so new problems still land on top and nothing changes for pairs that never reorder.
- Each problem gets **↑ / ↓** buttons (current coach only). The first move in a list writes positions for the whole
  list in its shown order, then swaps the two neighbours. A problem moves within the list it's shown in (its block).
- Trainee, coach and managers all see the same order (every view reads `problemSet`).

## Decisions (2026-11-23)
1. "(join group ↗)" is **always shown** for group problems (Codeforces can't tell us who's in a group).
2. The join hint also says to link their Codeforces API key, so private group solves tick off.
3. Editing is **allowed** after START or a solve; hints, sessions and feedback stay with the assignment.
4. EDIT covers **everything**: link, name, note, due date (the problem's own, separate from the block's end date),
   and hints after START, except hints the trainee already opened.
5. Reorder with **↑ / ↓ buttons**, no drag-and-drop.
6. **One PR**, one commit per module.

## Tech stack
Arena: Next.js 16 / React 19, server actions, Drizzle on Postgres, `node:test` via `tsx`. No new dependencies.

## Commands (in `apps/arena`)
```
npm run lint
npm run typecheck
npm test
npm run db:local                                                     # PGlite on :5434
DATABASE_URL=postgres://postgres:postgres@localhost:5434/postgres npx drizzle-kit migrate
npm run db:generate                                                  # after editing schema.ts; rename the file
DEV_LOGIN=1 DATABASE_URL=postgres://postgres:postgres@localhost:5434/postgres npm run dev
DATABASE_URL=postgres://postgres:postgres@localhost:5434/postgres npx tsx --conditions=react-server --test --test-concurrency=1 --test-force-exit src/lib/characterization/coaching.test.ts
```

## Project structure (what each module touches)
- `src/lib/coach-stats.ts`: `parseProblem` (group links), a `assignmentUrl(a)` helper for set links → unit tests in
  `src/lib/coach-stats.test.ts`.
- `src/lib/coaching.ts`: `assign` (group code), new `editAssignment`, new `moveAssignment`, `problemSet` (order,
  `groupCode` selected).
- `src/db/schema.ts` + one migration `drizzle/0039_coach_assignment_group_position.sql` (both nullable columns).
- `src/app/coach/actions.ts`: `editAssignmentAction`, `moveAssignmentAction` (zod-validated like the others).
- `src/app/coach/forms.tsx`: `EditAssignmentForm`; ASSIGN ALL placeholder.
- `src/app/coach/[handle]/page.tsx` (`SetList`): group link + join hint, EDIT, ↑/↓, hints after START.
- README (coaching section) if the user-facing behaviour is described there.

## Code style
Match `coaching.ts`: functions return `Result` (`{ ok } | { error }`) with plain-English messages, permission
checked first via `pairOfCoach`, one-line JSDoc saying what and why:
```ts
/** The current coach changes an assigned problem's link or name (same checks as `assign`). */
export async function editAssignment(coach: Who, assignmentId: string, input: { problem: string; name: string }): Promise<Result> {
  const [a] = await db.select({ coachingId: coachAssignments.coachingId }).from(coachAssignments).where(and(eq(coachAssignments.id, assignmentId), isNull(coachAssignments.removedAt)));
  if (!a || !(await pairOfCoach(coach, a.coachingId))) return { error: "Only their current coach can edit problems." };
  // …
}
```
`assign` and `editAssignment` share the parse/lookup/duplicate check instead of copying it.

## Testing strategy
- Unit (`coach-stats.test.ts`, run by `npm test`): group links parse (with/without scheme, `m1.` mirror, query,
  index like `C2`), the group code is kept, non-group links return `group: null`; set link and join link built right.
- Characterization (`characterization/coaching.test.ts`, local PGlite):
  - `assign` and `assignMany` accept a group link and store the group code; a group link mixed in a pasted list.
  - `editAssignment`: only the current coach; bad link, unknown problemset problem and duplicate are refused;
    changing problemset → group (and back) updates key, name, rating, tags and group code; hints stay attached.
  - `moveAssignment`: only the current coach; order survives reload; new problem still lands on top; top can't go
    up, bottom can't go down; moves stay inside a block.
- By hand on `npm run dev` with `DEV_LOGIN=1`: assign a group problem (single + ASSIGN ALL), open both links, edit
  one, reorder, check the trainee's view, on phone width too.

## Boundaries
- **Always:** lint, typecheck, `npm test` and the coaching characterization tests before the PR; additive
  migrations only; stop for your ponytail review before any PR; `Closes #N` if there's an issue.
- **Ask first:** anything beyond the two nullable columns; a new dependency (e.g. drag-and-drop); changing how
  `cf.problemUrl` builds links outside coaching (the root CLAUDE.md says to decide that on purpose).
- **Never:** touch production data or point local at it; edit merged migrations; delete removed assignments;
  push to `main`; merge without your "merge".

## Success criteria
- Pasting `https://codeforces.com/group/<code>/contest/<id>/problem/<x>` in ASSIGN or ASSIGN ALL adds it; before
  this change the same input fails (test proves both paths).
- A group problem in the set shows its working group link and "(join group ↗)" with the join hint.
- The coach can change a problem's link and name; checks match `assign`; nothing attached to it is lost.
- The coach can move problems up and down; the order is the same for trainee, coach, manager and export, and new
  problems still appear on top.
- All existing tests still pass; lint and typecheck clean.

## Out of scope
Checking group membership through Codeforces (not possible), drag-and-drop, reordering goals or blocks.

## After review (2026-11-23)
- Once the trainee opened a hint, the problem's link can't change (name, note and due still can): "needed help" is
  found through the assignment's problem.
- MOVE to another block clears the position: the problem joins that list's never-moved problems (newest first, on
  top of the moved ones).
- Coaching reads links with training's `parseProblemUrl` (`track-input.ts`), so both accept the same links; IDs like
  "1950A" are still read by coaching itself.
