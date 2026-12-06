# `src/app/auth/` — signing in and out

| Route | Method | What |
| --- | --- | --- |
| `/auth/google` | GET | Starts "Sign in with Google": stores state + PKCE verifier in a signed 10-minute cookie, redirects to Google (passes `hd=std.psut.edu.jo` on non-mobile browsers, omits it on mobile so the account picker shows signed-in accounts) |
| `/auth/google/callback` | GET | Google sends the user back here: verify state, exchange the code, check the ID token (`aud`, verified email, and `hd=std.psut.edu.jo` for student addresses), then `admit()` and `startSession()` |
| `/auth/dev` | POST | **Local development only** (`DEV_LOGIN=1` and not production): sign in as any email without Google |
| `/auth/logout` | POST | Deletes the session cookie (same-origin check so other sites can't log people out) |

Who may join is decided in `admit()` (`src/lib/auth.ts`): any `@std.psut.edu.jo` Google Workspace account, any email
on the admin allowlist (alumni, trainers), and the bootstrap admins in `ADMIN_EMAILS`. Banned accounts are refused.
New users land on `/me` to verify their Codeforces handle.

Google setup: Google Cloud Console → APIs & Services → Credentials → OAuth client (Web), redirect URIs
`https://arena.psutacm.com/auth/google/callback` and `https://dev-arena.psutacm.com/auth/google/callback`,
scopes `openid email profile`. Its id/secret are the `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` env vars.

Ephemeral test-account impersonation (`/admin?section=test-accounts`) is handled in `src/lib/auth.ts`
(`startTestSession` / `restoreReturnSession`, using a signed `arena_return_session` cookie).
