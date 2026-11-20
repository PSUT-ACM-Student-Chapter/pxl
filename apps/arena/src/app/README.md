# `src/app/` — pages, actions and routes

Next.js App Router: a folder is a URL segment, `page.tsx` renders it, `[param]` is a dynamic segment.
Pages are Server Components that load data from `src/lib` and render. Interactive parts are client components
next to the page (`LiveDuel.tsx`, `MinidivRoom.tsx`, `LiveTerminal.tsx`, forms) or in `src/components`.

## Route map

| URL | File | Sign-in | What |
| --- | --- | --- | --- |
| `/` | `page.tsx`, `_home/` | optional | Home. Members get "Today" (`_home/TodayRetro.tsx`: Daily Gud, gitgud, week, duels, next round, streak); others get the welcome. Both end with the solve ticker and badge unlocks. Triggers a background sync if data is 15+ min old |
| `/leaderboard` | `leaderboard/page.tsx` | optional | Four scoreboards (`?view=gp|rating|streak|duel`, GIT GUD points with `?period=day|week|month|all`, `?scope=batch:<year>`), then everyone not on the board yet; old `?board=` links redirect |
| `/u` | `u/page.tsx` | required | FIND A PLAYER: search members by Codeforces handle, name or Discord username (`findPlayers` in `lib/search.ts`; Discord names from the cache the sync fills, `warmDiscordNames`) |
| `/u/<handle>` | `u/[handle]/page.tsx` | optional | Member profile (signed-in viewers also see the member's Discord username and a MESSAGE link, if they linked Discord), ending with MORE CHARTS (the `/api/graph` pictures, each loaded when opened); `actions.ts` pins badges. Refreshes stale data via `/api/refresh` |
| `/gitgud` | `gitgud/page.tsx` | required | Sections gitgud, Gimme, Upsolve (contest leftovers, then tried-but-unsolved; `practice-tabs.tsx`) and TLE Sheet (the CP-31 sheet with progress, "pick one for me" and the sheet board; `sheet-tab.tsx`, `?r=<rating>`) in a `SideMenu` with YOUR STATS under it; `?tab=` picks the section, and old `?tab=daily/store/training/retry` links redirect |
| `/daily` | `daily/page.tsx` | optional | Today's Daily Gud to play, then the calendar (each day shows its four first bloods); `?month=YYYY-MM` picks the month, `?day=YYYY-MM-DD` opens that day's full results in a dialog |
| `/gifts` | `gifts/page.tsx` | member | December's gift pile (`GiftPile`): every problem you solved this month, piled up; new ones fall in. Outside December it says so (admins: `?gifts=preview`). Linked from ▶ play in December |
| `/training` | `training/page.tsx` | required | One semester's training (`?semester=<slug>`, current by default; past semesters are the read-only archive, picked from the SEMESTERS bar): the head of training and the three tracks (Beginner, Intermediate, Skillful): description, trainers, counts; members see YOUR TRACK on theirs |
| `/coach` | `coach/page.tsx` | required | Coaching (see `SPEC.md`): the new-semester KEEP/END question when one is waiting, then GET COACHED (join the pool, star coaches, accept or decline offers, your coach) and COACH (volunteer, cap and bio, your trainees, the pool with offers) tabs (`?tab=`) |
| `/coach/<handle>` | `coach/[handle]/page.tsx` | the member, their coach, their past coaches (their own pairs only, read-only), managers; 404 for anyone else | The pair's workspace and tracker: next (opens here: the running study session, the active block, overdue and next problems, open rule windows, the next block), overview, topics (the coach's learning plan, with problems tied to its items; trainee and coach set each item's status), problem set (with blocks, unsolved tries, and hints: START, OPEN; the trainee's START SESSION / STOP on unsolved problems and topic items, with a live clock everyone sees; the coach and managers also get each problem's and topic item's study time and sessions), goals, rules (their settings and per-contest results), notes (never the trainee) and history (`?tab=`), in a `SideMenu` grouped TRAINING / PROGRESS / NOTES |
| `/coach/manage` | `coach/manage/page.tsx` | current heads of training, admins | Coaching panel: approve or decline volunteers, set caps (up to 10), remove coaches, pair members directly, end pairs and the coaching tree; logged. `?tab=trainees`: every active pair's numbers with red flags, `?sort=` by any column |
| `/training/announce` | `training/announce/page.tsx` | current heads of training, admins | The site-wide announcement banner (same form as /admin → ANNOUNCEMENT) |
| `/training/<track>` | `training/[track]/page.tsx` | required | A track in a semester (`?semester=`): its announcements, then a LECTURES / RESOURCES switch (`TrackTabs.tsx`; instant, `?tab=resources` in the address). Lectures are one-line rows (`LectureRow` in `Item.tsx`) opening their page; both lists have a search box (`SearchSections.tsx`). `TrackHeader.tsx` is the top (name, level, trainers, archive note) |
| `/training/<track>/resources` | `training/[track]/resources/page.tsx` | — | Old URL: redirects to the track's RESOURCES tab |
| `/training/<track>/lecture/<id>` | `training/[track]/lecture/[id]/page.tsx` | required | One lecture: ← BACK to the track, its number, notes and every link, ✎ EDIT for its trainers. The Discord lecture post links here |
| `/training/<track>/manage` | `training/[track]/manage/page.tsx` | that track's trainers, the head of training, admins | The trainer panel: post/edit/delete lectures, resources and announcements (`forms.tsx`, `actions.ts`; new lectures go to the track's Discord channel), and the student list with each one's recent solves. 404 for anyone else; every action re-checks and is logged |
| `/duels` | `duels/page.tsx` | required | Challenge form (`ChallengeForm.tsx`), challenges, history |
| `/duels/<id>` | `duels/[id]/page.tsx` | required | Live duel (`LiveDuel.tsx` polls `/api/duels/<id>`) |
| `/minidiv` | `minidiv/page.tsx` | required | List + create (`CreateForm.tsx`) |
| `/minidiv/<id>` | `minidiv/[id]/page.tsx` | optional | Lobby / live round (`MinidivRoom.tsx` polls `/api/minidiv/<id>`) |
| `/live` | `live/page.tsx` | no | Live Codeforces round view (`LiveTerminal.tsx` polls `/api/live`) |
| `/contests` | `contests/page.tsx` | no | Upcoming Codeforces / AtCoder / Mini Div contests + calendar links |
| `/ide`, `/ide/<id>`, `/ide/s/<token>`, `/ide/open?problem=` | `ide/` | required (shared links: anyone) | PXL IDE: your files, the editor (CodeMirror), a shared read-only file, and "Open in PXL IDE" for a problem |
| `/link/discord` | `link/discord/page.tsx` | required | Opened from the PXL bot's private `/link` message: connects the Discord account to the signed-in member |
| `/wrapup` | `wrapup/page.tsx` + `Report.tsx` | no | Every weekly wrap-up as a month of weeks with their headlines; `?month=YYYY-MM` picks the month (back to the first member's join), `?week=YYYY-MM-DD` opens that week's full wrap-up in a dialog |
| `/ratings` | `ratings/page.tsx` | no | Rating changes after every rated round PSUT played: rank-ups, rank drops and everyone's delta; `?round=<contest id>` picks the round (newest by default) |
| `/stalk` | `stalk/page.tsx` | no | Solved list for a handle |
| `/me` | `me/page.tsx` | required | Handle verification, settings, API key, log out everywhere (`actions.ts`, `forms.tsx`) |
| `/login` | `login/page.tsx` | no | Google button (and dev login when `DEV_LOGIN=1`) |
| `/admin` | [`admin/`](admin/README.md) | admin | Admin panel |
| `/privacy` | `privacy/page.tsx` | no | Privacy statement |
| `/help` | `help/` | required | Suggest an add-on or report a bug (`HelpForm.tsx`, `actions.ts`), and your reports with their status and replies; opened from `HelpLink` in the top bar and footer (`?from=` is the page you were on) |
| `/practice` | `practice/page.tsx` | — | Old URL: redirects to `/gitgud` keeping the query |
| `/store` | `store/page.tsx` | — | The GIT GUD store was removed: redirects to `/gitgud` |
| `/api/*` | [`api/`](api/README.md) | varies | JSON, calendar and cron endpoints |
| `/auth/*` | [`auth/`](auth/README.md) | — | Sign-in / sign-out |

"Required" pages call `requireUser()` (or `requireMember()` inside, for features that need a verified handle) and
redirect to `/login` otherwise.

## Other files here

| File | What |
| --- | --- |
| `layout.tsx` | Shell for every page: fonts, nav (with LIVE indicator and incoming-challenge count), footer |
| `globals.css` | Tailwind v4 theme: colors (`--color-acm`, `navy`, `phosphor`…), fonts, `.btn`, `.window`, CRT effects |
| `quest-actions.ts` | Server actions shared by the GIT GUD and Daily Gud components (used from several pages) |
| `error.tsx`, `not-found.tsx` | Friendly error and 404 pages with PXL |
| `icon.svg`, `favicon.ico`, `apple-icon.png` | Tab and home-screen icons (PXL face) |

## Rules for server actions (`actions.ts`)

Server actions are public POST endpoints: anyone can call them directly. Every action must start with
`requireUser()` / `requireMember()` / `requireAdmin()` and validate its input (zod or explicit checks) — never rely on
the page having checked. Call `revalidatePath()` after writes so the page re-renders with fresh data.
