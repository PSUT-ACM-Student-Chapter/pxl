# `@pxl/policy` — Cross-App Policy Engine & Signed Tokens

Zero-dependency internal workspace package (`"sideEffects": false`) shared across **PXL Arena** (`apps/arena`), **PXL Reviews** (`apps/reviews`), and **PXL IDE** (`apps/ide`).

## Entry Points

| Import | Runtime | Contents |
| --- | --- | --- |
| `@pxl/policy` | Universal (browser & Node) | Re-exports `engine` + `catalog` (never pulls `node:crypto` into browser bundles) |
| `@pxl/policy/engine` | Universal | Pure `evaluatePolicy`, `normalizeAudienceRule`, `isFeatureMode`, `validateRoleChange`, feature & capability decision types |
| `@pxl/policy/catalog` | Universal | Unified cross-app feature & capability catalogs (`ARENA_*`, `REVIEWS_*`, `IDE_*`, `CROSS_APP_*`), default chapter role presets, app projection helpers |
| `@pxl/policy/tokens` | Node.js only (`node:crypto`) | Versioned signed `PolicySnapshot` envelopes (`pxl-policy-snapshot:v1:`), `derivePolicyPullAuthToken`, and `derivePolicyPushAuthToken` (SSO tokens live in `@pxl/auth/server`) |

## Cross-App Control Plane Architecture

```text
  Arena (/admin?section=policy) — single source of truth (Postgres + kv:policy:version)
       │
       ├──► GET /api/policy/snapshot?app=reviews (Bearer PXL_SSO_SECRET, ETag 304, signed)
       ├──► POST reviews/api/policy/sync         (best-effort invalidation hint on save)
       │         └─► Reviews: 3-tier cache (RAM → Postgres policy_sync_cache → local fallback)
       │             • Central principals fail closed; student /r/[code] stays 100% anonymous
       │
       └──► GET /api/policy/snapshot?app=ide     (public, zero-PII, ETag 304, optional HMAC)
                 ├─► IDE server.mjs (server/policy.mjs) — gates /api/rooms & /ws/rooms/:id
                 └─► IDE browser (src/lib/policy.ts)    — localStorage cache + /api/ide/contest/active
```

## Feature Modes & Schedule Semantics

- **Modes (`FEATURE_MODES`):** `"enabled"` | `"targeted"` | `"read_only"` | `"disabled"`.
- **Schedules (`startsAt`, `endsAt`):** Applied across all non-disabled modes using a half-open window `[startsAt, endsAt)` — open when `now >= startsAt` and `now < endsAt` (`now >= endsAt` is closed).
- **Decisions (`FeatureDecision`):** `{ access: "full" | "read_only" | "hidden", mode, visible, writable, message, reason }`.
- **Catalog namespaces:**
  - `arena.*` — Arena pages, competitions, coaching, training, shop, forms, ICPC.
  - `reviews.*` — Lecture reviews, trainer portal, moderation, exports, admin access.
  - `ide.*` — `ide.public_run`, `ide.workspaces`, `ide.collab`, `ide.contest_mode`, plus capabilities `ide.unlimited_runs` and `ide.contest_host`.

## Security Boundaries

- **Google OAuth**, **database tables/queries**, and **host-only session cookies** intentionally remain inside each app (never in `@pxl/policy`).
- Every token helper takes an explicit per-app `secret` and enforces `aud` + protocol domain separation (`pxl-sso:v1:` vs `pxl-policy-snapshot:v1:` vs `pxl-policy-push:v1:`).
- Snapshot tokens are HMAC-signed base64url JSON (integrity, not confidentiality):
  - `app=reviews` snapshots carry staff `principals` and **must stay strictly server-to-server** (`Authorization: Bearer`).
  - `app=ide` snapshots are **zero-PII** (`roles: []`, no `principals`, only `ide.*` feature switches) and safe for browser caching.

## Running Tests

Unit tests live in `src/*.test.ts` and are executed automatically by `npm test` inside `apps/arena`, `apps/reviews`, and `apps/ide`:

```bash
cd apps/arena && npm test
cd apps/reviews && npm test
cd apps/ide && npm test
```
