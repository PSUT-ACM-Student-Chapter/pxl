# `src/components/` — shared UI

Components used by more than one page. Page-specific components live next to their page in `src/app`.
Everything is styled with Tailwind classes and the theme tokens in `src/app/globals.css` (retro "pixel OS" look).
Use the semantic colors so light/dark mode and the designs keep working: `bg-panel` (window bodies), `bg-surface`
(cards and fields), `text-title` (headings), `bg-console` (always-dark strips), `text-glow` (light text on navy),
`var(--color-shadow)` in hard shadows, and `rankInk()` (not `rankColor()`) for rank-colored text.

| Component | What | Client component? |
| --- | --- | --- |
| `nav/` | The top bar and its pieces: `Dropdown` (the five sections and the account menu), `CommandPalette` (Ctrl/⌘+K search), `ThemeToggle` (one button for light or dark; follows the device until pressed), `MobileTabs` (the bottom tab bar on phones), `MoreSheet` (its MORE: every page) and `LoadingBar` (the amber bar with PXL while a page or form loads; a `SubmitButton` starts and ends it for its action). What's in them comes from `lib/nav.ts` | yes |
| `SideMenu.tsx`, `sections.ts` | A page's sections (GIT GUD tabs, admin tools) as a vertical menu beside the content (`WithSideMenu`); a two-column grid on phones. `sections.ts` holds every page's tab list (GIT GUD, contests, Mini Div, scoreboards, profile, coaching, admin), shared with the search in `lib/nav.ts` | no |
| `Empty.tsx` | An empty state: PXL says what's missing and offers the next step as a button | no |
| `Meter.tsx` | A labelled progress bar (levels, rank progress) | no |
| `PxlTour.tsx` | PXL's tour of the site: it opens each page and spotlights its `data-tour` parts (members see every page, visitors the public ones), the one-time offer on the home page, and `TourButton` / `startTour()` to open it | yes |
| `Window.tsx` | The pixel "window" frame with a title bar used around almost every section (`tour` marks it for PXL's tour) | no |
| `Pxl.tsx` | PXL, the chapter mascot, drawn as pixel art in several moods | no |
| `Avatar.tsx` | Deterministic pixel "space invader" avatar from a handle | no |
| `Handle.tsx` | A handle in its Codeforces rank color, linking to the profile | no |
| `BoardTable.tsx`, `Podium.tsx` | Scoreboard rows (big type, rank movement, your row highlighted) and the top-3 podium | no |
| `Ticker.tsx` | The CRT ticker of recent solves on the home page | no |
| `Heatmap.tsx`, `DifficultyChart.tsx`, `Columns.tsx` | Profile charts (keyboard-focusable, with text/table alternatives) | no |
| `RatingChart.tsx` | Codeforces rating history with crosshair, ranges and table view | yes |
| `GitGudStats.tsx` | GIT GUD charts on the profile (GP per week, quests by rating, time to solve) | no |
| `GitGudProgress.tsx` | "Is this member improving?" chart and verdict | yes |
| `Badges.tsx` | The badge cabinet (progress, rarity, pinning) | no |
| `GitGud.tsx`, `DailyGud.tsx` | Rolling and solving a gitgud, and today's Daily Gud (call the actions in `src/app/quest-actions.ts`) | yes |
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
| `GiftPile.tsx` | December's gift pile on `/gifts`: every solve this month as a gift (black-outlined box, glossy bow and corner tails in a ribbon colour picked per problem, the code handwritten), piled in rows; new ones fall in (localStorage remembers what was seen); refreshes from Codeforces every 5 min while open | yes |
| `FallingGifts.tsx` | December, every page: gifts with the member's solved codes in handwriting (a clean black box dressed as a red bow, a wreath and garland with lights, or blue snowflakes) fall with the snowflakes behind the page, one per solve up to 30; follow the ❄ switch (`pxl:fx` event from `LookFx`); admins preview with `?gifts=preview` | yes |
