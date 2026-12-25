# `src/app/` — routes and Server Actions

Next.js App Router: every folder is a URL segment, `page.tsx` renders it, `layout.tsx` wraps everything
below it, `route.ts` is a plain HTTP handler. Folders in `(parentheses)` are **route groups** — they
share a layout but don't appear in the URL. `[name]` is a URL parameter.

## Route map

| URL | File | Who | What |
| --- | --- | --- | --- |
| `/` | `page.tsx` + `JoinForm.tsx` | anyone | Landing page: type the live code from the projector |
| `/j/<code>` | `j/[token]/route.ts` | anyone | Where the projector QR points: checks the live code, grants the review pass, redirects to `/r/<lecture code>` |
| `/r/<code>` | `r/[code]/page.tsx` + `ReviewForm.tsx` | students with a pass | The review form (or "closed" / "already reviewed" / "enter the code") |
| `/thanks` | `thanks/page.tsx` | anyone | After submitting |
| `/privacy` | `privacy/page.tsx` | anyone | What is and isn't stored — the public promise to students |
| `/export` | `export/route.ts` | admins, trainers | CSV download; `?portal=admin\|trainer[&trainer=<id>][&lecture=<id>][&semester=<slug>]` |
| `/invite/<token>` | `invite/[token]/` | invited trainer | Choose a password (one-time link) |
| `/api/health` | `api/health/route.ts` | Docker / Coolify | Container readiness check (`SELECT 1` against Postgres) |
| `/api/policy/sync` | `api/policy/sync/route.ts` | Arena (HMAC Bearer) | Receives best-effort policy invalidation hints from Arena and refreshes the local 3-tier `@pxl/policy` cache |
| `/trainer/…` | [`trainer/`](trainer/README.md) | trainers | Trainer portal |
| `/admin/…` | [`admin/`](admin/README.md) | committee | Admin panel |

## Other files here

| File | What it is |
| --- | --- |
| `layout.tsx` | Root layout: fonts, header ("staff login"), `<TestModeBanner />`, `<LookFx />` (seasonal effects), footer, metadata |
| `globals.css` | Tailwind v4 theme (chapter colours, pixel fonts) and the retro classes: `.window`, `.btn`, `.field`, `.crt`, `.checker`… |
| `actions.ts` | Student Server Actions: `joinLecture` (check a typed live code) and `submitReview` (validation, pass check, duplicate check, comment filter, attendance cap) |
| `lecture-actions.ts` | Lecture Server Actions shared by admins and trainers: create, close/reopen, attendance, live code batch + QR, delete, report a comment |
| `error.tsx`, `not-found.tsx` | Friendly error and 404 pages |
| `icon.svg`, `favicon.ico`, `apple-icon.png` | Browser tab / home-screen icons (the amber PXL face) |

Server Actions are public POST endpoints: each one checks who is calling (`requireAdmin`,
`requireTrainer`, `requireLectureScope` from `src/lib/`) before doing anything.
