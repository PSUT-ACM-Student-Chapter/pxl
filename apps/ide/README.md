# PXL IDE — PSUT ACM's Online Compiler & Collaborative Workspace

**Live:** https://ide.psutacm.com · **Monorepo:** `PSUT-ACM-Student-Chapter/pxl` (`apps/ide`)

A free online compiler and collaborative coding workspace for **C++ 20, Java 21, and Python 3**: write code, run against custom or sample tests, collaborate in live Yjs rooms, sync workspaces to your PXL Arena account, or compete in ICPC Contest Mode. Part of the PSUT ACM apps:

| App | URL | Folder |
| --- | --- | --- |
| Landing page | https://psutacm.com | `apps/site` |
| PXL Arena | https://arena.psutacm.com | `apps/arena` |
| PXL Reviews | https://reviews.psutacm.com | `apps/reviews` |
| **PXL IDE** (this app) | https://ide.psutacm.com | `apps/ide` |

## Features & How It Works

- **Editor & layout (`src/app/Compiler.tsx`, `src/components/Editor.tsx`):** Next.js 16 standalone app served by a custom Node HTTP + WebSocket server (`server.mjs`), with a CodeMirror 6 editor (plus optional Vim mode), virtual folders, collapsible/resizable File Explorer, file tabs, language picker (C++ 20, Java 21, Python 3), stdin/expected I/O with line-by-line diff (`OutputDiff.tsx`), and clickable compiler/runtime diagnostics (`src/lib/ide-diagnostics.ts`).
- **Browser-local files, optional Arena Cloud Sync & 30-day Trash:** Anonymous visitors keep everything in `localStorage` (up to `50` files / `30` trash items, limits shared via `IDE_WORKSPACE_LIMITS` in `@pxl/ide-protocol/workspace`). Signed-in PXL Arena members automatically sync files, folders, templates, history, and trash across devices via Arena's `GET/PUT/PATCH /api/ide/workspace` with gzip compression and optimistic-concurrency `409` conflict merging.
- **Snapshot links & Live Collaborative Rooms (`/r/[id]`):**
  - **Snapshot Share (`Alt+S`):** Packs a file into the URL `#hash` (deflate + base64url, `src/lib/share.ts`) so nothing leaves the browser.
  - **Live Rooms (`server.mjs`, `server/rooms.mjs`, `server/store.mjs`):** Real-time multi-user Yjs rooms over WebSockets (`/ws/rooms/:id`) persisted in Postgres (`ide_rooms`) with roles, password protection, and live peer presence.
- **Contest Mode & ICPC Cockpit (`src/components/IcpcCockpit.tsx`, `src/lib/contest-mode.ts`, `src/lib/icpc-cockpit.ts`):** Integrates directly with Arena's Contest Mode (`/api/ide/contest/active`, `/events`) and ICPC Contest Cockpit (`/api/icpc/[slug]/{state,submit,clarifications,scoreboard}`) with sample verification gates, idempotent `clientDedupKey` submissions, problem statement PDFs, and configurable restriction flags (`IdeContestRestrictions`).
- **Central Policy Gating (`@pxl/policy`):**
  - **Server (`server/policy.mjs`, `GET /api/policy`):** Polls Arena's zero-PII ETag/HMAC public snapshot (`GET /api/policy/snapshot?app=ide`) with stale-while-revalidate, exponential backoff, and offline open defaults. Gates `/api/rooms` and live `/ws/rooms/:id` joins/mutations/sync on `ide.collab` (closing active sockets with terminal code `4403` when disabled, or locking writes in `read_only` mode).
  - **Browser (`src/lib/policy.ts`):** Caches public snapshots in `localStorage`, merges authenticated per-user policy & capabilities (`ide.unlimited_runs`, `ide.contest_host`) from `/api/ide/contest/active`, and renders accessible Calm Retro paused/read-only banners and muted amber Run/Test controls across light and dark themes.
- **Running code (Pyodide + Arena `pxl-worker` fleet / Piston fallback):**
  - **Python 3** runs **in-browser first via Pyodide WASM** in a Web Worker (`src/lib/pyodide-runner.ts`, 5 s timeout), falling back to Arena if needed.
  - **C++ 20, Java 21, and Python fallback** call `POST https://arena.psutacm.com/api/ide/public-run`, which routes to the primary native `pxl-worker` fleet (with optional Piston fallback via `IDE_RUNNER_URL`). Enforces `ide.public_run`, per-network / team / global limits (`ide.unlimited_runs` bypasses the per-network cap), and Contest Protection Mode shedding.
