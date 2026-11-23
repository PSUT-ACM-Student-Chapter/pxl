# Implementation Plan: Coaching problem set (group problems, editing, order)

Spec: `SPEC-coach-problems.md`. Tasks: `tasks/todo.md`. Branch `coach-problems` from `main`, one PR, one commit per task.

## Overview
Group problem links fail to parse in both ASSIGN and ASSIGN ALL (one root cause, `parseProblem`). Fix that and store the
group code so the set links to the group and shows "(join group ↗)". Then let the coach edit everything about an
assigned problem (link, name, note, due date, hints after START except opened ones) and move problems up and down.

## Architecture decisions
- **One migration, two nullable columns** on `coach_assignments`: `group_code text`, `position integer`. Additive, safe
  while old code is live; no backfill (null group = not a group; null position = never reordered).
- **Group links live in coaching only.** A new `assignmentUrl({ problemKey, groupCode })` in `coach-stats.ts` builds the
  group link and falls back to `cf.problemUrl`. `cf.problemUrl` and its other callers don't change (root CLAUDE.md:
  unifying link builders is a deliberate decision).
- **`assign` and `editAssignment` share one check** (parse, problemset lookup, duplicate in the set excluding itself,
  name fallback) instead of copying it.
- **Order:** `problemSet` sorts by `position` asc nulls first, then `assignedAt` desc, so new problems land on top. The
  first move in a list numbers the whole list in its shown order, then swaps two neighbours, all in one transaction.
  A list = the pair's set filtered to the same `blockId` (that's how the page groups it).
- **Hints after START:** `saveHints` stops deleting and re-inserting. It updates rows by position, inserts new
  positions, deletes positions past the new length. After START, every opened hint must come back at the same
  position with the same body and minutes, or the save is refused. `openedAt` is never touched, so "needed help"
  stays true. The form shows opened hints read-only (sent as hidden inputs).
- **UI:** ↑/↓ and EDIT are plain server-action forms next to MOVE/REMOVE in `SetList`, like the existing ones. No new
  dependency.

## Dependency graph
```
migration (group_code, position)
   ├── 1 parse group links ── 2 store + show group ── 3 edit problem (link can be a group link)
   ├── 4 hints after START (independent of 1–3, same files)
   └── 5 reorder
```

## Task list (details in `tasks/todo.md`)
### Phase 1: Group problems (the bug)
- [x] 1. Parse group links (unit tests)
- [x] 2. Store the group code, show group link + join hint (migration lands here, both columns)
### Checkpoint A: a group problem assigns via ASSIGN and ASSIGN ALL; links open; all tests green
### Phase 2: Editing
- [x] 3. EDIT link, name, note, due date
- [x] 4. Hints editable after START, opened ones locked
### Checkpoint B: edits work for coach only; existing hint tests updated on purpose; all green
### Phase 3: Order
- [ ] 5. ↑/↓ reorder
### Checkpoint C: by-hand run on local PGlite; stop for the user's `/ponytail:ponytail-review`; then PR

## Risks and mitigations
| Risk | Impact | Mitigation |
|---|---|---|
| Refactoring `assign`'s checks breaks assigning | High | Existing assign/assignMany characterization tests run before and after task 3 |
| Hint rewrite loses `openedAt` / "needed help" | High | Update in place, never delete an opened hint; test that body and `openedAt` survive |
| Private group solves don't tick off without an API key | Med | Hint text tells the trainee to link their key (decision 2) |
| Positions drift when problems are removed or moved between blocks | Low | Gaps are fine (sort only); the first move in a list renumbers it |
| Swap race (two clicks) | Low | Move runs in one transaction with the pair's rows locked `for update` |

## Open questions
None. All six decisions answered 2026-11-23; opened hints stay locked.
