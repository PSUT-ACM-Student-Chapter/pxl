# Coaching v2 checklist

Plan: `plan.md`. Spec: `../SPEC-coaching-v2.md`. Every task: `npm run lint`, `npm run typecheck`, `npm test`; DB
tasks also the characterization tests on local PGlite. Every phase ends with the tour/README update and the manual
walkthrough from the spec's testing table, then a ponytail review (fix its "must fix" findings), then the PR.

## PR 1 · Phase 0a · `coaching-text-direction`

- [ ] **T1: Reproduce the Android flip and find the cause**
  - Acceptance: flip reproduced (DevTools Android emulation and a real phone) with Arabic, English and mixed text;
    stored code points of the typed title inspected locally; cause written down for the PR with screenshots.
  - Verify: before screenshots + the code points.
  - Files: none (notes for the PR).
  - Status: reproduced in Android emulation (CDP, Pixel UA, 412 px): an Arabic title in an LTR row puts its period
    and English words on the wrong side, and a stored U+202E reverses the whole text. Still open: a real phone, and
    the code points of the goal that was reported.
  - Found (2026-11-18, a Redmi with Chrome and Gboard): the goal box was squeezed to ~33 px next to KIND
    (`min-w-0 flex-1` in a wrapping row), so typed text never showed and Gboard put each letter at the start:
    "Tessst" was saved as "tssseT". Fixed by `min-w-48` on the coaching forms' stretching fields.
- [x] **T2: `cleanText` on save** (done regardless: a stored U+202E reverses the whole text)
  - Acceptance: strips unbalanced U+202A–U+202E / U+2066–U+2069; keeps Arabic, English, mixed, emoji; every coaching
    text field in `actions.ts` goes through it.
  - Verify: unit tests in `user-text.test.ts`; characterization: a goal saved with U+202E is stored clean.
  - Files: `src/lib/user-text.ts`, `src/lib/user-text.test.ts`, `src/app/coach/actions.ts`,
    `src/lib/characterization/coaching.test.ts`.
- [x] **T3: `UserText` (dir="auto") wherever coaching shows user text**
  - Acceptance: goal titles (`Meter` label gets `dir="auto"`), assignment notes, coach notes, bios, pool notes, offer
    messages, gym names; `ConfirmSubmit` messages quoting them. Layout around them unchanged.
  - Verify: unit test that `UserText` renders `dir="auto"`; after screenshots on the same phone and emulation.
  - Files: `src/components/UserText.tsx`, `src/components/Meter.tsx`, `src/app/coach/page.tsx`,
    `src/app/coach/[handle]/page.tsx`, `src/app/coach/manage/page.tsx`.

## PR 2 · Phase 0b · `coaching-fresh-ticks`

- [x] **T4: CHECK NOW limit on `/api/refresh/[handle]`**
  - Acceptance: `?soon=1` uses a 60 s max age, only for the trainee and their current coach (as the spec says;
    managers, past coaches and strangers keep 5 min), via `refreshAge`. Same `refresh:<id>` lock.
  - Verify: characterization: `refreshAge` per role; a member synced 30 s ago is refused even at 60 s.
  - Files: `src/app/api/refresh/[handle]/route.ts`, `src/lib/characterization/coaching.test.ts`.
- [x] **T5: Tracker refreshes on open; CHECK NOW button; "last synced"**
  - Acceptance: tracker mounts `ProfileRefresher` when the trainee's data is >5 min old; the problem set has CHECK NOW
    (trainee and current coach) and "synced N min ago"; README notes the cron's real cadence (4–8 h).
  - Verify: manual: solve on CF, open tracker, DONE within ~15 s; CHECK NOW twice in a minute syncs once.
  - Files: `src/components/ProfileRefresher.tsx`, `src/app/coach/[handle]/page.tsx`, `src/lib/coaching.ts`
    (`memberForPage` returns `cfSyncedAt`), `README.md`.
  - Done: also fixed a busy lock reading as "up to date" (the route says `busy`, the page re-renders 6 s later).
    Local run against a real handle: the assigned problem went TO DO → DONE 6.9 s after opening (dev mode, which
    mounts twice); the refresh itself took 3.0 s.

## PR 3 · Phase 0c · `coaching-dm-guard`