- **Shared workspace packages:**
  - `@pxl/ui` — Calm Retro UI primitives & design tokens.
  - `@pxl/policy` — Cross-app policy evaluator & `ide.*` feature catalog.
  - `@pxl/ide-protocol` — Single source of truth for `ide.ts` (languages, limits, templates, judge diff, stopwatch helpers) and Arena ↔ IDE wire contracts (`contest`, `workspace`, `icpc`).
- **Themes, study timer, presentation mode & keyboard shortcuts:** 11 color themes (`src/lib/themes.ts`), per-file daily study timer (`IdeTimer.tsx`), Presentation Mode (`Alt+P`), File Upload (`.cpp/.cc/.cxx/.h/.hpp/.c/.java/.py`, 500 KB max), `Ctrl/⌘+Enter` run, `Alt+N` new file, `Alt+B` explorer, `Alt+J` I/O, `Alt+S` share, `Alt+D` download.

## Local Development

```bash
npm install
npm run dev            # http://localhost:3000 (Python runs in-browser; C++/Java call arena.psutacm.com)
```

To run C++/Java, cloud sync, and live central policy gating against a local Arena instead: start `apps/arena` locally (`IDE_LOCAL_RUNNER=1 npm run dev -- -p 3100`), then start IDE with `NEXT_PUBLIC_RUN_URL=http://localhost:3100/api/ide/public-run npm run dev` (Arena accepts `localhost` origins in development). See [`LOCAL_DEV.md`](../../LOCAL_DEV.md) for testing signed policy snapshots locally with `PXL_SSO_SECRET`.

| Command | What it does |
| --- | --- |
| `npm run lint` | ESLint |
| `npm run typecheck` | Next's route types (`next typegen`), then `tsc --noEmit` |
| `npm test` | Unit tests in `src/lib/*.test.ts` + shared `packages/pxl-policy/src/*.test.ts` & `packages/pxl-ide-protocol/src/*.test.ts` |
| `npm run build` | Production Next.js standalone build |

`lightningcss` is pinned to `1.32.0` in `overrides`: 1.33's native module doesn't load in this Next.js version.

## Deploying (VPS / Coolify)

Deployed on our VPS as the **`ide`** Coolify application built from `apps/ide/Dockerfile` (`output: "standalone"`, Node 24, custom `server.mjs`, healthcheck on `/api/health`). See [`infra/DEPLOY.md`](../../infra/DEPLOY.md) for the full server setup.

- **CI/CD (`.github/workflows/ide.yml`):** Runs `lint`, `typecheck`, and `test` on every push touching `apps/ide/**`, `packages/pxl-ui/**`, `packages/pxl-policy/**`, or `packages/pxl-ide-protocol/**`. On `main`, builds & pushes `pxl-ide:latest` to GHCR and triggers Coolify's deploy webhook using `COOLIFY_TOKEN` and `COOLIFY_IDE_WEBHOOK` (Coolify Auto Deploy is **OFF**).
- **Domain:** `ide.psutacm.com` points to the VPS IP in Porkbun DNS; Coolify's Traefik proxy handles HTTPS.

| Env var | Needed | What |
| --- | --- | --- |
| `NEXT_PUBLIC_RUN_URL` | no (Build Variable) | Arena runner URL (default `https://arena.psutacm.com/api/ide/public-run`) |
| `DATABASE_URL` | for live rooms | Postgres connection string (`ide_prod`) for persistent collaborative Yjs rooms (`ide_rooms`) |
| `PXL_SSO_SECRET` | optional (recommended) | Shared 32+ char HMAC secret matching Arena so `server.mjs` verifies signed `/api/policy/snapshot?app=ide` tokens |
| `IDE_POLICY_SNAPSHOT_URL` | optional | Override pull URL for server-side IDE policy snapshots (recommended internal Docker URL: `http://pxl-arena-prod:3000/api/policy/snapshot?app=ide`) |
| `POSTHOG_KEY`, `POSTHOG_HOST` | optional | PostHog UI analytics proxy via `/ingest` (code, I/O, and `#hash` share links are always masked/stripped) |
