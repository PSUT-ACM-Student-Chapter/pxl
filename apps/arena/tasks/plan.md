# Implementation plan: Arena coaching v2

Spec: `../SPEC-coaching-v2.md` (approved 2026-11-18). Checklist: `todo.md`. One PR per phase, named as below; each
phase stops at its checkpoint, opens the PR (what / why / thought process / how to check) and waits for "merge"
before the next phase builds on it.

## Overview

Eleven PRs on top of coaching v1: three fixes first (text direction, fresh ticks, who can trigger DMs), then blocks,
submissions data, rules, the manager table, the roadmap, hints, the learning plan, the notebook and dashboards. Nothing in v1 is rebuilt.

| PR | Branch | Phase | Tasks | Migration |
|---|---|---|---|---|
| 1 | `coaching-text-direction` | 0a | T1–T3 | — |
| 2 | `coaching-fresh-ticks` | 0b | T4–T5 | — |
| 3 | `coaching-dm-guard` | 0c | T6 | — |
| 4 | `coaching-blocks` | 1 | T7–T11a | 0027 |
| 5 | `coaching-submissions` | 2 | T12–T15 | 0028 |
| 6 | `coaching-rules` | 3 | T16–T18a | 0029 |
| 7 | `coaching-manage-table` | 4 | T19 | — |
| 8 | `coaching-roadmap` | 5 | T20 | — |
| 9 | `coaching-hints` | 6 | T21–T23 | 0031 |
| 9b | `coaching-topics` | 6b | T23a–T23b | 0032 |
| 10 | `coaching-notebook` | 7 | T24–T25 | 0033 |
| 11 | `coaching-dashboards` | 8 | T26–T27 | 0034 |

Migration numbers follow merge order; if another PR takes a number first, the next free one is used.

## Architecture decisions

- **Everything computed on read.** Rule results, block reports, red flags, the roadmap and charts are pure functions in
  `coach-stats.ts` over rows loaded by `coaching.ts`. No results tables, no cron jobs to keep them fresh, nothing to
  get out of step.
- **One way to Codeforces.** Fresh ticks, CHECK NOW and backfill all go through `refreshMember` / `cf.ts` and kv locks.
  The backfill is one `user.status` call per pair, never paging.
- **Text direction at both ends.** `cleanText` on save (only if the repro shows stored controls), `dir="auto"` on every
  render of user text. Old rows are never rewritten.
- **Hints never leak.** The server decides which hint texts the page may contain; locked ones aren't in the HTML or the
  RSC payload.
- **Help marking in the sync.** The help flag lives on `solves`, which only exists after the AC, so `recordSolves`
  sets `help = true` for a new solve when a hint on that problem was opened before it. `markHelp` refuses "solo" for
  those.
- **Trainee notes are the member's.** Keyed to the user, not the pair; read access = owner, current coach, managers.
- **DMs claimed before sending.** The four approved DMs follow v1's `once()`/`kv` pattern: claim the key, then send;
  a failed send is skipped, never repeated. Coach-triggered ones are capped at one per pair per Amman day.
- **Split modules if `coaching.ts` grows past ~1200 lines**: rules to `coach-rules.ts`, charts to `coach-charts.ts`.

## Dependency graph

```
0a text-direction ─┐
0b fresh-ticks ────┼─→ 2 submissions ─→ 3 rules ─┬─→ 4 manage-table
0c dm-guard        │                              └─→ 5 roadmap ←── 1 blocks
1 blocks ──────────┴──────────────────────────────────→ 8 dashboards ←── 2 submissions
6 hints, 6b topics, 7 notebook: v1 only (6b after 6, decided 2026-11-19)
```

## Risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Can't reproduce the Android flip in emulation | Med | Test on a real phone (Gboard + Samsung Keyboard); log the stored code points of a reported title from a local copy of the input, never production |
| Backfill for a heavy member is a large JSON (20k submissions) | Med | One call, same as `importMember` today; at most 2 per cron run, inside the time budget |
| Neon 1 GB cap | Med | ~160 MB worst case; record current size before phase 2 merges; README says how to check |
| Rule results shift when CF rates new problems a day later | Low | Unrated problems don't count either way; OPEN until the window ends |
| Hint text leaking through client components | High | Locked hints filtered in `coaching.ts`; characterization test reads the loader output for a locked hint |
| `coaching.ts` too big to review | Low | Split by job when it passes ~1200 lines |
| Manager table slow with many pairs | Low | Batched queries (one per data kind, `inArray`), not per pair |

## Open questions

- CF queue per instance (spec, Open questions 1).