- [x] **T6: Only approved coaches, managers or the cron trigger DMs**
  - Acceptance: starring sends no DM; `dm()`'s comment states the rule; README's coaching-DM list drops stars.
  - Verify: characterization (fake Discord): star → no request; offer → one DM.
  - Files: `src/lib/coaching.ts`, `README.md`, `src/lib/characterization/coaching.test.ts`.

### Checkpoint: phase 0 (after each of PR 1–3)
- [ ] lint, typecheck, unit and characterization tests pass; manual check in the PR; wait for "merge".

## PR 4 · Phase 1 · `coaching-blocks` (migration 0027)

- [x] **T7: Blocks table and rules**
  - Acceptance: `coach_blocks`, `block_id` on assignments and goals; create/rename/re-date by the current coach;
    14–28 days, no overlap; delete only UPCOMING (items fall back to no block). Pure `blockState`, `blockProblem`
    (length/overlap check) in `coach-stats.ts`.
  - Verify: unit tests; characterization: only the current coach writes, overlap refused, delete frees items;
    `drizzle-kit migrate` on fresh PGlite.
  - Files: `src/db/schema.ts`, `drizzle/0027_coach_blocks.sql` (+ journal), `src/lib/coaching.ts`,
    `src/lib/coach-stats.ts`, `src/lib/coach-stats.test.ts`.
- [x] **T8: Blocks on the tracker**
  - Acceptance: BLOCKS list with PAST/ACTIVE/UPCOMING badges and forms; block picker on assign and goal forms; set and
    goals grouped by block, active first; empty state.
  - Verify: manual with 3 blocks; phone width; dark mode.
  - Files: `src/app/coach/forms.tsx`, `src/app/coach/actions.ts`, `src/app/coach/[handle]/page.tsx`.
- [x] **T9: Block report** (shipped in the T8 commit: the report lives in the same block card)
  - Acceptance: done/total, solves and average rating during the block, rating change, each vs the same-length period
    before; final once PAST.
  - Verify: unit tests for `blockReport` (no rating history; a contest on the boundary).
  - Files: `src/lib/coach-stats.ts`, `src/lib/coach-stats.test.ts`, `src/lib/coaching.ts`,
    `src/app/coach/[handle]/page.tsx`.
- [x] **T10: Paste a list**
  - Acceptance: up to 30 IDs/links; one result line per item (added / already in set / unknown / bad input).
  - Verify: unit tests for `parseProblemList`; manual with 5 items, one bad.
  - Files: `src/lib/coach-stats.ts`, `src/lib/coach-stats.test.ts`, `src/lib/coaching.ts`, `src/app/coach/forms.tsx`,
    `src/app/coach/actions.ts`.
- [x] **T11: Assign from unsolved tries**
  - Acceptance: tried-not-solved non-gym problems, newest first (20), each with one-click ASSIGN, hidden once assigned.
  - Verify: characterization of the query; manual.
  - Files: `src/lib/coaching.ts`, `src/app/coach/[handle]/page.tsx`.

- [x] **T11a: DMs for new problems and block reports**
  - Acceptance: assigning (any way) DMs the trainee at most once per pair per Amman day; the cron DMs both sides once
    per block after it ends; both claimed in `kv` before sending; the README's DM list updated.
  - Verify: characterization against the fake Discord server: two assigns in a day → one DM; block DM once.
  - Files: `src/lib/coaching.ts`, `src/app/api/cron/sync/route.ts`, `README.md`,
    `src/lib/characterization/coaching.test.ts`.

### Checkpoint: phase 1
- [x] Tests pass; migration applies; tour and README updated; walkthrough in the PR; wait for "merge".

## PR 5 · Phase 2 · `coaching-submissions` (migration 0028)

- [x] **T12: Table and row mapping**
  - Acceptance: `coach_submissions`; pure `submissionRow` (failing test = passed + 1 for rejected verdicts,
    `relative_sec` null outside contest participation).
  - Verify: unit tests; migration on fresh PGlite.
  - Files: `src/db/schema.ts`, `drizzle/0028_coach_submissions.sql`, `src/lib/coach-stats.ts`,
    `src/lib/coach-stats.test.ts`.
  - Done: the failing test is its own helper (`failingTest`), since the table stores `passed_tests` as Codeforces
    sends it; `relative_sec` is null only for PRACTICE (virtual keeps its time, for "minutes into the contest").
