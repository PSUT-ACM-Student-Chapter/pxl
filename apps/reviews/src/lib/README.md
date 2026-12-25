# `src/lib/` — logic without UI

Files that start with `import "server-only"` touch the database, cookies or secrets and can't be
imported by client components. `trend.ts`, `criteria.ts`, `csv.ts`, `dates.ts`, `use-kept-form.ts`,
`look-fx.ts`, `semester-slug.ts`, and `test-presets.ts` are client-safe.

## Accounts, sessions and permissions

| File | What it does |
| --- | --- |
| `auth.ts` | Admin and trainer sessions (signed cookies checked against `session_version`): `currentAdmin`, `requireAdmin`, `currentTrainer`, `requireTrainer`, start/end session, first-admin setup password |
| `access.ts` | Who may manage a trainer or lecture: `requireTrainerScope`, `requireLectureScope` (admins: anything; trainers: only their own, others get a 404) |
| `policy.ts`, `policy-sync.ts`, `policy-sync-core.ts` | Shared `@pxl/policy` evaluation and resilient 3-tier `PolicySyncController` (in-memory → Postgres `policy_sync_cache` → local DB fallback) synced from Arena via push hints + ETag pull |
| `password.ts` | scrypt hashing, `NewPassword` rules, `verifyLogin` (same timing for known and unknown emails) |
| `crypto.ts` | `hmac` (keyed with `APP_SECRET`), constant-time `safeEqual`, random lecture codes and ids |
| `cookie-options.ts` | The settings every cookie uses (httpOnly, secure in production, SameSite=Lax) |
| `db-errors.ts` | `isUniqueViolation(e, index)`: was this a unique-index clash (read from the driver error Drizzle wraps)? |
| `rate-limit.ts` | Per-network limits for reviews, wrong codes and failed logins, stored as hashed fixed-window counters |
| `audit.ts` | `audit()` writes one activity-log entry (never for student reviews, never comment text) |
| `activity.ts` | Reads the activity log: plain-language descriptions, categories, filters, pagination |
| `test-accounts.ts` | Ephemeral sandboxed test admins & trainers: creation, seeding lectures/reviews, impersonation, `interceptTestAdmin` → `test_reactions`, expiration cleanup |
| `test-presets.ts` | Pure preset templates and seed helpers for ephemeral test accounts |

## Students, lectures and semesters

| File | What it does |
| --- | --- |
| `live-code.ts` | The rotating projector code (HMAC of lecture + 30-second window), `liveCodeBatch` (pre-generates 30 codes / 15 min for local rotation), finding the lecture for a typed code, and the 45-minute review pass cookie |
| `anon.ts` | The anonymous browser id and the per-lecture `submission_key` that blocks double reviews |
| `criteria.ts` | The rating questions, difficulty options, levels, the 30-minute review window, `acceptingReviews()` |
| `moderation.ts` | `isOffensive()` — the English/Arabic/Franco comment filter (normalisation, disguise handling, matching). Header comment explains the layers. |
| `moderation-words.ts` | The word and phrase lists the filter matches against. Edit these, not the matcher; instructions at the top. |
| `semesters.ts` | Semester archive queries, active semester resolution, starting a new semester, renaming |
| `semester-slug.ts` | Pure semester slug generation and formatting helpers |

## Statistics, caching and exports

| File | What it does |
| --- | --- |
| `stats.ts` | SQL aggregates: trainer overview, per-lecture stats, attendance charts, comments (random order), moderation queue, suspicious attendance, per-lecture overall averages for sparklines; small formatters |
| `cache.ts` | `unstable_cache` + `revalidateTag` wrappers for dashboard/semester stats |
| `trend.ts` | `lectureTrend()` — improving / steady / dipping, comparing a trainer's first and latest lectures (pure, unit-tested) |
| `export.ts` | Builds the reviews CSV (shuffled, no identifying data, held/hidden comments masked for trainers, optional semester filter) |
| `csv.ts` | CSV encoding that's safe in Excel (formula injection escaped, BOM for Arabic) and the download response |

## Small helpers

| File | What it does |
| --- | --- |
| `base-url.ts` | The site's public URL for QR codes and invite links (`NEXT_PUBLIC_APP_URL`, else the request host) |
| `dates.ts` | Date/time formatting in Amman time |
| `use-kept-form.ts` | Client hook: like `useActionState`, but the form keeps what was typed when the server returns an error |
| `look-fx.ts` | Seasonal/holiday visual & audio effects (drifting sprites, music/SFX dock), kept in sync with Arena and Site |

## Tests

`npm test` runs every `*.test.ts` here plus `packages/pxl-policy/src/*.test.ts` with Node's test runner:

- `policy-sync.test.ts` — 3-tier policy sync cache, ETag 304, anti-rollback versioning, push invalidation, and offline fallback.
- `moderation.test.ts` — generates thousands of disguised spellings of offensive words and checks a corpus
  of normal feedback full of "trap" words, plus two blind red-team sets in [`__fixtures__/`](__fixtures__/README.md).
- `trend.test.ts` — the progress verdict rules.
- `criteria.test.ts` — rating questions and 30-minute review window rules.
- `db-errors.test.ts` — Postgres unique-violation error extraction.
- `semester-slug.test.ts` — semester slug normalization.
- `test-presets.test.ts` — ephemeral test-account preset generation.
