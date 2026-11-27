# `src/app/api/` — route handlers

| Endpoint | Method | Auth | Caching | What |
| --- | --- | --- | --- | --- |
| `/api/health` | GET | public | `no-store` | Container readiness check (`SELECT 1` against Postgres; returns `200 { ok: true }` or `503`), used by Docker and Coolify |
| `/api/cron/sync` | GET | `Authorization: Bearer $CRON_SECRET` | none | Main scheduler entry point: purges expired test accounts, `syncAll()` (light, or full with `?daily=1`), coaching backfill, abandoned duels, stale Mini Divs, due tournament slots, live contests/sweep, `newRatedRounds`, Discord names, `discordTick()`, `notifyDailyDrops()`, `runReminderAutomations()`, coaching DMs (`renewalDms`, `blockStartDms`, `blockDms`, `ruleDms`), and study `sessionChecks()`. Triggered by Coolify Scheduled Tasks on `arena-prod` (`*/30` light, `0 1 * * *` daily) or legacy `arena-sync.yml`. `maxDuration = 120` |
| `/api/cron/reminders` | GET | `Authorization: Bearer $CRON_SECRET` | none | Lightweight 5-minute scheduler (Coolify Scheduled Task `*/5 * * * *` on `arena-prod`, replacing Vercel Workflow): runs `checkRoundReminders()` (1-hour Discord contest reminders) and `processDueTournamentSlots()` |
| `/api/graph/<chart>?handle=` | GET | public (hidden members 404) | `s-maxage=600` (60 when Codeforces didn't answer) | A chart as a PNG for the PXL bot's `/graph` and the profile's MORE CHARTS (kinds in `lib/graph-kinds.ts`). A member's: `rating`, `perf`, `extreme`, `speed`, `difficulty`, `scatter`, `curve`, `tags`, `activity`, `howgud` (`extreme` and `speed` make one Codeforces call). No handle: `distrib` (PSUT's rating spread). `visualrank?contest=<id>`: a round's rating change by place, PSUT marked (`s-maxage=3600`). Drawn with `plot.ts` |
| `/api/discord/interactions` | POST | Discord signature (Ed25519) | — | The PXL bot's slash commands and buttons |
| `/api/directory` | GET | public | cached | Public member directory for client-side search (`CommandPalette` and Find a Player) |
| `/api/search?q=` | GET | anyone (your files only when signed in) | — | Command palette results: `{ members, problems, files }` |
| `/api/ide/run` | POST | member, same origin, run limits | — | Runs PXL IDE code on the self-hosted **Piston** runner (`IDE_RUNNER_URL`): `{ language, code, inputs: [{ input, expected? }] }` |
| `/api/ide/public-run` | POST / OPTIONS | CORS (`PUBLIC_IDE_ORIGINS`), per-network & global hourly limits | — | Public Piston runner endpoint for standalone `ide.psutacm.com`; logs anonymous daily HMAC in `public_runs`. `maxDuration = 60` |
| `/api/notifications/unsubscribe` | GET / POST | HMAC-signed token | none | Per-category email unsubscribe: `GET` shows confirmation form; `POST` handles RFC 8058 one-click JSON or browser form |
| `/api/live` | GET | public | `s-maxage=3` | Data for `/live`; each call may advance the live poller by a few members (at most every ~4 s overall) |
| `/api/duels/<id>` | GET | signed in | `no-store` | Duel state for `LiveDuel.tsx`; may poll Codeforces (at most every ~6 s per duel) |
| `/api/minidiv/<id>` | GET | public (viewer-aware) | `no-store` | Mini Div state; may start/poll/finish the round (at most every ~5 s per round) |
| `/api/tournaments/<id>` | GET | public (viewer-aware) | `no-store` | Tournament bracket & match state polled by `LiveBracket.tsx` |
| `/api/refresh/<handle>` | POST | same-origin | none | Refresh one member's Codeforces data when their profile is 5+ min old. Lock + 5-minute limit per member so it can't hammer Codeforces. `maxDuration = 60` |
| `/api/gifts` | GET | signed in | `no-store` | December's gift pile: the member's solves this month (Amman) as `{ active, month, gifts: [{ key, name, at }] }`; inactive outside December unless an admin asks `?preview=1` |
| `/api/contests.ics` | GET | public | 15 min | iCalendar feed of upcoming Codeforces/AtCoder/Mini Div contests. `?only=codeforces\|atcoder`, `?id=<cf contest>`, `?atcoder=<id>` for a single event. The landing page psutacm.com reads this feed too |

Notes:
- Ids are checked against a UUID pattern before touching the database.
- POST handlers that act with the visitor's cookie check `sameOrigin()` (`src/lib/origin.ts`), since route handlers
  don't get Next.js's built-in CSRF protection the way server actions do.
- The CSP proxy (`src/proxy.ts`) skips `/api/*`.