- [x] **T13: Store new submissions for coached members**
  - Acceptance: `syncNewSubmissions` and `importMember` store judged submissions only when the member has an active
    coach; insert-or-skip; `recordTries` still first.
  - Verify: characterization: coached → rows; not coached → none.
  - Files: `src/lib/sync.ts`, `src/lib/coaching.ts`, `src/lib/characterization/coaching.test.ts`.
- [x] **T14: Backfill once per pair**
  - Acceptance: `kv` marker `coaching:subs-backfill:<pairId>`; done by the tracker refresh for that trainee, or the cron
    (≤2 per run, after `syncAll`, under its own kv lock and the time budget); one `user.status` call each.
  - Verify: characterization (CF stubbed): runs once, idempotent, rows kept after the pair ends.
  - Files: `src/lib/coaching.ts` (or `sync.ts`), `src/app/api/cron/sync/route.ts`,
    `src/app/api/refresh/[handle]/route.ts`, `src/lib/characterization/coaching.test.ts`.
  - Done (with T13, in `sync.ts`): the cron takes each trainee's `refresh:<id>` lock rather than one global lock, so
    the cron and a tracker refresh never fetch the same trainee at once; a failing handle is logged and retried next
    run. A verdict seen again replaces the stored one (system tests and hacks change it). Real data: DarkVoidd's 1999
    submissions map to 1999 rows (1429 practice with no time, 335 contestant, 235 virtual).
- [x] **T15: Size check**
  - Acceptance: README says how to check DB size and the 1 GB free-plan cap; PR records the current size from the Neon
    console.
  - Verify: README section reads right.
  - Files: `README.md`.
  - Done: both queries tried on local PGlite. Still needed: the production size from the Neon console, for the PR.

### Checkpoint: phase 2
- [x] Tests pass; manual backfill against a test handle; wait for "merge".

## PR 6 · Phase 3 · `coaching-rules` (migration 0029)

- [x] **T16: Rule settings**
  - Acceptance: `coach_rules`; the current coach switches Stretch / Bare minimum on/off and sets count, offset, days
    (validated ranges); `on_since` set on switch-on.
  - Verify: characterization: only the current coach; switching on again resets `on_since`.
  - Files: `src/db/schema.ts`, `drizzle/0029_coach_rules.sql`, `src/lib/coaching.ts`, `src/app/coach/actions.ts`,
    `src/app/coach/forms.tsx`.
  - Done: ranges are count 1–10, offset −500…+500 (steps of 100 in the form), days 1–30. A RULES tab already shows
    both rules in a sentence and the coach's forms, so T18 only adds the results under them. Changing the numbers of
    a rule that's on resets `on_since` too, so a contest is only judged by the numbers it was taken under.
- [x] **T17: Pure rule evaluation**
  - Acceptance: `contestsTaken` (contestant / out of competition, started after `on_since`), `peakBefore` (800 if
    unrated), `ruleResult` pass/fail/open; unrated problems ignored.
  - Verify: unit tests for every case in the spec's testing table.
  - Files: `src/lib/coach-stats.ts`, `src/lib/coach-stats.test.ts`.
  - Done: `contestsTaken` also builds each contest's problems (rating, tried live, first solve), so T18's loader only
    runs queries. A contest starting the moment the rule is switched on counts; a rating change at the contest's
    start is from a later contest. The peak never drops below 800 (a low first rating). Stretch passes as soon as
    it's met; Bare minimum only once every problem tried has a rating, so a result never flips from PASS.
- [x] **T18: RULES tab**
  - Acceptance: per contest and rule: PASS/FAIL/OPEN badge, deadline, the deciding problems; empty states (rules off,
    no contests yet).
  - Verify: manual with a test handle's recent contest; phone width.
  - Files: `src/lib/coaching.ts`, `src/app/coach/[handle]/page.tsx`.
  - Done: `ruleResults` loads one query per data kind (live submissions since the earliest rule start, their contests,
    problems, solves, rating history) and judges each rule that's on; pure `decidingProblems` and `ruleDeadline` in
    `coach-stats.ts`. Local run with tourist's real submissions (backfilled from Codeforces): 9 contests since May,
    Bare minimum PASS on each, with each problem's rating and ✓. Stretch at peak − 300 first FAILed every one (no
    problem rated above 3709); decided 2026-11-18: Stretch doesn't judge a contest where fewer than `count` problems
    reach the bar once all are rated or the window closed (NOT JUDGED; a problem nobody solved can stay unrated for
    good, e.g. 2261J). A spec change: say so in the PR.

