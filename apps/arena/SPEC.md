# Spec: Arena coaching (a coaching tree)

Status: **built** (PRs #22, #24, #25, #26, merged by 2026-11-18). Open questions were answered on 2026-11-13 and
folded in below. What comes next is in `SPEC-coaching-v2.md`.

## Objective

Let Arena members coach each other. Any member can coach and be coached at the same time, so coaching forms a
tree: everyone has at most one coach, and a coach can have several trainees, who can coach others in turn. The
coach picks problems, sets goals and watches progress; the trainee gets a problem set and someone who notices
when they stall.

Users (all Arena members with a verified, public, unbanned Codeforces handle):
- **Trainee**: joins the pool, stars coaches they'd like, accepts one offer, works through the problem set.
- **Coach**: volunteers (cap 1–5 trainees), is approved, browses the pool, sends offers, runs each pair's
  problem set, goals and private notes.
- **Manager** (head of training for the current semester, or an admin): approves/removes coaches, raises caps
  (up to 10), pairs members directly, ends any pair, sees the whole tree. Every manager action is in the admin log.

### Acceptance criteria

The tree
- A member has at most one active coach, and may coach others while being coached.
- No cycles: a member can't coach themselves or anyone above them in their chain (their coach, their coach's coach,
  …). This is checked on starring, sending an offer, accepting it and direct pairing; the accept re-checks inside the
  transaction.
- Leaving or being removed as a coach ends only the pairs where you're the coach; your own coach is unaffected.

Roster
- A member can volunteer with a cap (1–5) and a bio (≤500 chars); they wait until a manager approves them.
- Approval lasts across semesters until the coach leaves or is removed. Volunteering again after that needs
  approving again. Approval is of the member: a cap or bio edited later goes live without a new review.
- A coach who is hidden or banned drops off the coach list (and so out of matching) without losing their sign-up.
- Leaving or removal ends the coach's pairs (trainees back to the pool), withdraws their open offers and clears the
  stars on them.

Matching
- A member can join/leave the pool with a note (≤300 chars), whether or not they coach. Leaving clears their stars
  and declines open offers. A pool entry lasts until they're paired or leave.
- A member in the pool can star any approved coach who isn't below them in the tree. A coach sees who starred them
  first, with rating, solves in the last 30 days and up to 3 weak topics. The pool a coach sees leaves out
  themselves and everyone above them.
- An approved coach with a free slot can send one pending offer per member (≤300 char message) and withdraw it.
- Accepting an offer starts the pair atomically: out of the pool, stars cleared, other pending offers declined.
  A member never has two active coaches (unique partial index). A full or departed coach's offer can't be accepted,
  and two accepts can't push a coach past their cap.
- A manager can pair any approved coach with any member who has no coach, ignoring the cap but not the no-cycle rule.

The pair
- The coach, the trainee or a manager can end a pair at any time; the trainee goes back to the pool.
- Pairs carry over when a new semester starts; nothing is ended automatically. The first time either side opens
  `/coach` in a new semester they're asked "Keep coaching together this semester?" (KEEP / END). Either side
  choosing END ends the pair; once both choose KEEP the question goes away. Unanswered, the pair just continues.
- The coach can assign Codeforces problems by ID or link (problemset, contest or gym), with a note and an Amman due
  date; duplicates are refused; removal is a soft delete. A problem counts as done once the sync stores an accepted
  submission for it, even one from before it was assigned.
- The coach can set goals: rating (target ≤4000), solves since the goal was set, or custom (ticked by hand).
- The coach can write private notes (≤2000 chars). The trainee never sees notes; managers do.
- Suggestions: per worst topic (up to 3), one unsolved problem from the trainee's rating (rounded, ≥800) to +200.

The tracker (`/coach/[handle]`)
- The trainee, their current coach and managers see it all (notes excepted for the trainee).
- A **past coach** gets read-only access to the pairs they coached: that pair's problem set, goals and their notes.
  They don't see the current pair's notes, goals or set.
- Everyone else gets a 404.
- Shows rating, activity (12 weeks, 6 months, days since last solve, help share over 90 days), topics with flags
  (critical, practice, not pushed = hardest ≤ rating − 300, never solved among the gitgud topics), the problem set
  with summary, goals and past pairs with their sets.

Discord (via the PXL bot, only to members who linked Discord with `/link`)
- DM the member when: they get an offer (trainee), someone stars them (coach; dropped in v2, phase 0c: any member can star), their offer is accepted (coach),
  the new-semester KEEP/END question is waiting (both), the other side ends the pair (both).
- Unlinked members get nothing. A failed DM never blocks or repeats the action. Coaching never posts in public
  channels.

Profiles
- An approved coach's profile (`/u/[handle]`) shows a COACH badge with how many trainees they have.

Archive
- Ended pairs, their sets, goals and notes are kept forever. Each pair records the semester it started in.
- If a member's account is deleted, pairs, sets, goals and notes stay; the deleted side shows as "deleted member"
  (foreign keys `on delete set null`, never cascade). Live state that means nothing without the member (their coach
  sign-up, pool entry, stars, offers) goes with them; their active pairs are ended first.

