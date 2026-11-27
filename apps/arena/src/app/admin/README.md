# `src/app/admin/` — admin panel (`/admin`)

Admins (`users.is_admin`) can open all of it. **Developers** (`users.is_developer`) open only the sections in
`DEVELOPER_SECTIONS` (`src/lib/auth.ts`): OVERVIEW, SYNC & DATA (without the members CSV), PXL IDE, ACTIVITY LOG and
FEEDBACK (without senders' emails). The page and the actions of those sections call `requireDeveloper()`; every
other action and the CSV export call `requireAdmin()`.
Every action is written to the activity log (`admin_log` table), shown under **ACTIVITY LOG**.

The panel shows one tool at a time, picked with `?section=` from the panel at the top (default: overview):

| Group | Section (`?section=`) | What it does | File |
| --- | --- | --- | --- |
| PEOPLE | `members` | Search by handle/name/email, filter by type and status (`?q=&kind=&status=&page=`). Per member: set type and batch, hide, re-sync from Codeforces, sign out everywhere, make/remove admin, ban (also signs them out), unlink handle, delete account (type the email to confirm; for data-deletion requests) | `sections/Members.tsx` |
| PEOPLE | `access` | The allowlist: let people without a `@std.psut.edu.jo` email sign in. Add one or many emails with a **type**, an optional **end date** and a note; edit or remove (removing signs them out). Shows who has joined and who expired | `sections/Access.tsx` |
| PEOPLE | `kinds` | Member types (`member_kinds` table): rename the built-in student/alumni/trainer, create your own (guest, other university, mentor…), delete unused ones | `sections/Access.tsx` |
| PEOPLE | `feedback` | Add-on ideas and bug reports from `/help` (`feedback` table): filter by status and kind, set NEW / PLANNED / DONE / WON'T DO and reply (the sender sees both); new ones show in the overview's to-dos | `sections/Feedback.tsx` |
| CLUB | `training` | Training, per semester: the current semester, its archive and **START THE NEXT SEMESTER** (see `HANDOVER.md`); add/remove this semester's **head of training** (trainer powers on every track, and the site announcement), add/remove each track's trainers (by handle; students become the "trainer" type), the track's description, and the Discord channel its new lectures are posted to. Trainers edit the content themselves on `/training/<track>/manage` | `sections/Training.tsx` |
| CLUB | `badges` | Club badges: create/update, award by handles, revoke, delete | `sections/Club.tsx` |
| CLUB | `announce` | A banner on top of every page (text, style, optional link and end date), stored in `kv` (`site:announcement`) | `sections/Club.tsx` |
| CLUB | `games` | Replace today's Daily Gud problem for a tier; stop pending/running duels and Mini Divs | `sections/Club.tsx` |
| CLUB | `discord` | Connect the PXL Discord bot step by step: token, invite, server, create/repair the channels and permissions, events to post, test messages | `sections/Discord.tsx` |
| SYSTEM | `overview` | Numbers at a glance, things that need attention, latest admin actions | `sections/Overview.tsx` |
| SYSTEM | `data` | Sync with Codeforces now, season start, link to monthly backups, members CSV | `sections/Data.tsx` |
| SYSTEM | `ide` | PXL IDE (`ide.psutacm.com`): prepare / repair the code runner (installs compilers in the sandbox) and run usage stats | `sections/Ide.tsx` |
| SYSTEM | `log` | The activity log, filterable by action | `sections/Log.tsx` |

Other files:

| File | What |
| --- | --- |
| `page.tsx` | The section panel and routing between sections |
| `actions.ts` | All server actions (zod-validated, logged). You can't ban, demote or delete yourself |
| `forms.tsx` | Client forms that report success/errors, and `ConfirmButton` for destructive actions |
| `export/route.ts` | `GET /admin/export` — members as CSV (same filters as the search); cells that look like spreadsheet formulas are escaped |
| `src/lib/admin.ts` | Queries behind the panel: overview numbers, member search, allowlist, types, log, announcement |

How someone becomes admin: their email is in the `ADMIN_EMAILS` env var (applied when they sign in), or an
existing admin presses **+ADMIN** on them under Members. Developers: an admin presses **+DEV** (and **−DEV** to remove it).