- [x] **T18a: Rule FAIL DM**
  - Acceptance: the cron DMs the trainee once per pair, rule and contest when a result turns FAIL, naming the contest
    and what was missing; claimed in `kv`; README's DM list updated.
  - Verify: characterization with a stubbed FAIL: one DM, none on the next run.
  - Files: `src/lib/coaching.ts`, `src/app/api/cron/sync/route.ts`, `README.md`,
    `src/lib/characterization/coaching.test.ts`.
  - Done: `ruleDms()` runs `ruleResults` for each active pair with a rule on and DMs each FAIL once (never OPEN or
    NOT JUDGED), and only once the trainee was synced after the deadline (a solve in time may not be stored yet);
    Stretch says how many it needed at what bar, Bare minimum lists the unsolved problems.

### Checkpoint: phase 3
- [x] Tests pass; tour and README; wait for "merge".

## PR 7 · Phase 4 · `coaching-manage-table`

- [x] **T19: TRAINEES tab with red flags**
  - Acceptance: one row per active pair with the five numbers; `?sort=` on every column; flags per the spec; batched
    queries; table scrolls inside its window on a phone; managers only.
  - Verify: unit tests for `flags` and sort; characterization: non-manager 404; manual sort.
  - Files: `src/lib/coach-stats.ts`, `src/lib/coach-stats.test.ts`, `src/lib/coaching.ts`,
    `src/app/coach/manage/page.tsx`.
  - Done: the panel has TREE (everything it had) and TRAINEES tabs. `traineeTable` runs one query per kind of data for
    every pair (solves, assignments with their solves, blocks, which pairs have a rule on), then `ruleResults` only for
    pairs with a rule on, so FAILs match the RULES tab exactly. Sorts go worst first (handles A–Z), the default puts
    the most red flags first. Local run as a manager: tourist's row (2d ago, 8, 0, 0, 6/6, no flags); the trainee
    gets a 404.

## PR 8 · Phase 5 · `coaching-roadmap`

- [x] **T20: NEXT tab**
  - Acceptance: default tab for trainee and coach; active block, overdue, next assignment, open rule windows, next
    block; empty states.
  - Verify: unit tests for `roadmap` ordering and empty cases; manual with/without block, rule, overdue.
  - Files: `src/lib/coach-stats.ts`, `src/lib/coach-stats.test.ts`, `src/app/coach/[handle]/page.tsx`,
    `src/components/PxlTour.tsx`.
  - Done: pure `roadmap` (one test with every section, one for no due dates and empty). NEXT is the first tab for
    everyone with access to the pair (managers too), past coaches still only get HISTORY. A rule window shows how many
    Stretch problems are still needed at what bar, or the Bare minimum problems left to upsolve. Local run as the
    trainee and the coach: DP sprint "13 days left, 6/6 done", a past-due problem under OVERDUE, the earliest-due open
    one under NEXT PROBLEM, Number theory as the next block. Open rule windows only checked by the unit test (the
    local trainee's contests are all closed).

## PR 9 · Phase 6 · `coaching-hints` (migration 0031)

- [x] **T21: Coach writes hints**
  - Acceptance: `coach_hints`, `coach_assignments.started_at`; up to 3 per assignment with `after_min` 1–1440;
    editable until started.
  - Verify: characterization: only the current coach; edit refused after start.
  - Files: `src/db/schema.ts`, `drizzle/0031_coach_hints.sql`, `src/lib/coaching.ts`, `src/app/coach/actions.ts`,
    `src/app/coach/forms.tsx`.
  - Done: `saveHints` replaces an assignment's hints (blank rows left out) under a row lock on the assignment, so a
    START at the same moment can't slip between the check and the write; the coach check runs inside the transaction
    (on local PGlite a second connection waits on the first, and the save hung). `MAX_HINTS` lives in
    `coach-stats.ts` so the form can use it. The coach's set shows "Hints (n)" with the form on each unsolved problem
    not yet started, and "Started …: hints can't change now" once it is. Local run: the coach's page has the hint
    text and the form; the trainee's has neither. Saving through the form in a browser not tried (the action is
    zod plus `saveHints`, which the characterization test covers).
