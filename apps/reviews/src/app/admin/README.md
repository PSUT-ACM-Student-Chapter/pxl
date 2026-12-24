# `src/app/admin/` — committee panel

Everything under `/admin`. All data-changing logic is in `actions.ts`; every action starts with
`requireAdmin()` (except login, first-time setup and accepting an invite).

| URL | Folder | What |
| --- | --- | --- |
| `/admin/login` | `login/` | Email + password login. While no admin account exists it shows the one-time **setup form** instead (needs `ADMIN_PASSWORD`). |
| `/admin/invite/<token>` | `invite/[token]/` | A new (or resetting) admin chooses a password |
| `/admin` | `(panel)/page.tsx` | Dashboard: alerts (comments to moderate, suspicious attendance), `SemesterNav`, weekly & per-semester `AttendanceChart`, trainers table with averages and trend sparklines, add trainer, `SemesterForms` (archive, rename, start next semester), download CSV (per semester or every semester) |
| `/admin/trainers/<id>` | `(panel)/trainers/[id]/` | One trainer: their dashboard (same as the trainer sees, with semester switcher), *Access* panel (invite / revoke login), *Settings* (rename, active, delete), recent activity |
| `/admin/lectures/<id>` | `(panel)/lectures/[id]/` | One lecture: stats, live code, attendance, open/close, all comments incl. held/hidden with moderation buttons |
| `/admin/lectures/<id>/present` | `(panel)/lectures/[id]/present/` | Full-screen projector view (code + QR) |
| `/admin/moderation` | `(panel)/moderation/` | Inbox of held comments (filter or trainer report): approve / keep hidden |
| `/admin/log` | `(panel)/log/` | Activity log, filterable by person and type, paginated |
| `/admin/admins` | `(panel)/admins/` | Committee accounts: invite, reset link, remove |
| `/admin/policy` | `(panel)/policy/` | Central `@pxl/policy` sync status (connected/cached/local), cached snapshot version, and manual **Sync now** trigger |
| `/admin/test-accounts` | `(panel)/test-accounts/` | Ephemeral sandboxed test accounts (`TestAccountsClient.tsx`): generate test admins/trainers with seeded lectures & reviews, 1-click impersonation, and purge expired |

`(panel)` is a route group: its `layout.tsx` checks the admin session and draws the admin nav (`▣ DASHBOARD`, `⚑ NEEDS REVIEW`, `☰ ACTIVITY LOG`, `☺ ADMINS`, `⚙ POLICY`, `🧪 TEST ACCOUNTS`) for every page inside it, without adding `/panel` to the URL. Login and invite pages sit outside it because they must work without a session.

The lecture pages reuse `LectureDetail` / `PresentView` from `src/components/portal/` with
`portal="admin"`.

`actions.ts` sections: login & first admin setup · admin accounts · trainers (create, rename/activate,
delete only if they have no lectures, invite links, revoke) · semesters (rename, start next semester) · comment
moderation and review deletion. Destructive/production actions called by ephemeral test admins are intercepted
and logged to `test_reactions` (`test-actions.ts` handles creating, switching into, and purging test accounts).
Every real change is written to the activity log with `audit()`.
