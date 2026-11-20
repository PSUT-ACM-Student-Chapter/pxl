# `src/lib/` — business logic

Everything the Arena *does* lives here; pages and actions only call into it. Modules marked **pure** have no
database or network access and are safe to import from client components and unit tests.

## Codeforces & data in

| Module | What |
| --- | --- |
| `cf.ts` | Thin Codeforces API client. Queues calls 2.1 s apart (Codeforces' limit), retries once on 503, signs requests with a member's own API key when they connected one. Also `problemKey` / `problemUrl` / `HANDLE_RE` |
| `discord.ts` | The PXL Discord bot: REST calls with `DISCORD_BOT_TOKEN`, creating the `#arena` / `#arena-announcements` / `#contest-announcements` channels with permissions, posting, and `discordTick()` (Daily Gud drops, first bloods, winners and duels in #arena; rounds and Mini Divs in #contest-announcements; each posted once), and `postRatedRound()` (rating changes and rank-ups in #contest-announcements), and `discordName()` (a linked member's username for their profile, asked from Discord at most daily) |
| `discord-bot.ts` | PXL's slash commands: signature check, command definitions, registration, `/link` tokens, the replies, and the pinned guide and welcome |
| `discord-play.ts` | PXL's interactive commands `/gitgud`, `/gimme`, `/duel` and their buttons (same gitgud and duel functions as the website) |
| `tag-colors.ts`, `graph-kinds.ts` | A fixed color per Codeforces topic (site and Discord charts), and the charts `/api/graph` can draw (each for a member, all of PSUT, or a round) |
| `chart-data.ts` | **Pure.** The numbers behind the TLE bot's `;plot` charts: performance (with Codeforces' new-account boosts undone), extremes, solve speed, total-solved curve, gitgud deltas, rating bands. Tested in `chart-data.test.ts` |
| `theme.ts` | Light, dark or follow-the-device colors, from the member's `pxl-theme` cookie |
| `level.ts` | Arena level from all-time GP (each level needs 100 GP more) and the next Codeforces rank, for the profile card and the home page |
| `../workflows/round-reminder.ts` | A durable workflow per contest round: sleeps until 1 hour before, then posts the reminder (`remindRound` in `discord.ts`); follows moved rounds, drops cancelled ones |
| `stalk.ts` | What someone has solved (members from the database, any other handle live from Codeforces) for `/stalk` and the bot's `/stalk` |
| `nav.ts` | The top bar's sections, the account menu and the command palette's page list, built per viewer in one place so search finds every page and tab they can open (`nav.test.ts`) |
| `search.ts` | The command palette's search: members, problems (by name, key or link) and your IDE files |
| `today.ts` | The home page's "Today" for a member: Daily Gud, gitgud, week, streak, level, open duels, next round |
| `feedback.ts` | Help: saving add-on ideas and bug reports (5 a day per member), the member's own list, the admin inbox and status/reply updates |
| `github-issues.ts` | /admin → FEEDBACK → OPEN AS GITHUB ISSUE: the issue for a report (no sender details, @mentions defused) and the GitHub call |
| `ide.ts`, `ide-runner.ts`, `ide-files.ts`, `ide-samples.ts`, `ide-diagnostics.ts` | PXL IDE: languages, templates and limits (shared with the browser); running code in the Vercel Sandbox (and a local dev runner); saved files, sharing, shared problem samples and usage stats; reading sample tests out of a pasted Codeforces page; turning compiler and runtime messages into per-line problems |
| `sync.ts` | Getting Codeforces data into the DB: light sync (one `user.info` for everyone, then new submissions only for recently-online members), daily problemset refresh, one-member refresh/import |
| `kv.ts` | The small `kv` table: `getKv` / `setKv` for settings, caches and "posted once" markers, and `tryLock` / `unlock` |
| `atcoder.ts` / `atcoder-parse.ts` | Upcoming AtCoder contests, scraped from atcoder.jp at most every 3 h (no API exists). The parser is pure and tested against `__fixtures__/atcoder-contests.html` |
| `live.ts` | `/live`: cached contest list, polling members during an official round (a few per tick, only while someone watches), post-round sweep, the PSUT feed and unofficial standings |
| `verify.ts` | Linking a handle: "submit a compile error to this problem within 10 minutes" |

## Rules & features

| Module | What |
| --- | --- |
| `scoring.ts` | **Pure.** All rules and constants: solve points, Amman calendar (weeks start Sunday), streaks, duel scoring and Elo, GIT GUD points, Daily Gud window, training ladder, below-pace math, GIT GUD trend. Tested in `scoring.test.ts` |
| `boards.ts` | Every leaderboard, season start, sleeper detection, profile data, home ticker |
| `duels.ts` | Challenge → accept (problem pick) → live polling → finish (Elo) → resign; the duel page view |
| `quests.ts` | GIT GUD quests: roll (by rating or a rating range and topic, or BY LETTER: one of the member's division + letter picks at random, e.g. a Div. 2 C or a Div. 3 E, skipping combined Div. 1 + 2 rounds), reroll, abandon, "I solved it", completion after syncs |
| `daily.ts` | Daily Gud: picks the four problems once per day, records solves, results view |
| `training.ts` | Training was retired from the site; this keeps `bestTraining` so the two training badges still count past runs |
| `semesters.ts` | Training semesters: the current one, the archive, heads of training, `canAnnounce` (admins and current heads post the site announcement), and `startSemester()` (archive the current one, carry trainers/heads over, restart the season) |
| `coaching.ts` | Coaching (see `SPEC.md`): every rule and permission check for the roster, pool, stars, offers, pairs (one advisory lock for every write that links two members, so caps and the no-loop rule can't race), the pair's blocks, set, goals, notes and training rules (the learning plan is in `coach-topics.ts`) (settings, and results loaded and judged on read), the new-semester KEEP/END question, the profile badge and the coaching DMs |
| `coach-topics.ts` | The pair's learning plan (TOPICS, `SPEC-coaching-v2.md` phase 6b): items the current coach adds, edits, reorders and deletes, each one's status (set by the trainee or the current coach), problems tied to items with their done/total. Uses `coaching.ts`'s permission helpers |
| `coach-stats.ts` | **Pure.** Coaching's numbers: the no-loop check (`wouldCycle`), reading a problem ID or link (`parseProblem`), assignment state, goal progress, activity, blocks and their reports, and the training rules (`contestsTaken`, `peakBefore`, `ruleResult`). Tested in `coach-stats.test.ts` |
| `tracks.ts`, `track-input.ts` | Training tracks (every query is for one semester): reading tracks and their posts, `canManage` (admins, the head of training, or that track's trainers), each trainer's students with their recent solves. `track-input.ts` (**pure**, tested) reads what trainers type: links (http/https only), lecture times in Amman time, handle lists |
| `practice.ts` | `;gimme` (by rating range and division, or BY LETTER picks like gitgud's), `;upsolve`, `;retry` problem pickers and the tag list |
| `tle-sheet.ts`, `sheet.ts` | The TLE Eliminators CP-31 sheet (**pure data**: 31 problems per rating, 800–1900) and the GIT GUD → TLE SHEET section: progress from `solves`, the TLE bot's `;tle` pick (at one rating or in a range) and `;tle_lb` board |
| `rating-moves.ts` | **Pure.** Codeforces ranks by rating and a round's deltas, rank-ups and rank drops. Tested in `rating-moves.test.ts` |
| `rated-rounds.ts` | Rated rounds PSUT played (`/ratings`), and `newRatedRounds()`: when a round's ratings come out, one `contest.ratingChanges` call fills in every member, then the round is posted once (`postRatedRound` in `discord.ts`) |
| `minidiv.ts` | Mini Div contests: lobby, problem pick at the start, polling, ICPC standings, finish |
| `wrapup.ts` | The weekly wrap-up numbers |
| `badge-catalog.ts` | **Pure data.** Every badge family, its tiers and display helpers |
| `badges.ts` | The badge engine: `measure()` computes each family's value per member, stores reached tiers, weekly winners, rarity |
| `gitgud.ts` | **Pure.** What the GIT GUD picker offers: topics, divisions and problem letters (BY LETTER: up to 8 division + letter picks, stored as the topic `@div2:C,div3:E`; one is rolled at random), BY RATING ranges (`ratingRange`, `ratingLabel`) and which gitguds hide their rating (`hidesRating`). Tested in `gitgud.test.ts` |
| `ical.ts` | **Pure.** Minimal iCalendar writer for `/api/contests.ics` |

## Platform

| Module | What |
| --- | --- |
| `auth.ts` | Sessions (signed cookie, checked against the DB each request), `requireUser` / `requireMember` / `requireAdmin`, `admit()` (who may sign in) |
| `google.ts` | Google OAuth with PKCE, hand-rolled |
| `crypto.ts` | HMAC signing with `APP_SECRET`, constant-time compare, AES-256-GCM for stored API keys |
| `filters.ts` | Shared query conditions: `visibleMember` (who may appear publicly), `normalProblem` (no interactive/special problems), and `atPosition` / `atRandomPosition` (BY LETTER's division + letter, for gitgud and Gimme) |
| `origin.ts` | `sameOrigin()` CSRF check for POST route handlers |
| `base-url.ts` | The site's origin for redirects and absolute links |
| `clock.ts` | `serverNow()` for client countdowns |

## Tests

`npm test` runs every `*.test.ts` here with Node's test runner (`scoring.test.ts`, `crypto.test.ts`,
`atcoder.test.ts`). Rule changes in `scoring.ts` should come with a test.

## Conventions

- Functions that can fail for a user-facing reason return `{ ok: true, … } | { ok: false, error }` with a message
  ready to show, instead of throwing.
- Anything that talks to Codeforces must tolerate it being slow or down: catch, show "Codeforces didn't answer", let
  the next sync retry.
- Work that might run on several Vercel instances at once (syncs, polling) takes a lock or uses a conditional
  `UPDATE … WHERE` so it happens once.
- Some modules import each other lazily (`await import("./badges")`) to avoid circular imports.
