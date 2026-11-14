# Coaching: task list

Spec: `apps/arena/SPEC.md`. Plan: `apps/arena/tasks/plan.md`. Run every command in `apps/arena`.
`LOCAL=DATABASE_URL=postgres://postgres:postgres@localhost:5434/postgres` below means prefix the command with it.

Every task also clears the standing bar: `npm run lint`, `npm run typecheck`, `npm test` pass; comments and UI text
match the surrounding code; every server action re-checks the caller and zod-validates.

---

## Phase 1: Foundation and roster

### Task 1: Schema, migration 0026 and the cycle check

**Description:** Add the coaching tables to `schema.ts` (see plan: Architecture decisions), generate `0026_coaching`,
and add the pure `wouldCycle` check with its tests. No UI.

**Acceptance criteria:**
- [x] All 9 tables exist with the partial unique indexes (one active coach per trainee, one pending offer per pair)
      and every `users` foreign key `on delete set null`
- [x] `_journal.json` has the 0026 entry; the migration applies on a fresh PGlite
- [x] `wouldCycle` refuses self, direct coach and grand-coach, and allows unrelated members

**Verification:**
- [x] `npm run db:local`, then `$LOCAL npx drizzle-kit migrate` succeeds
- [x] `npm test` (new cases in `coach-stats.test.ts`)

**Dependencies:** None
**Files:** `src/db/schema.ts`, `drizzle/0026_coaching.sql`, `drizzle/meta/*`, `src/lib/coach-stats.ts`, `src/lib/coach-stats.test.ts`
**Scope:** M

### Task 2: A member can volunteer to coach

**Description:** `/coach` page with GET COACHED and COACH tabs (trainee tab a placeholder for now). On COACH, a member
volunteers with a cap (1–5) and bio, edits them, or stops coaching. Add "coaching" to the nav. Export `useKeptForm`.

**Acceptance criteria:**
- [x] Hidden, banned or unlinked members are told why they can't volunteer
- [x] After volunteering the page says "waiting for approval"; leaving and volunteering again resets approval
- [x] Cap above 5 is refused unless a manager already set it higher

**Verification:**
- [x] `$LOCAL DEV_LOGIN=1 npm run dev`: volunteer, edit, stop as a dev account
- [x] `npm run typecheck`

**Dependencies:** T1
**Files:** `src/lib/coaching.ts`, `src/app/coach/page.tsx`, `src/app/coach/actions.ts`, `src/app/coach/forms.tsx`, `src/app/layout.tsx`, `src/app/training/forms.tsx`
**Scope:** M

### Task 3: A manager can approve, remove and set caps

**Description:** `/coach/manage` (head of training or admin, 404 otherwise): waiting list with approve/decline,
coach list with cap select (1–10) and remove. Each action logged.

**Acceptance criteria:**
- [x] Non-managers get 404 on the page and nothing from the actions
- [x] Approve, decline, remove and cap show up in the admin log
- [x] Removing a coach marks them left (pair/offer cleanup lands in T5–T6)

**Verification:**
- [x] Manual: admin dev account approves a volunteer, who then sees the coach view
- [x] Manual: a member hitting `/coach/manage` gets 404

**Dependencies:** T2
**Files:** `src/lib/coaching.ts`, `src/app/coach/manage/page.tsx`, `src/app/coach/actions.ts`, `src/app/coach/page.tsx`
**Scope:** S

### Checkpoint A
- [x] lint, typecheck, test pass; 0026 migrates a fresh PGlite
- [x] Volunteer → approve → leave → volunteer again works with two dev accounts
- [x] Human reviews the schema before anything merges

---

## Phase 2: Matching (the tree)

### Task 4: A member can join the pool and star coaches

**Description:** GET COACHED tab: join/leave the pool with a note, list approved coaches with open slots, star/unstar.
COACH tab: the pool, starred-me first, with rating, 30-day solves and weak topics; it leaves out yourself and
everyone above you.

**Acceptance criteria:**
- [x] A coach can also join the pool (being coached and coaching at once)
- [x] Starring someone below you in the tree is refused; leaving the pool clears stars
- [x] Hidden and banned members never appear in the pool

**Verification:**
- [x] Manual with three accounts
- [x] `npm test`

**Dependencies:** T3
**Files:** `src/lib/coaching.ts`, `src/app/coach/page.tsx`, `src/app/coach/actions.ts`, `src/app/coach/forms.tsx`
**Scope:** M

### Task 5: A coach can send offers; a member can accept or decline