- [x] **T22: START, unlock and open**
  - Acceptance: trainee starts; pure `hintState` gives unlock times; locked hint text never loaded for the page; OPEN
    records `opened_at`; coach sees started/opened.
  - Verify: unit tests for `hintState`; characterization: loader returns no text for a locked hint.
  - Files: `src/lib/coach-stats.ts`, `src/lib/coach-stats.test.ts`, `src/lib/coaching.ts`,
    `src/app/coach/[handle]/page.tsx`.
  - Done: `startAssignment` (the trainee only, once, `started_at = now()` in the database), `openHint` (the trainee
    only, once unlocked by the database clock; the first time is kept). `hintsFor` now gives every hint with its unlock
    time (coach and managers); `traineeHints` blanks the text unless the hint is unlocked **and** opened, so an
    unlocked hint the trainee hasn't opened isn't in the page either (OPEN means something). START and the hints show
    on PROBLEM SET and on NEXT's overdue and next problem. Local run (DB edits for START and OPEN): before START the
    trainee's page has START and no hint text; started 2 minutes ago, OPEN on hint 1 and "unlocks …" on hint 2, still
    no text; after opening, only hint 1's text. The coach sees both texts, "unlocked, not opened", then "opened …".
    Pressing START and OPEN in a browser not tried (the actions are a uuid check plus the tested functions).
- [x] **T23: Opened hint marks the solve helped**
  - Acceptance: `recordSolves` sets `help = true` on a new solve if a hint on it was opened before; `markHelp` refuses
    false for those; opened after the solve changes nothing.
  - Verify: characterization for all three cases.
  - Files: `src/lib/sync.ts`, `src/lib/progress.ts`, `src/lib/characterization/coaching.test.ts`.
  - Done: `hintsOpened` (`progress.ts`) gives each problem's first opened hint across every pair the member was
    coached in, so a hint opened before a pair ended still counts for a solve after it. `recordSolves` stores a new
    solve with `help = true` when that time is before the AC (one query, only when there are ACs to store); solves
    already stored keep theirs. `markHelp` ignores solo and "clear" for those; PROGRESS shows them as "🆘 HELP ·
    COACH'S HINT" without the buttons. README and tour mention hints.

## PR 9b · Phase 6b · `coaching-topics` (migration 0032)

Added 2026-11-19: the TOPICS tab becomes the coach's learning plan (spec, phase 6b). No Codeforces tags.

- [x] **T23a: Plan items and status**
  - Acceptance: `coach_topics`; the current coach adds, edits, reorders, deletes items (title ≤200, http(s) link, note
    ≤1000); the trainee and the current coach set any status, recorded with who and when; nobody else writes. TOPICS
    shows the plan (empty states) instead of the tag stats (suggestions already gone); HISTORY shows a past
    pair's plan read-only.
  - Verify: characterization: coach-only edits, trainee + coach status, manager/past coach/stranger refused; manual.
  - Files: `src/db/schema.ts`, `drizzle/0032_coach_topics.sql`, `src/lib/coaching.ts`, `src/app/coach/actions.ts`,
    `src/app/coach/forms.tsx`, `src/app/coach/[handle]/page.tsx`.
  - Done: `topics`, `saveTopic`, `moveTopic` (▲/▼, renumbers the plan under the coaching lock), `deleteTopic`,
    `setTopicStatus` (one update scoped to the user's active pairs as trainee or coach) in `coaching.ts`; the list in
    `[handle]/topics.tsx`. Links must start with http(s):// (checked in `saveTopic`, so a `javascript:` link never
    reaches an `href`). The tag stats (`topics`/`TopicFlag` in `coach-stats.ts`, its unit test, `tags` in
    `trackerData`) are deleted; `weakTopics` stays for the pool. Local run (items saved through `coaching.ts`, page
    fetched as each side): the coach sees the plan with Edit/▲/▼/DELETE and ADD TOPIC; the trainee sees the three
    status buttons and "LEARNING since …, set by tourist", no edit forms. Pressing the buttons in a browser not tried.
    `coaching.ts` is now 1199 lines: the plan's split (~1200) comes due with T23b.
