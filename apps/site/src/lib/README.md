# src/lib/

Helpers for the landing page. Server-only modules import `server-only`, so the build fails if one is accidentally used in a client component.

| File | Side | What it does |
| --- | --- | --- |
| `upcoming.ts` | server-only | `upcomingContests(limit)` downloads PXL Arena's public calendar (`{ARENA_URL}/api/contests.ics`), parses the iCalendar events (`parseIcs`) and returns the next `limit` contests that haven't started. Used by the "NEXT ROUNDS" box |
| `look-fx.ts` | client | Seasonal/holiday visual & audio effects (drifting sprites, Halloween ghost, synthesized music/SFX dock), copied in sync with Arena and Reviews |

How `upcoming.ts` stays safe and cheap:

- **Cached for 1 hour** (`next: { revalidate: 3600 }`), matching the page's own `revalidate`.
- **5-second timeout**, and any error returns `[]`. The landing page must never break because the Arena is down.
- **Link allow-list:** `safeUrl` keeps a link only if it is `https://` on `codeforces.com`, `atcoder.jp` or
  `arena.psutacm.com`; otherwise the item links to the Arena's contests page. If the Arena starts publishing links
  to another site, add its host to `LINK_HOSTS`.
- Titles are cut to 120 characters, and React escapes them, so feed text can never become HTML.
- The source (`codeforces` / `atcoder` / `psut`) comes from the event UID prefix the Arena uses (`atcoder…`,
  `minidiv…`, anything else is Codeforces). If the Arena changes its UIDs, update this.
