# `src/app/api/` — route handlers

| Endpoint | Method | Auth | Caching | What |
| --- | --- | --- | --- | --- |
| `/api/cron/sync` | GET | `Authorization: Bearer $CRON_SECRET` | none | The scheduler entry point: `syncAll()` (light, or full with `?daily=1`), then polls unwatched duels and Mini Divs, refreshes the contest list and sweeps the last finished round for `/live`, posts rounds whose ratings came out (`newRatedRounds`), then `discordTick()` (Discord posts, the morning contest digest, round events). Called by GitHub Actions every 30 min and Vercel Cron daily. `maxDuration = 120` |
| `/api/graph/<chart>?handle=` | GET | public (hidden members 404) | `s-maxage=600` (60 when Codeforces didn't answer) | A chart as a PNG for the PXL bot's `/graph` and the profile's MORE CHARTS (kinds in `lib/graph-kinds.ts`). A member's: `rating`, `perf`, `extreme`, `speed`, `difficulty`, `scatter`, `curve`, `tags`, `activity`, `howgud` (`extreme` and `speed` make one Codeforces call). No handle: `distrib` (PSUT's rating spread). `visualrank?contest=<id>`: a round's rating change by place, PSUT marked (`s-maxage=3600`). Drawn with `plot.ts` |
| `/api/discord/interactions` | POST | Discord signature (Ed25519) | — | The PXL bot's slash commands and buttons |
| `/api/pxl` | GET / POST | member, same origin, hearts | — | Ask PXL: GET `?fileId=` returns hearts and whether PXL is locked; POST asks (`mode`: chat, explain, hint, selection) and returns the answer |
| `/api/search?q=` | GET | anyone (your files only when signed in) | — | Command palette results: `{ members, problems, files }` |
| `/api/ide/run` | POST | member, same origin, run limits | — | Runs PXL IDE code in the sandbox: `{ language, code, inputs: [{ input, expected? }] }` |
| `/api/live` | GET | public | CDN `s-maxage=3` | Data for `/live`; each call may advance the live poller by a few members (at most every ~4 s overall) |
| `/api/duels/<id>` | GET | signed in | `no-store` | Duel state for `LiveDuel.tsx`; may poll Codeforces (at most every ~6 s per duel) |
| `/api/minidiv/<id>` | GET | public (viewer-aware) | `no-store` | Mini Div state; may start/poll/finish the round (at most every ~5 s per round) |
| `/api/refresh/<handle>` | POST | same-origin | none | Refresh one member's Codeforces data when their profile is 5+ min old. Lock + 5-minute limit per member so it can't hammer Codeforces. `maxDuration = 60` |
| `/api/gifts` | GET | signed in | `no-store` | December's gift pile: the member's solves this month (Amman) as `{ active, month, gifts: [{ key, name, at }] }`; inactive outside December unless an admin asks `?preview=1` |
| `/api/contests.ics` | GET | public | CDN 15 min | iCalendar feed of upcoming Codeforces/AtCoder/Mini Div contests. `?only=codeforces|atcoder`, `?id=<cf contest>`, `?atcoder=<id>` for a single event. The landing page psutacm.com reads this feed too |

Notes:
- Ids are checked against a UUID pattern before touching the database.
- POST handlers that act with the visitor's cookie check `sameOrigin()` (`src/lib/origin.ts`), since route handlers
  don't get Next.js's built-in CSRF protection the way server actions do.
- The CSP proxy (`src/proxy.ts`) skips `/api/*`.
