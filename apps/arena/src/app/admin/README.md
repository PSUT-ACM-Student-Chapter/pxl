# `src/app/admin/` — admin panel (`/admin`)

Only admins (`users.is_admin`) can open it; the page **and** every action call `requireAdmin()`.

| File | What |
| --- | --- |
| `page.tsx` | Panel: sync status, season start, allowlist, members table, club badges |
| `actions.ts` | Server actions (all zod-validated): |
| | `syncNow` — full sync now (problemset + everyone) |
| | `setSeasonStart` — the date "most improved" counts from (empty = automatic semester start) |
| | `addToAllowlist` / `removeFromAllowlist` — let non-student emails sign in (alumni, trainers) |
| | `updateMember` — ban/unban, hide/unhide, make/remove admin, **unlink** (removes handle, solves, rating history and automatic badges). You can't ban or demote yourself |
| | `createClubBadge` / `awardClubBadge` / `revokeClubBadge` / `deleteClubBadge` — committee-awarded badges |
| `forms.tsx` | Client forms for the actions above (show success/error messages) |

How someone becomes admin: their email is in the `ADMIN_EMAILS` env var (applied when they sign in), or an
existing admin presses **make admin** on them here.
