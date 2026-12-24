# `@pxl/policy` — Cross-App Policy Engine & Signed Tokens

Zero-dependency internal workspace package shared across PSUT ACM PXL web apps (`apps/arena`, `apps/reviews`, `apps/ide`).

## Entry Points

| Import | Runtime | Contents |
| --- | --- | --- |
| `@pxl/policy` | Universal (browser & Node) | Pure `evaluatePolicy`, `normalizeAudienceRule`, `isFeatureMode`, unified cross-app capability/feature catalogs (`ARENA_*`, `REVIEWS_*`, `IDE_*`, `CROSS_APP_*`), default chapter role presets, `validateRoleChange` |
| `@pxl/policy/engine` | Universal | Core policy evaluator & types |
| `@pxl/policy/catalog` | Universal | Cross-app capability/feature definitions & projection helpers |
| `@pxl/policy/tokens` | Node.js only (`node:crypto`) | HMAC-SHA256 SSO handoff tokens (Reviews & Judge Portal) and versioned signed `PolicySnapshot` envelopes |

## Security Boundaries
- **Google OAuth** and **database tables/queries** intentionally remain inside `apps/arena` (the identity & policy control plane).
- Every token helper takes an explicit per-app `secret` and enforces `aud` + protocol domain separation (`pxl-sso:v1:` vs `pxl-policy-snapshot:v1:`).
- Tokens are HMAC-signed base64url JSON (integrity, not confidentiality): snapshot tokens carrying `principals` (staff emails/names) must stay strictly server-to-server and never be sent to browsers.
