# `src/components/` — shared UI

Components used by more than one page. Page-specific components live next to their page in `src/app`.
Everything is styled with Tailwind classes and the theme tokens in `src/app/globals.css` (retro "pixel OS" look).
Use the semantic colors so light/dark mode and the designs keep working: `bg-panel` (window bodies), `bg-surface`
(cards and fields), `text-title` (headings), `bg-console` (always-dark strips), `text-glow` (light text on navy),
`var(--color-shadow)` in hard shadows, and `rankInk()` (not `rankColor()`) for rank-colored text.

| Component | What | Client component? |
| --- | --- | --- |
| `ui/` | Calm Retro `@pxl/ui` foundation (`Button`, `ButtonLink`, `Badge`, `ActionMenu`, `PageHeader`, `Card`, `Inset`, `Dialog`, `LinkTabs`, `ClientTabs`, `Field`, `FilterBar`) — see `ui/README.md` | mixed (`ActionMenu`, `Dialog`, `ClientTabs` only) |
| `nav/` | The top bar and its pieces: `Dropdown` (the five sections and the account menu), `CommandPalette` (Ctrl/⌘+K search), `ThemeToggle` (light/dark/device), `MobileTabs` (bottom tab bar on phones), `MoreSheet`, `LoadingBar`, and `prefs.ts` (`pxl-theme`, `pxl-season` cookies). What's in them comes from `lib/nav.ts` | yes |
| `SideMenu.tsx`, `sections.ts` | A page's sections as a vertical menu beside the content (`WithSideMenu`); a two-column grid on phones. `sections.ts` holds tab lists (GIT GUD, contests, Mini Div, scoreboards, profile, coaching `PAIR_MENU` / `COACHING_TABS`, training `MANAGE_TABS`, admin), shared with search in `lib/nav.ts` | no |
| `Tabs.tsx` | Shared URL-driven tab strip (delegates to `ui/Tabs.tsx`) | no |
| `Empty.tsx` | An empty state: PXL says what's missing and offers the next step as a button | no |
| `Meter.tsx` | A labelled progress bar (levels, rank progress) | no |
| `PxlTour.tsx` | PXL's modular role-aware tours, Tour Picker modal, `/help` `TourHub`, footer `TourFooterButton`, one-time contextual nudges, and global mute switch (definitions in `lib/tours.ts`) | yes |
| `Window.tsx` | The pixel "window" frame with a title bar used around almost every section (`tour` marks it for PXL's tour) | no |
| `Pxl.tsx` | PXL, the chapter mascot, drawn as pixel art in several moods | no |
| `PlayerPxl.tsx` | Unique deterministic per-handle PXL character avatars for tournaments and lobbies | no |
| `Avatar.tsx` | Deterministic pixel "space invader" avatar from a handle | no |
| `Handle.tsx` | A handle in its Codeforces rank color, linking to the profile | no |
| `BoardTable.tsx`, `Podium.tsx` | Scoreboard rows (big type, rank movement, your row highlighted) and the top-3 podium | no |
| `Ticker.tsx` | The CRT ticker of recent solves on the home page | no |
| `DifficultyChart.tsx`, `Columns.tsx` | Profile & coaching charts (keyboard-focusable, with text/table alternatives) | no |
| `RatingHeatmap.tsx` | Unified activity heatmap (colored by max problem rating solved per day with solves/day toggle, year picker, and table view) | yes |
| `ProfileCharts.tsx` | Client chart tabs on profiles (`performances`, `solveCurve`, `gitgudDeltas`) | yes |
| `Progress.tsx` | Profile PROGRESS solo-rate and topic-weakness window | no |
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
| `HelpLink.tsx` | Top bar and footer link to `/help` with unread reply badge | no |
| `UserText.tsx` | `dir="auto"` sanitizer wrapper for member-written text | no |
| `EmbeddedCode.tsx` | Embedded read-only preview of `/ide/s/<token>` inside lectures and coach feedback | no |
| `OutputDiff.tsx` | Line/column expected-vs-actual diff viewer for PXL IDE tests (kept in sync with `apps/ide`) | yes |
| `NotificationList.tsx`, `NotificationCategoryFilter.tsx`, `NotificationComposerPreview.tsx`, `ReminderRuleForm.tsx` | Notification inbox list, category filters, admin broadcast live preview, and smart reminder rule forms | yes |
| `TestModeBanner.tsx` | Top-bar sandbox banner for ephemeral test accounts: reaction drawer, quick live mutations, and 1-click return to real account | yes |
| `LookFx.tsx` | Idle-loaded seasonal/holiday sprites, Halloween ghost, and synthesized music/SFX dock | yes |
| `GiftPile.tsx` | December's gift pile on `/gifts`: every solve this month as a gift piled in rows; new ones fall in; refreshes from Codeforces every 5 min while open | yes |
| `FallingGifts.tsx` | December, every page: gifts with the member's solved codes fall behind the page; follows the ❄ switch (`pxl:fx` event from `LookFx`); admins preview with `?gifts=preview` | yes |
| `format.ts` | Small formatters shared by components (`hms` clock, board values) | — |

Accessibility rules followed throughout: information is never color-only (text labels, icons), charts have a
table or summary, interactive marks are focusable.
