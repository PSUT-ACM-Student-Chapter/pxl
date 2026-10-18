# `src/lib/__fixtures__/` — test data for the comment filter

Two "blind red-team" sets used by `moderation.test.ts`. They were written separately from the word lists
(so they test whether the filter generalises, not whether it memorised its own lists):

| File | Contents |
| --- | --- |
| `moderation-redteam.json` | English, Arabic and Franco comments with combined evasion tricks |
| `moderation-redteam-2.json` | A second round by a different author: more dialects and Unicode tricks |

Each file is `{ "offensive": [...], "clean": [...] }`, and every case is
`{ "text", "lang", "note" }` (the note says which trick it uses). Every `offensive` text must be flagged
and every `clean` text must pass, apart from the short lists of accepted misses in the test file
(too ambiguous to block automatically; the trainer's Report button covers them).

When the filter wrongly blocks or misses a real comment, add it here (or to the test's own lists), make
the test pass by editing `src/lib/moderation-words.ts`, and run `npm test`.
