# `@pxl/auth`

Zero-dependency shared identity, SSO handoff, session cookie codec, and cross-origin auth helper package for the PXL monorepo.

## Entrypoints

| Import | Runtime | Contents |
| --- | --- | --- |
| `@pxl/auth` | Browser-safe (zero `node:*` imports) | Shared session & SSO types (`PxlSessionInfo`, `IdeSessionResponse`, `SsoErrorCode`, `SsoPromptMode`), safe redirect & origin validators (`sanitizeSafeNextPath`, `normalizeOrigin`, `isAllowedBrowserOrigin`), credentialed session probes (`probeArenaSession`, `probeArenaIdeSession`), and cross-tab auth sync (`broadcastAuthSync`, `subscribeAuthSync`). |
| `@pxl/auth/server` | Node.js only (`node:crypto`) | Unified HMAC-SHA256 SSO handoff tokens (`aud: "reviews" \| "judge" \| "ide" \| "analytics"`) with CSRF `state`, one-time `nonce`, and `exp`; shared `${id}.${version}.${expires}.${sig}` versioned session-cookie codec; canonical PXL CORS & SSO origin allowlist helpers; and `ssoNoStoreHeaders()`. |

## Boundary with `@pxl/policy`

- **`@pxl/auth`** owns **identity & sign-in** (who the user is, SSO handoffs, session cookies, CORS allowlists, client probes).
- **`@pxl/policy`** owns **roles, capabilities & feature flags** (what the user can do, signed policy snapshots).
- Neither package imports the other.
