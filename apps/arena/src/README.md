# `src/` — application code

| Folder / file | What's in it |
| --- | --- |
| [`app/`](app/README.md) | Next.js App Router: every page, server action and route handler (incl. `/api/health`, `/api/cron/*`, `/admin`). Thin: it reads the request, calls `lib/`, renders. |
| [`lib/`](lib/README.md) | All business logic (Codeforces sync, scoring, boards, duels, tournaments, quests, HIIT, coaching, training, forms, notifications, Piston IDE runner, test accounts, auth). Start here to change a rule. |
| [`components/`](components/README.md) | Shared React components used by several pages (windows, charts, avatars, forms, notifications, test-mode banner). |
| [`db/`](db/README.md) | Drizzle schema (all 53 tables) and the database client. |
| `proxy.ts` | Runs before every page request (Next.js 16's replacement for `middleware.ts`): sets the Content-Security-Policy with a per-request nonce. |

Conventions:
- Import with the `@/` alias (`@/lib/sync`, `@/db`), which points at `src/`.
- Files that must never reach the browser start with `import "server-only";` (anything touching the DB, secrets
  or Codeforces). The build fails if a client component imports one.
- Server Components by default; `"use client"` only where there is interaction or timers.
- Comments explain *why* (a rule, a limit, a trap), not what the next line does.
