# Implementation Plan: Arena coaching (a coaching tree)

Spec: `apps/arena/SPEC.md`. Task checklist: `apps/arena/tasks/todo.md`.

## Overview

Members coach each other in a tree (one coach each, several trainees, no loops). We build it in thin vertical
slices: each task leaves `/coach` working end to end for one more thing a member can do. One migration up front,
then roster → matching → the pair's workspace → the tracker → semester carry-over, profile badge and Discord.

## Architecture decisions

- **One migration (`0026_coaching`) in Task 1**, not one per slice. Migrations must land in order and stay additive;
  one reviewed schema is less risk than six small ones. Tables:
  - `coaches` (user_id PK, capacity, bio, approved_at/by, left_at): no semester, since approval lasts until they
    leave.
  - `coach_pool` (user_id PK, note, joined_at), `coach_stars` (trainee_id, coach_id), `coach_offers` (pending
    offers: unique partial index on (coach, trainee) where pending).
  - `coachings` (id, coach_id, trainee_id, started_semester_id, started_at, ended_at, ended_by): unique partial
    index on trainee_id where ended_at is null, so a member has at most one active coach.
  - `coaching_renewals` (coaching_id, semester_id, user_id, answer keep|end) for the new-semester question.
  - `coach_assignments`, `coach_goals`, `coach_notes` hang off `coachings` (cascade from the pair only).
  - Every foreign key to `users` is `on delete set null` (nullable columns), never cascade (spec: archive).
- **Every write that links two members** (star, offer, accept, direct pair) runs in a transaction that first takes
  one `pg_advisory_xact_lock` for coaching. Volume is tiny, so serialising them is free, and it makes both the cap
  check and the no-cycle check race-free (two people accepting at once, or A→B and B→A at once).
- **The no-cycle rule is a pure function** in `coach-stats.ts`: `wouldCycle(coachOf: Map<trainee, coach>, coach,
  trainee)` walks up from the coach. The lib loads the active edges (one small query) and calls it. Unit-tested.
- **All DB logic in `src/lib/coaching.ts`, all pure numbers in `src/lib/coach-stats.ts`**, and pages and actions under
  `src/app/coach/`, like the rest of the Arena. Actions re-check the caller and zod-validate; manager actions call
  `logAdmin`.
- **Forms reuse the existing pattern**: `useKeptForm` is private in `src/app/training/forms.tsx`. Task 2 exports it
  rather than copying it.
- **Discord DMs are a new helper in `discord.ts`** (`POST /users/@me/channels`, then post), fire-and-forget and logged
  on failure. Members without `discord_id` are skipped.

## Dependency graph

```
T1 schema + migration + wouldCycle
 ├── T2 volunteer, /coach shell, nav
 │    └── T3 manager panel: approve/remove/cap
 │         └── T4 pool + stars
 │              └── T5 offers + atomic accept
 │                   └── T6 direct pairing, ending pairs, tree view
 │                        ├── T7 trainee page + access + problem set
 │                        │    ├── T8 goals
 │                        │    ├── T9 notes + past-coach archive
 │                        │    └── T10 tracker overview, topics, suggestions
 │                        ├── T11 new-semester KEEP/END
 │                        ├── T12 profile COACH badge
 │                        └── T13 Discord DMs (after T5, T6, T11)
 └──────────────────────────── T14 tour, README, full walkthrough
```

## Task list

### Phase 1: Foundation and roster
- [x] T1: Schema, migration 0026 and the cycle check
- [x] T2: A member can volunteer to coach (/coach shell, nav link)
- [x] T3: A manager can approve, remove and set caps (/coach/manage)

### Checkpoint A (after T1–T3)
- [ ] lint, typecheck, test pass; 0026 migrates a fresh PGlite
- [ ] Volunteer → approve → leave → volunteer again (needs approving) works with two dev accounts

### Phase 2: Matching (the tree)
- [x] T4: A member can join the pool and star coaches
- [x] T5: A coach can send offers; a member can accept or decline
- [x] T6: A manager can pair directly; anyone in a pair can end it; the panel shows the tree

### Checkpoint B (after T4–T6)
- [x] Characterization tests for matching pass (one coach, cap, cycles, concurrent accepts, leaving)
- [ ] Four accounts: A coaches B, B coaches C, C can't star/offer A; ending sends the trainee to the pool
- [ ] Human review before the workspace

### Phase 3: The pair's workspace
- [ ] T7: The trainee page with access rules and the problem set
- [ ] T8: Goals
- [ ] T9: Private notes and a past coach's read-only archive
- [ ] T10: The tracker: overview, topics and suggestions

### Checkpoint C (after T7–T10)
- [ ] Assigned problem (including a gym one) ticks off after a sync
- [ ] Trainee can't see notes; past coach sees only their pairs; a stranger gets 404

### Phase 4: Across semesters, profiles, Discord
- [ ] T11: New-semester KEEP/END question
- [ ] T12: COACH badge on profiles
- [ ] T13: Discord DMs
- [ ] T14: Tour, README and the full walkthrough; delete `tasks/` (SPEC.md stays as the record)

### Checkpoint D: complete
- [ ] Every acceptance criterion in SPEC.md met
- [ ] Spec success criteria 1–5 pass
- [ ] PR opened with what was tested; merge only on "merge"

## Risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Concurrent accepts break the cap or create a loop | High | One advisory lock per linking transaction; characterization test fires two accepts at once |
| Schema needs changing after 0026 is on `main` | Med | Schema reviewed at Checkpoint A, before any PR merges; fix forward with 0027 if needed |
| Next 16 APIs differ from what we expect | Med | Read `node_modules/next/dist/docs/` before T2 (AGENTS.md); copy patterns from `/training` and `/shop` |
| Discord DMs fail (member shares no server with the bot, DMs closed) | Low | Fire-and-forget, logged; never blocks the action; tested against the fake Discord server |
| Gym solves not stored by sync for some members | Low | Verified in T7 with a real gym submission locally; spec says gym assignments tick off |
| Switching the current semester locally to test KEEP/END | Low | Use the existing semester admin tools on local PGlite only |

## Open questions

- **How many PRs?** I recommend one PR per phase (4 PRs), so each merge deploys something working and reviewable.
  The alternative is one PR at the end, which gives one big review.