- [x] **T23b: Problems tied to items**
  - Acceptance: `coach_assignments.topic_id`; topic picker on the assign and paste-list forms, MOVE on each problem;
    each item shows done/total; deleting an item leaves its problems tied to none.
  - Verify: characterization: tie, solve, count; delete keeps problems; manual; tour and README.
  - Files: `src/db/schema.ts` (same migration), `src/lib/coaching.ts`, `src/app/coach/forms.tsx`,
    `src/app/coach/actions.ts`, `src/app/coach/[handle]/page.tsx`, `src/components/PxlTour.tsx`, `README.md`.
  - Done: `coach_assignments.topic_id` joins `coach_topics` in the same (unmerged) migration 0032, regenerated.
    `coaching.ts` passed ~1200 lines, so the learning plan moved to `src/lib/coach-topics.ts` (using `coaching.ts`'s
    exported `pairOfCoach`, `lockCoaching` and `inPlan`; `assign` checks the item is the pair's). `topics` counts each
    item's problems still in the set and those the trainee solved (any time, as the set does). `MoveTo` takes
    `to="topic"` for the second MOVE on each problem; the topic picker shows only while the plan has items. Fresh
    PGlite: every migration applies. Local run as the coach: PROBLEM SET has the topic picker on both forms and a
    topic MOVE on each problem; TOPICS shows "1/1 problems done" on the item a solved problem was tied to.

## PR 10 · Phase 7 · `coaching-notebook` (migration 0033)

- [x] **T24: Trainee notebook**
  - Acceptance: `trainee_notes`; problem notes, general notes, one cheat sheet; owner writes; current coach and
    managers read; NOTEBOOK tab.
  - Verify: characterization: owner/coach/manager read, past coach and stranger can't, only the owner writes.
  - Files: `src/db/schema.ts`, `drizzle/0033_coach_notebook.sql`, `src/lib/coaching.ts`, `src/app/coach/actions.ts`,
    `src/app/coach/forms.tsx`, `src/app/coach/[handle]/page.tsx`.
  - Done: the notebook lives in `src/lib/coach-notebook.ts` (`coaching.ts` is near its ~1200-line split), the tab in
    `[handle]/notebook.tsx`. `notebook(access, traineeId)` gives the notes to the member, their current coach and
    managers (null for a past coach); `saveTraineeNote` / `deleteTraineeNote` only touch the caller's own rows. A note
    is on a problem when the member names one (ID or link, `parseProblem`), else general; the cheat sheet is one row
    (partial unique index) that saving upserts. Notes ≤2000 characters, the cheat sheet ≤20000. NOTEBOOK shows for
    self, coach and managers, with or without a current pair (it's the member's, not the pair's); past coaches still
    only get HISTORY. README and tour mention it. Migration 0033 has only `trainee_notes` so far: T25 adds
    `coach_feedback` to it (unmerged, regenerated). Local run (notes saved through `coach-notebook.ts`, page fetched
    as each side): the trainee sees the cheat sheet form, ADD NOTE, the problem link and Edit/DELETE; the coach sees
    the same text read-only. Saving through the forms in a browser not tried.
- [x] **T25: Coach feedback and submission links**
  - Acceptance: `coach_feedback` on a done assignment or the pair; trainee reads it; private notes still never shown;
    done assignments link to `solves.submissionId` (contest or gym URL); new feedback DMs the trainee at most once per
    pair per Amman day.
  - Verify: characterization: trainee loader returns feedback and no notes; unit test for the submission URL.
  - Files: `src/lib/coaching.ts`, `src/lib/cf.ts` (URL helper if missing), `src/app/coach/actions.ts`,
    `src/app/coach/forms.tsx`, `src/app/coach/[handle]/page.tsx`.
  - Done: `coach_feedback` joins `trainee_notes` in the same (unmerged) migration 0033, regenerated; fresh PGlite
    applies every migration. `addFeedback`, `deleteFeedback` (current coach only) and `feedbackFor` (anyone
    `coachingAccess` lets into that pair: the trainee, the current coach, managers, a past coach on their own pair) in
    `coach-notebook.ts`, which uses `coaching.ts`'s now-exported `claimOnce` and `dm`. Feedback on a problem needs it
    solved by the trainee and still in the set. `submissionUrl` lives in `coach-stats.ts` (unit-tested; `cf.ts` is
    server-only), and `problemSet` returns the solve's `submissionId`. PROBLEM SET shows "Accepted submission ↗" and
    the feedback under each solved problem, with "Give feedback" for the coach; NOTEBOOK opens with COACH_FEEDBACK
    (all of the pair's feedback, the coach's form for general feedback); HISTORY shows each past pair's feedback on its
    problems. README (pair section and DM list) and tour updated. Local run (feedback saved through
    `coach-notebook.ts`, pages fetched as each side): both sides see both feedbacks and the 6 submission links
    (contest URLs); only the coach gets the forms and DELETE; no private note in either page. Sending from the forms
    in a browser not tried.

## PR 11 · Phase 8 · `coaching-dashboards` (migration 0034)

- [x] **T26: Time frames on the overview**
  - Acceptance: `?frame=7d|30d|90d|pair|block|custom` (+ `from`/`to`); every overview number shows the previous period
    and +/−.
  - Verify: unit tests for `frameWindow` (each frame, custom bounds, no active block).
  - Files: `src/lib/coach-stats.ts`, `src/lib/coach-stats.test.ts`, `src/app/coach/[handle]/page.tsx`.
  - Done: `frameWindow(frame, now, {pairStart, block, from, to})` gives `[from, to)` and `prevFrom` (the same length
    just before); 7/30/90 days are whole Amman days with today, custom dates are whole Amman days (both included),
    nothing ends after now; null for no pair, no active block or bad dates, and the page then shows the last 30 days
    with a note. `frameNumbers` counts solves, average solved rating, help share and rating change in a window.
    AT_A_GLANCE gets a GET form (frame, from, to) and shows the two windows' dates; Rating and "since the last solve"
    stay as of now, the four framed numbers show "before: X (+/−d)". The weekly, monthly, heatmap and difficulty
    charts keep their fixed windows. Local run (coach and trainee, tourist's 3066 solves): every frame, custom
    2025-01-01..2025-06-30, and reversed dates falling back to 30 days.
- [x] **T27: Saved charts**
  - Acceptance: `coach_charts`; the coach adds count × by × frame from fixed menus, reorders, deletes; DASHBOARD tab
    renders each with the page's `Bars`; trainee and managers read; empty state.
  - Verify: unit tests for `chartRows` per count and by; characterization: only the current coach writes; manual 3
    charts.
  - Files: `src/db/schema.ts`, `drizzle/0034_coach_charts.sql`, `src/lib/coach-stats.ts`, `src/lib/coaching.ts`,
    `src/app/coach/[handle]/page.tsx`.
  - Done: the charts live in `src/lib/coach-charts.ts` (`charts`, `chartData`, `addChart`, `moveChart`,
    `deleteChart`; current coach only, at most 12, renumbered under the coaching lock like topics), the tab in
    `[handle]/dashboard.tsx` (which now also holds `Bars`). `chartRows(count, by, {submissions, solves})` is pure in
    `coach-stats.ts`: counts are submissions, solves, rejected tries (compile errors and skipped don't count), average
    solved rating and help share (%); "each verdict" is submissions by verdict rather than a count per verdict.
    Groups: verdict and tag biggest first, the rest in order (practice/unrated last), at most 20 bars. Submissions
    get rating and tags from `problems`, solves their time into the contest and passed tests from their accepted
    submission. Saved frames are the overview's minus custom; "this block" with no active block says so. The menus'
    values are checked with zod in `actions.ts`. README and tour mention it. Local run (charts added through
    `coach-charts.ts`: solves × rating × 90 days, rejected × verdict × pair, help × week × block): the coach sees the
    three with UP/DOWN/DELETE and the form, the trainee the same charts read-only; the trainee's own add was refused.
    The form and buttons not tried in a browser.

### Checkpoint: done
- [ ] Every spec success criterion met; README and tour cover every new tab; this folder is deleted in the last PR
  (as v1 did), leaving the spec as the record.