**Description:** Offer form in the coach's pool view, sent offers with withdraw, offers on the trainee tab with
accept/decline. Accept runs under the coaching advisory lock: re-checks cap, the coach is still approved, and no
cycle; then starts the pair, empties the pool entry and stars, and declines other offers. Leaving/removal now ends
the coach's pairs and withdraws their offers. Add `src/lib/characterization/coaching.test.ts`.

**Acceptance criteria:**
- [x] Two concurrent accepts never give a member two coaches or a coach more than their cap
- [x] An accept that would make a loop is refused
- [x] A coach leaving ends only their coaching pairs and sends those trainees back to the pool

**Verification:**
- [x] `$LOCAL npx tsx --conditions=react-server --test --test-concurrency=1 --test-force-exit src/lib/characterization/*.test.ts`
- [x] Manual: offer → accept; the trainee tab shows "your coach"

**Dependencies:** T4
**Files:** `src/lib/coaching.ts`, `src/app/coach/page.tsx`, `src/app/coach/actions.ts`, `src/app/coach/forms.tsx`, `src/lib/characterization/coaching.test.ts`
**Scope:** M

### Task 6: Direct pairing, ending pairs, the tree view

**Description:** Managers pair two handles directly (any cap, never a loop). The coach, trainee or a manager can end a
pair; the trainee goes back to the pool. The panel shows the coaching tree (each coach with their trainees,
nested).

**Acceptance criteria:**
- [x] Direct pairing refuses loops and members who already have a coach
- [x] Ending works for each of the three roles and is logged when a manager does it
- [x] The tree shows a three-level chain correctly
- [x] Deleting a member (admin → members) ends their active pairs first, so their trainees can get a new coach

**Verification:**
- [x] Characterization tests extended (end by each role, direct pair loop)
- [x] Manual: A→B→C chain on the panel

**Dependencies:** T5
**Files:** `src/lib/coaching.ts`, `src/app/coach/manage/page.tsx`, `src/app/coach/actions.ts`, `src/app/coach/forms.tsx`, `src/app/admin/actions.ts`, `src/lib/characterization/coaching.test.ts`
**Scope:** M

### Checkpoint B
- [x] Characterization tests pass
- [x] Four accounts: A coaches B, B coaches C, C can't star or offer to A
- [x] Human review before the workspace (and PR 1 if we go phase by phase)

---

## Phase 3: The pair's workspace

### Task 7: The trainee page, access rules and the problem set

**Description:** `/coach/[handle]` with `coachingAccess` (self, coach, past coach, manager, else 404). Problem set tab:
the coach assigns by ID or link (problemset, contest, gym) with a note and Amman due date, removes (soft delete);
problems tick off from `solves`. Add `parseProblem` and assignment state/summary to `coach-stats.ts` with tests.

**Acceptance criteria:**
- [x] A stranger gets 404; only the current coach can assign or remove
- [x] Duplicates and unknown problemset IDs are refused; gym problems are accepted with a name
- [x] A problem solved before or after assigning shows as done

**Verification:**
- [x] `npm test` (parseProblem, assignment state)
- [x] Manual: assign a problemset and a gym problem, solve one on the dev account, sync, see it done

**Dependencies:** T6
**Files:** `src/lib/coaching.ts`, `src/lib/coach-stats.ts`, `src/lib/coach-stats.test.ts`, `src/app/coach/[handle]/page.tsx`, `src/app/coach/actions.ts`, `src/app/coach/forms.tsx`
**Scope:** M

### Task 8: Goals

**Description:** Goals tab: the coach sets rating, solves or custom goals with an optional due date, ticks custom
ones, deletes any. Progress from `goalProgress` (pure, tested).

**Acceptance criteria:**
- [x] Rating goal measures from the rating when it was set; solves goal counts solves since then
- [x] Only the current coach can add, tick or delete

**Verification:**
- [x] `npm test` (goalProgress)
- [x] Manual: add each kind, tick a custom one

**Dependencies:** T7
**Files:** `src/lib/coaching.ts`, `src/lib/coach-stats.ts`, `src/lib/coach-stats.test.ts`, `src/app/coach/[handle]/page.tsx`, `src/app/coach/actions.ts`
**Scope:** S

### Task 9: Private notes and a past coach's archive

**Description:** Notes tab for the coach (write, delete) and managers (read). History tab: past pairs with their sets.
A past coach sees only the pairs they coached (set, goals, their notes), read-only.

**Acceptance criteria:**
- [x] The trainee never sees notes (no tab, no data loaded)
- [x] A past coach sees their old pair, not the current pair's set, goals or notes
- [x] A deleted user's pairs still render ("deleted member")

**Verification:**
- [x] Characterization tests for access (self, coach, past coach, manager, stranger) and deleted user
- [x] Manual as each role

