# `src/app/admin/` — admin panel (`/admin`)

Admins (`users.is_admin`) can open all of it. **Developers** (`users.is_developer`) open only the sections in
`DEVELOPER_SECTIONS` (`src/lib/auth.ts`): OVERVIEW, TEST ACCOUNTS, SYNC & DATA (without the members CSV), PXL IDE,
ACTIVITY LOG and FEEDBACK (without senders' emails). The page and the actions of those sections call
`requireDeveloper()`; every other action and the CSV export call `requireAdmin()`.
Every action is written to the activity log (`admin_log` table), shown under **ACTIVITY LOG**.

The panel shows one tool at a time, picked with `?section=` from the panel at the top (default: overview):

| Group | Section (`?section=`) | What it does | File |
| --- | --- | --- | --- |
| PEOPLE | `members` | Search by handle/name/email, filter by type and status (`?q=&kind=&status=&page=`). Per member: set type and batch, hide, re-sync from Codeforces, sign out everywhere, toggle `+ADMIN`/`−ADMIN`, `+DEV`/`−DEV`, `+COMMITTEE`/`−COMMITTEE` (form-builder permission), ban (also signs them out), unlink handle, delete account (type the email to confirm; for data-deletion requests) | `sections/Members.tsx` |
| PEOPLE | `access` | The allowlist: let people without a `@std.psut.edu.jo` email sign in. Add one or many emails with a **type**, an optional **end date** and a note; edit or remove (removing signs them out). Shows who has joined and who expired | `sections/Access.tsx` |
| PEOPLE | `kinds` | Member types (`member_kinds` table): rename the built-in student/alumni/trainer, create your own (guest, other university, mentor…), delete unused ones | `sections/Access.tsx` |
| PEOPLE | `feedback` | Add-on ideas and bug reports from `/help` (`feedback` table): filter by status and kind, set NEW / PLANNED / DONE / WON'T DO, reply (the sender sees both), and **OPEN AS GITHUB ISSUE** (admins only, when `GITHUB_ISSUES_TOKEN` is configured); new ones show in the overview's to-dos | `sections/Feedback.tsx` |
| CLUB | `training` | Training, per semester: the current semester, its archive and **START THE NEXT SEMESTER** (see `HANDOVER.md`); add/remove this semester's **head of training** (trainer powers on every track, form builder, and site announcement), add/remove each track's trainers (by handle; students become the "trainer" type), the track's description, and the Discord channel its new lectures are posted to. Trainers edit the content themselves on `/training/<track>/manage` | `sections/Training.tsx` |
| CLUB | `badges` | Club badges: create/update, award by handles, revoke, delete | `sections/Club.tsx` |
| CLUB | `announce` | A banner on top of every page (text, style, optional link and end date), stored in `kv` (`site:announcement`) | `sections/Club.tsx` |
| CLUB | `home` | Global default order and visibility of the home page blocks (`kv` `site:home-layout`) | `sections/Club.tsx` |
| CLUB | `notifications` | Notification delivery status (In-App, Discord DM, Resend Email), global channel & category switches, smart reminder automations (`tournament_unregistered`, `hiit_streak_risk`, plus manual trigger), targeted broadcast / event invite composer with reach preview, and delivery log (`notification_batches`) | `sections/Notifications.tsx` |
| CLUB | `games` | Replace today's Daily Gud problem for a tier; stop pending/running duels and Mini Divs | `sections/Club.tsx` |
| CLUB | `discord` | Connect the PXL Discord bot step by step: token, invite, server, create/repair the channels and permissions, register slash commands, events to post, test messages | `sections/Discord.tsx` |
| SYSTEM | `overview` | Numbers at a glance, things that need attention, latest admin actions | `sections/Overview.tsx` |
| SYSTEM | `test-accounts` | Spin up ephemeral sandboxed test accounts (6 preset templates or custom config, TTL 15 m–24 h, companion coach/trainee/duel accounts, 1-click impersonation with return cookie, purge expired) | `sections/TestAccounts.tsx`, `TestAccountsClient.tsx` |
| SYSTEM | `data` | Sync with Codeforces now, season start, link to monthly backups, members CSV (admins only) | `sections/Data.tsx` |
| SYSTEM | `ide` | PXL IDE: self-hosted **Piston** runner status (`IDE_RUNNER_URL`) & **Prepare Runner** (installs `gcc`, `java`, `python`), plus 30-day usage stats for both member runs (`code_runs`) and standalone `ide.psutacm.com` runs (`public_runs`) | `sections/Ide.tsx` |
| SYSTEM | `log` | The activity log, filterable by action | `sections/Log.tsx` |

Other files:

| File | What |
| --- | --- |
| `page.tsx` | The section panel and routing between sections |
| `actions.ts` | All server actions (zod-validated, logged). You can't ban, demote or delete yourself |
| `test-actions.ts` | Server actions for creating, impersonating, mutating, and purging ephemeral sandboxed test accounts |
| `forms.tsx` | Client forms that report success/errors, and `ConfirmButton` for destructive actions |
| `export/route.ts` | `GET /admin/export` — members as CSV (same filters as the search); cells that look like spreadsheet formulas are escaped |
| `src/lib/admin.ts` | Queries behind the panel: overview numbers, member search, allowlist, types, log, announcement |

How someone becomes admin: their email is in the `ADMIN_EMAILS` env var (applied when they sign in), or an
existing admin presses **+ADMIN** on them under Members. Developers: **+DEV** / **−DEV**. Committee (event form
builder access): **+COMMITTEE** / **−COMMITTEE**.
