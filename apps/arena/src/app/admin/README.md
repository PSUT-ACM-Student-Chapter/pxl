# `src/app/admin/` — admin panel (`/admin`)

Admins (`users.is_admin`) can open all of it. **Developers** (`users.is_developer`) open only the sections in
`DEVELOPER_SECTIONS` (`src/lib/auth.ts`): OVERVIEW (Summary & Growth), FEEDBACK (without senders' emails), and
SYSTEM (Sync & Data without the members CSV, PXL IDE, Test Accounts, and Activity Log). The page and the actions of
those sections call `requireDeveloper()`; every other action and the CSV export call `requireAdmin()`.
Every action is written to the activity log (`admin_log` table), shown under **SYSTEM → ACTIVITY LOG**.
One admin action lives outside `/admin`: **HIDE THIS ROUND** / **SHOW AGAIN** on the Live tab (`/contests?tab=live`),
logged as `round.hide` / `round.show`.

The panel is consolidated into 7 task-oriented sections (`?section=`) with sub-tabs (`?tab=`). Old `?section=<legacy>`
URLs continue to resolve via `ADMIN_LEGACY_SECTION` (`src/components/sections.ts`):

| Group | Section (`?section=`) | Tabs (`?tab=`) & what it does | File |
| --- | --- | --- | --- |
| DASHBOARD | `overview` | `summary` (default: KPIs with WoW deltas, pinned dashboard links, needs attention, recent actions) · `growth` (`?range=7d\|30d\|90d\|6m\|all`: signups & cumulative curve, activation funnel, batch/type cohorts, DAU/WAU/MAU & rolling 7d retention, rating spread & momentum, 12-feature adoption & club programs) · `links` (editable external dashboards & panels hub: PostHog, Cloudflare, Coolify, Reviews, etc., stored in `kv`) | `sections/Overview.tsx`, `sections/Growth.tsx`, `sections/Links.tsx` |
| COMMUNITY | `people` | `members` (search, roles, ban, delete) · `access` (non-PSUT allowlist) · `kinds` (member types) | `sections/Members.tsx`, `sections/Access.tsx` |
| COMMUNITY | `training` | Semesters, archive, **START THE NEXT SEMESTER**, head of training, track trainers, descriptions & Discord channels | `sections/Training.tsx` |
| COMMUNITY | `feedback` | Add-on ideas and bug reports from `/help` (shows open-count badge in sidebar), status, replies, and **OPEN AS GITHUB ISSUE** | `sections/Feedback.tsx` |
| OPERATIONS | `policy` | Central `@pxl/policy` control plane: chapter roles & capabilities, feature switches & schedule windows across **Arena**, **Reviews** (with live push/pull sync status), and **IDE** (`Auto-sync (~30s)`), plus per-user overrides | `sections/Policy.tsx` |
| OPERATIONS | `club` | `announce` (top-of-page banner) · `home` (global home layout) · `badges` (club badges) · `games` (Daily Gud reroll, stop open duels/Mini Divs) | `sections/Club.tsx` |
| OPERATIONS | `comms` | `notifications` (channel switches, smart reminders, broadcasts, delivery log) · `discord` (PXL bot setup, channels, commands) | `sections/Notifications.tsx`, `sections/Discord.tsx` |
| OPERATIONS | `system` | `data` (sync, season, backups, members CSV) · `ide` (native `pxl-worker` fleet, optional Piston fallback & usage) · `test-accounts` (ephemeral sandbox accounts) · `log` (filterable activity log) | `sections/Data.tsx`, `sections/Ide.tsx`, `sections/TestAccounts.tsx`, `sections/Log.tsx` |

Other files:

| File | What |
| --- | --- |
| `page.tsx` | The section panel, tab bar, legacy URL resolver, and routing |
| `actions.ts` | All server actions (zod-validated, logged). You can't ban, demote or delete yourself |
| `test-actions.ts` | Server actions for creating, impersonating, mutating, and purging ephemeral sandboxed test accounts |
| `forms.tsx` | Client forms that report success/errors, and `ConfirmButton` for destructive actions |
| `export/route.ts` | `GET /admin/export` — members as CSV (same filters as the search); cells that look like spreadsheet formulas are escaped |
| `src/lib/admin.ts` | Queries behind the panel: overview numbers, member search, allowlist, types, log, announcement |
| `src/lib/analytics.ts`, `src/lib/analytics-math.ts` | Growth, funnel, retention, skill momentum, and full platform adoption queries & pure math helpers |

How someone becomes admin: their email is in the `ADMIN_EMAILS` env var (applied when they sign in), or an
existing admin presses **+ADMIN** on them under Members. Developers: **+DEV** / **−DEV**. Committee (event form
builder access): **+COMMITTEE** / **−COMMITTEE**.
