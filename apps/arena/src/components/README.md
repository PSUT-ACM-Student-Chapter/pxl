# `src/components/` — shared UI

Components used by more than one page. Page-specific components live next to their page in `src/app`.
Everything is styled with Tailwind classes and the theme tokens in `src/app/globals.css` (retro "pixel OS" look).

| Component | What | Client component? |
| --- | --- | --- |
| `SiteNav.tsx`, `site-nav.ts` | The site menu down the left (every page): groups PLAY / COMPETE / RECORDS / YOU; the current section opens its sub-sections (GIT GUD tabs, scoreboards). Edit `site-nav.ts` to add a page | yes |
| `MobileMenu.tsx` | Phones: the ☰ MENU button that opens `SiteNav` as a panel and closes on navigation | yes |
| `SectionGrid.tsx` | Phones: a page's sub-sections as a grid of buttons (the site menu lists them on wide screens) | no |
| `Window.tsx` | The pixel "window" frame with a title bar used around almost every section | no |
| `Pxl.tsx` | PXL, the chapter mascot, drawn as pixel art in several moods | no |
| `Avatar.tsx` | Deterministic pixel "space invader" avatar from a handle | no |
| `Handle.tsx` | A handle in its Codeforces rank color, linking to the profile | no |
| `BoardTable.tsx`, `Podium.tsx` | Leaderboard table (with sleep chips and rank movement) and top-3 podium | no |
| `Ticker.tsx` | The CRT ticker of recent solves on the home page | no |
| `Heatmap.tsx`, `DifficultyChart.tsx`, `Columns.tsx` | Profile charts (keyboard-focusable, with text/table alternatives) | no |
| `RatingChart.tsx` | Codeforces rating history with crosshair, ranges and table view | yes |
| `GitGudStats.tsx` | GIT GUD charts on the profile (GP per week, quests by rating, time to solve) | no |
| `GitGudProgress.tsx` | "Is this member improving?" chart and verdict | yes |
| `Badges.tsx` | The badge cabinet (progress, rarity, pinning) | no |
| `GitGud.tsx`, `DailyGud.tsx`, `Training.tsx` | The three main GIT GUD tabs (call the actions in `src/app/quest-actions.ts`) | yes |
| `DailyCalendar.tsx` | Month calendar of Daily Gud rounds for `/daily`: each day shows its four first bloods and links to the full results | no |
| `MonthNav.tsx` | Month switcher for `/daily` and `/wrapup`: ◀ / ▶ buttons named after the month, plus a jump-to list of every month with records | no |
| `RouteDialog.tsx` | Modal whose open state lives in the URL (`?day=…`); closing it (✕, Esc, backdrop) navigates to `closeHref` | yes |
| `QuestThis.tsx` | "Make it my quest" button for suggested problems | yes |
| `ProfileRefresher.tsx` | Refreshes a stale profile in the background, then re-renders | yes |
| `ScopeSelect.tsx` | "Everyone / batch" picker for boards | yes |
| `SubmitButton.tsx`, `CopyButton.tsx` | Pending-aware submit button, copy-to-clipboard | yes |
| `Flash.tsx` | Status / error message box | no |
| `format.ts` | Small formatters shared by components (`hms` clock, board values) | — |

Accessibility rules followed throughout: information is never color-only (text labels, icons), charts have a
table or summary, interactive marks are focusable.
