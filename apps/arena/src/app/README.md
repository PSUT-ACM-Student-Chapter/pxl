# `src/app/` — pages, actions and routes

Next.js App Router: a folder is a URL segment, `page.tsx` renders it, `[param]` is a dynamic segment.
Pages are Server Components that load data from `src/lib` and render. Interactive parts are client components
next to the page (`LiveDuel.tsx`, `MinidivRoom.tsx`, `LiveTerminal.tsx`, forms) or in `src/components`.

## Route map

| URL | File | Sign-in | What |
| --- | --- | --- | --- |
| `/` | `page.tsx`, `_home/` | optional | Home. Verified members get **Today** (`_home/TodayRetro.tsx` + draggable/customizable `HomeBlocks.tsx`: HIIT, Daily Gud, Gitgud, Week, Duels, Next Round, Training & Lectures, Latest Updates, Live Feed) + Getting Started checklist; others get welcome, HIIT/Training spotlights, Latest Updates (if signed in) and Live Feed. Triggers a background sync if data is 15+ min old |
| `/leaderboard` | `leaderboard/page.tsx` | optional | Four scoreboards (`?view=gp\|rating\|streak\|duel`, GIT GUD points with `?period=day\|week\|month\|all`, `?scope=batch:<year>`), then everyone not on the board yet; old `?board=` links redirect |
| `/u` | `u/page.tsx` | required | FIND A PLAYER: search members by Codeforces handle, name or Discord username (`findPlayers` in `lib/search.ts`; Discord names from the cache the sync fills, `warmDiscordNames`) |
| `/u/<handle>` | `u/[handle]/page.tsx` | optional | Member profile (`?tab=overview\|progress\|history`, `ProfileCharts`, `Progress`, badges/showcase, own-profile shop button, Discord username + MESSAGE link if linked). Refreshes stale data via `/api/refresh` |
| `/shop` | `shop/page.tsx` | member | Cosmetic shop: spend all-time GP on avatar outlines, name colors, name glows, icons, titles, skins, banners and collectible badges (does not reduce scoreboard GP) |
| `/gitgud` | `gitgud/page.tsx` | required | Sections gitgud, Gimme, Upsolve (contest leftovers, then tried-but-unsolved; `practice-tabs.tsx`) and TLE Sheet (the CP-31 sheet with progress, "pick one for me" and the sheet board; `sheet-tab.tsx`, `?r=<rating>`) in a `SideMenu` with YOUR STATS under it; `?tab=` picks the section, and old `?tab=daily/store/training/retry` links redirect |
| `/daily` | `daily/page.tsx` | optional | Today's Daily Gud to play, then the calendar (each day shows its four first bloods); `?month=YYYY-MM` picks the month, `?day=YYYY-MM-DD` opens that day's full results in a dialog |
| `/hiit` | `hiit/page.tsx` | optional | Public HIIT ("A question a day keeps the moon away") daily problem campaign (`?edition=<slug>`): midnight Amman unlocks, progressive hints, next-day editorials, on-time vs upsolve streaks, leaderboard |
| `/hiit/manage` | `hiit/manage/page.tsx` | admins, heads of training, track trainers | HIIT management workspace: create/edit editions and daily problems, hints, editorials, reorder days, send notifications |
| `/gifts` | `gifts/page.tsx` | member | December's gift pile (`GiftPile`): every problem you solved this month, piled up; new ones fall in. Outside December it says so (admins: `?gifts=preview`). Linked from ▶ play in December |
| `/training` | `training/page.tsx` | required | One semester's training (`?semester=<slug>`, current by default; past semesters are the read-only archive, picked from the SEMESTERS bar): the head of training and the three tracks (Beginner, Intermediate, Skillful): description, trainers, counts; members see YOUR TRACK on theirs |
| `/training/announce` | `training/announce/page.tsx` | current heads of training, admins | The site-wide announcement banner (same form as `/admin?section=announce`) |
| `/training/<track>` | `training/[track]/page.tsx` | required | A track in a semester (`?semester=`): its announcements, then a LECTURES / RESOURCES switch (`TrackTabs.tsx`, `?tab=resources`) with search (`SearchSections.tsx`). `TrackHeader.tsx` shows name, level, trainers and archive note |
| `/training/<track>/resources` | `training/[track]/resources/page.tsx` | — | Old URL: redirects to the track's RESOURCES tab |
| `/training/<track>/lecture/<id>` | `training/[track]/lecture/[id]/page.tsx` | required | One lecture: status badge (`draft`/`scheduled`/`live`/`published`), Mark Finished, liveCodeUrl, reviewUrl & PXL Reviews summary, tabbed Notes / Problem Set (with progressive hints & manual checks) / Resources, prev/next nav, ✎ EDIT for its trainers |
| `/training/<track>/manage` | `training/[track]/manage/page.tsx` | that track's trainers, the head of training, admins | 5-tab Unified Trainer Panel (`?tab=dashboard\|lectures\|resources\|students\|archive`): master-detail `LectureWorkspace`, drag-and-drop `LectureProblemsEditor`, `SortableManageList`, Markdown templates, clone from past semester, homework matrix, reminder rules. 404 for anyone else; every action re-checks and is logged |
| `/coach` | `coach/page.tsx` | required | Coaching: the new-semester KEEP/END question when one is waiting, then GET COACHED (join the pool, star coaches, accept or decline offers, your coach) and COACH (volunteer, cap and bio, your trainees, the pool with offers) tabs (`?tab=`) |
| `/coach/<handle>` | `coach/[handle]/page.tsx` | the member, their coach, their past coaches (their own pairs only, read-only), managers; 404 for anyone else | The pair's workspace and tracker in 5 consolidated tabs (`?tab=next\|plan\|targets\|progress\|notes` via `PAIR_MENU`, with legacy `TAB_ALIAS`): next (running study session, active block, overdue/next problems, open rule windows), plan (blocks, learning-plan topics, drag-and-drop `CoachProblemsEditor` with unified `"Name \| URL"` parsing, CF Group support, `HideRatingsScope` toggle, hints, study sessions), targets (goals, training rules, reminder rules), progress (tracker stats, coach-built dashboard charts, history), notes (trainee notebook + TXT/PDF `SheetExport`, coach feedback, private coach notes) |
| `/coach/manage` | `coach/manage/page.tsx` | current heads of training, admins | Coaching panel (`?tab=tree\|trainees`): approve or decline volunteers, set caps (up to 10), remove coaches, pair members directly, end pairs, view the coaching tree, and inspect every active pair's numbers with red flags (`?sort=` by any column); logged |
| `/duels` | `duels/page.tsx` | required | Challenge form (`ChallengeForm.tsx`), challenges, history |
| `/duels/<id>` | `duels/[id]/page.tsx` | required | Live duel (`LiveDuel.tsx` polls `/api/duels/<id>`) |
| `/minidiv` | `minidiv/page.tsx` | required | List + create (`CreateForm.tsx`, `?tab=join\|host`) |
| `/minidiv/<id>` | `minidiv/[id]/page.tsx` | optional | Lobby / live round (`MinidivRoom.tsx` polls `/api/minidiv/<id>`) |
| `/tournaments` | `tournaments/page.tsx` | optional (create requires allowed role) | Knockout & Swiss tournaments (`?tab=brackets\|create`), auto-seeded by CF rating, configurable `CREATOR_ROLES` |
| `/tournaments/<id>` | `tournaments/[id]/page.tsx` | optional | Tournament lobby, live bracket (`LiveBracket.tsx` polls `/api/tournaments/<id>`), curated Easy/Medium/Hard problem bank (`BracketProblemBank.tsx`), match scheduling, `PlayerPxl` avatars (`?tab=bracket\|bank\|manage`) |
| `/live` | `live/page.tsx` | no | Live Codeforces round view (`LiveTerminal.tsx` polls `/api/live`) |
| `/contests` | `contests/page.tsx` | no | Upcoming Codeforces / AtCoder / Mini Div contests (`?tab=codeforces\|atcoder\|minidivs`) + calendar links |
| `/forms` | `forms/page.tsx` | optional (studio requires admin/committee/head) | Custom Event & Registration Forms directory (`?category=`) and manager studio (create, edit, duplicate, publish/close, delete, reusable templates) |
| `/forms/new` | `forms/new/page.tsx` | admins, committee (`isCommittee`), current heads of training | Drag-and-drop form builder (`?template=<id>` or 4 built-in starters): 10 question types, multi-section conditional branching & inline visibility rules |
| `/forms/<slug>` | `forms/[slug]/page.tsx` | public or PSUT-login (per form) | Event/registration form runner and submission receipt |
| `/forms/<slug>/edit` | `forms/[slug]/edit/page.tsx` | form managers | Edit form schema, access rules, capacity and deadline |
| `/todo` | `todo/page.tsx` | signed in (feature `todo`) | Each member's private To-do list: blocks per exam (priority, exam date, countdown, progress), tasks with todo/doing/done, notes, links and estimates, archive, and the member's block sort (`?block=<id>`, `loose`, `new`, `archived`) |
| `/forms/<slug>/responses` | `forms/[slug]/responses/page.tsx` | form managers | Response table and summary charts |
| `/forms/<slug>/export` | `forms/[slug]/export/route.ts` | form managers | Formula-safe CSV/TSV response export (`?format=csv\|tsv`) |
| `/ide`, `/ide/*` | `next.config.ts` | — | Redirects to the standalone PXL IDE (`ide.psutacm.com`) |
| `/notifications` | `notifications/page.tsx` | required | In-app notification inbox (bell icon with unread count in top bar) with unread/category filters and mark-read actions |
| `/link/discord` | `link/discord/page.tsx` | required | Opened from the PXL bot's private `/link` message: connects the Discord account to the signed-in member |
| `/wrapup` | `wrapup/page.tsx` + `Report.tsx` | no | Every weekly wrap-up as a month of weeks with their headlines; `?month=YYYY-MM` picks the month (back to the first member's join), `?week=YYYY-MM-DD` opens that week's full wrap-up in a dialog |
| `/ratings` | `ratings/page.tsx` | no | Rating changes after every rated round PSUT played: rank-ups, rank drops and everyone's delta; `?round=<contest id>` picks the round (newest by default) |
| `/stalk` | `stalk/page.tsx` | no | Solved list for a handle |
| `/welcome` | `welcome/page.tsx` | required | 3-step guided account creation wizard (`WelcomeClient.tsx`, `actions.ts`) with Luna, Whiskers & Socks (`OnboardingCatGuide.tsx`): Step 1 Discord & Codeforces (both optional), Step 2 auto-filled batch + notification presets + phone push guide, Step 3 optional CF API key & finish |
| `/me` | `me/page.tsx` | required | Simplified tabbed settings hub (`MeTabs.tsx`: status strip + Accounts, Profile & Privacy, Notifications) for handle verification, Discord link/unlink, collapsible API key, auto-filled batch, phone push, notification preferences, cats/tips toggles, privacy, and log out (`actions.ts`, `forms.tsx`) |
| `/login` | `login/page.tsx` | no | Google button (and dev login when `DEV_LOGIN=1`) |
| `/admin` | [`admin/`](admin/README.md) | admin / developer | Admin panel (see `admin/README.md`) |
| `/privacy` | `privacy/page.tsx` | no | Privacy statement |
| `/help` | `help/` | required | Suggest an add-on or report a bug (`HelpForm.tsx`, `actions.ts`), and your reports with their status and replies; opened from `HelpLink` in the top bar and footer (`?from=` is the page you were on) |
| `/practice` | `practice/page.tsx` | — | Old URL: redirects to `/gitgud` keeping the query |
| `/store` | `store/page.tsx` | — | Old URL: redirects to `/gitgud` |
| `/api/*` | [`api/`](api/README.md) | varies | JSON, calendar, health, Piston IDE and cron endpoints |
| `/auth/*` | [`auth/`](auth/README.md) | — | Sign-in / sign-out |

"Required" pages call `requireUser()` (or `requireMember()` inside, for features that need a verified handle) and
redirect to `/login` otherwise.

## Other files here

| File | What |
| --- | --- |
| `layout.tsx` | Shell for every page: fonts, nav (with LIVE indicator, notification bell & unread badge, incoming-challenge count), `<TestModeBanner />`, `<LookFx />`, tournament/announcement banners, footer |
| `globals.css` | Tailwind v4 theme: colors (`--color-acm`, `navy`, `phosphor`…), fonts, `.btn`, `.window`, CRT effects |
| `quest-actions.ts` | Server actions shared by the GIT GUD and Daily Gud components (used from several pages) |
| `error.tsx`, `not-found.tsx` | Friendly error and 404 pages with PXL |
| `icon.svg`, `favicon.ico`, `apple-icon.png` | Tab and home-screen icons (PXL face) |

## Rules for server actions (`actions.ts`)

Server actions are public POST endpoints: anyone can call them directly. Every action must start with
`requireUser()` / `requireMember()` / `requireAdmin()` and validate its input (zod or explicit checks) — never rely on
the page having checked. Call `revalidatePath()` after writes so the page re-renders with fresh data.