**Dependencies:** T7
**Files:** `src/lib/coaching.ts`, `src/app/coach/[handle]/page.tsx`, `src/app/coach/actions.ts`, `src/lib/characterization/coaching.test.ts`
**Scope:** M

### Task 10: The tracker: overview, topics and suggestions

**Description:** Overview tab (rating chart, at-a-glance numbers, solves per week, average problem rating per month,
heatmap, difficulty spread) and Topics tab (flags) using `activity` and `topics` in `coach-stats.ts`. Problem-set
tab gets suggestions from `gimme` for the 3 worst topics. Reuse `RatingChart`, `Heatmap`, `DifficultyChart`, `Meter`.

**Acceptance criteria:**
- [x] Topic flags match the spec (critical, practice, not pushed ≥300 below rating, never solved gitgud topics)
- [x] Weeks and months use Amman time
- [x] Suggestions are unsolved, in the trainee's rating to +200, and not already assigned

**Verification:**
- [x] `npm test` (topics, activity)
- [x] Manual: a dev trainee with synced solves shows sensible numbers

**Dependencies:** T7
**Files:** `src/lib/coaching.ts`, `src/lib/coach-stats.ts`, `src/lib/coach-stats.test.ts`, `src/app/coach/[handle]/page.tsx`
**Scope:** M

### Checkpoint C
- [x] A problem (including a gym one) ticks off after a sync
- [x] The trainee can't see notes; the past coach sees only their pairs; a stranger gets 404
- [x] Human review (and PR 2)

---

## Phase 4: Across semesters, profiles, Discord

### Task 11: New-semester KEEP/END

**Description:** For an active pair that started in an earlier semester, both sides see "Keep coaching together this
semester?" on `/coach` until they answer (`coaching_renewals`). END from either side ends the pair (trainee to the
pool); KEEP from both clears it. Nothing ends on its own.

**Acceptance criteria:**
- [x] The question appears only for pairs older than the current semester, and only until that person answers
- [x] Either END ends the pair; both KEEP removes the question for both
- [x] An unanswered pair stays active

**Verification:**
- [x] Characterization test: switch the current semester, answer each combination
- [x] Manual: switch semester on local PGlite and answer as both

**Dependencies:** T6
**Files:** `src/lib/coaching.ts`, `src/app/coach/page.tsx`, `src/app/coach/actions.ts`, `src/lib/characterization/coaching.test.ts`
**Scope:** S

### Task 12: COACH badge on profiles

**Description:** `/u/[handle]` shows a COACH badge with the number of trainees for approved coaches.

**Acceptance criteria:**
- [x] Shows for approved, not-left coaches only, with the right count

**Verification:**
- [x] Manual: approved coach, waiting volunteer, left coach

**Dependencies:** T6
**Files:** `src/lib/coaching.ts`, `src/app/u/[handle]/page.tsx`
**Scope:** XS

### Task 13: Discord DMs

**Description:** A `sendDm(discordId, message)` helper in `discord.ts`, and DMs for: offer received (trainee), starred
(coach), offer accepted (coach), KEEP/END waiting (both, once per semester), pair ended by the other side. Skipped
for unlinked members; failures logged and never block the action.

**Acceptance criteria:**
- [ ] Each of the five events sends exactly one DM to the right person
- [ ] No DM for unlinked members; a failed DM doesn't fail the action
- [ ] Nothing is posted to any channel

**Verification:**
- [ ] Characterization test with the fake Discord (`DISCORD_API_BASE`), like `refactor.test.ts`
- [ ] Manual against a fake server on :5999, never the club's

**Dependencies:** T5, T6, T11
**Files:** `src/lib/discord.ts`, `src/lib/coaching.ts`, `src/lib/characterization/coaching.test.ts`
**Scope:** S

### Task 14: Tour, README and the full walkthrough

**Description:** `data-tour` anchors on `/coach` and steps in `PxlTour.tsx`; README section for coaching; run the
spec's four-account walkthrough end to end.

**Acceptance criteria:**
- [ ] The tour reaches `/coach`; the README describes coaching and the manager panel
- [ ] The spec's manual walkthrough passes in full

**Verification:**
- [ ] Manual walkthrough; lint, typecheck, test, characterization tests

**Dependencies:** T1–T13
**Files:** `src/components/PxlTour.tsx`, `README.md`, `src/app/README.md`, `src/app/coach/page.tsx`
**Scope:** S

### Checkpoint D: complete
- [ ] Every acceptance criterion in SPEC.md met; success criteria 1–5 pass
- [ ] PR (branch `coaching`, `Closes #N` if there's an issue) says what was tested; merge only on "merge"