## Capability map

One spec, because the pieces share one `coaching.ts`; listed so tasks and PRs can name them.

| Module id | Responsibility | Depends on |
|---|---|---|
| `coach-roster` | Volunteer, approve, cap, leave/remove, profile badge | auth |
| `coach-matching` | Pool, stars, offers, direct pairing, the no-cycle rule | `coach-roster` |
| `coach-pair` | Problem set, goals, notes, ending, new-semester KEEP/END | `coach-matching` |
| `coach-tracker` | Pure stats (`coach-stats.ts`) and the trainee page, past-coach access | `coach-pair`, solves, progress-rules |
| `coach-panel` | Manager page `/coach/manage`, the tree view | all of the above |
| `coach-discord` | DMs for offers, stars, accepts, KEEP/END, ends | `coach-pair`, `discord.ts` |

Build order: roster → matching → pair → tracker → panel → discord.

## Tech stack

Existing Arena stack only, no new dependencies: Next.js 16 / React 19 server components and server actions,
Drizzle on Postgres (PGlite locally), zod for form input, node:test via tsx, the PXL bot in `src/lib/discord.ts`
(needs a small DM helper: open a DM channel with `POST /users/@me/channels`, then post).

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
src/db/schema.ts               coaches, coach_pool, coach_stars, coach_offers, coachings (+ keep/end answers),
                               coach_assignments, coach_goals, coach_notes
drizzle/0026_coaching.sql      generated from schema.ts, journal kept in step
src/lib/coaching.ts            all DB logic, the no-cycle check and permission checks
src/lib/coach-stats.ts         pure numbers (topics, activity, assignments, goals, parseProblem, cycle check on a parent map)
src/lib/coach-stats.test.ts    unit tests for the pure part
src/lib/characterization/coaching.test.ts   DB rules against local PGlite
src/app/coach/page.tsx         /coach: GET COACHED and COACH tabs, the KEEP/END question
src/app/coach/[handle]/page.tsx  the trainee tracker
src/app/coach/manage/page.tsx  manager panel with the tree
src/app/coach/actions.ts       server actions (re-check who's asking, zod-validate, log manager actions)
src/app/u/[handle]             COACH badge
src/lib/discord.ts             DM helper
```

## Code style

Follow the surrounding Arena code: one module per job, a short doc comment on each export saying the rule,
plain-English UI text, `{ error } | { ok }` results from lib functions. Every write re-checks the caller:

```ts
/** The pair, if `user` is its coach and it's still active (every coach-only write goes through this). */
export async function pairOfCoach(user: Who, pairId: string) {
  const pair = await getPair(pairId);
  return pair && !pair.endedAt && pair.coachId === user.id ? pair : null;
}
```

## Testing strategy

- **Unit (`npm test`)**: `coach-stats.test.ts` covers `parseProblem`, `topics`, `activity`, assignment state/summary,
  `goalProgress` and the cycle check (self, direct coach, grand-coach, unrelated member).
- **Characterization (local PGlite)**: one active coach per member; coach-and-trainee at once; accept is atomic and
  respects the cap under two concurrent accepts; cycle refused at accept; leaving ends only your coaching pairs;
  KEEP/END (either END ends, both KEEP clears); access for self, coach, past coach, manager, stranger; deleting a
  user keeps the archive.
- **Manual**: with `DEV_LOGIN=1`, four accounts (manager, A, B, C): A coaches B, B coaches C, C can't offer to A;
  assign a problem (one gym), solve-sync ticks it; goal; note; switch the current semester and answer KEEP/END;
  B sees notes hidden from C; a stranger gets 404. Discord DMs against the fake server
  (`DISCORD_API_BASE=http://localhost:5999`).

## Boundaries

- **Always**: re-check permissions in every server action; validate form input with zod; log manager actions with
  `logAdmin`; check for cycles on every write that links two members; run lint, typecheck, tests before the PR;
  update `PxlTour.tsx` and the README for the new pages.
- **Ask first**: schema changes after `0026` is merged; changing who counts as a manager; any new Discord message
  beyond the five above.
- **Never**: edit `0026` once it's on `main`; delete ended pairs or their data; cascade-delete pairs or what hangs off them; end
  pairs automatically; show notes to the trainee; show hidden or banned members in the pool; post coaching in public
  Discord channels; point local at production or Discord tests at the club's server.

## Success criteria

1. `npm run lint`, `npm run typecheck`, `npm test` and the coaching characterization tests pass.
2. `drizzle-kit migrate` applies `0026` on a fresh local PGlite.
3. The four-account manual walkthrough works end to end, including a three-level chain and a refused cycle.
4. Two simultaneous accepts never give a member two coaches or a coach more than their cap.
5. `/coach` is reachable from the nav and the tour; a coach's profile shows the badge.

## Open questions

None right now.
