# PXL IDE — PSUT ACM's online compiler

**Live:** https://ide.psutacm.com · **Monorepo:** `PSUT-ACM-Student-Chapter/pxl` (`apps/ide`)

A free online compiler for **C++ 20, Java 21 and Python 3**: write code, give it input, press ▶ Run. No sign-up,
no Codeforces link. Part of the PSUT ACM apps:

| App | URL | Folder |
| --- | --- | --- |
| Landing page | https://psutacm.com | `apps/site` |
| PXL Arena | https://arena.psutacm.com | `apps/arena` |
| PXL Reviews | https://reviews.psutacm.com | `apps/reviews` |
| **PXL IDE** (this app) | https://ide.psutacm.com | `apps/ide` |

## Features & how it works

- **Editor & layout (`src/components/Compiler.tsx`, `Editor.tsx`):** Next.js standalone app with a CodeMirror 6 editor,
  collapsible/resizable File Explorer sidebar, file tabs, language picker (C++ 20, Java 21, Python 3), stdin box,
  optional expected output with line-by-line diff (`OutputDiff.tsx`), and clickable compiler/runtime diagnostics
  (`src/lib/ide-diagnostics.ts`).
- **Browser-local files & 30-day Trash:** Files live in `localStorage` (up to 30 files). Nothing about the visitor or
  their code is stored on a server. Deleted files go to a **30-day Trash** (up to 20 items) with an undo toast,
  restore, individual purge, and empty trash.
- **File upload & drag-and-drop:** Drag files onto the IDE or pick from disk; validated up to 500 KB for
  `.cpp`/`.cc`/`.cxx`/`.h`/`.hpp`/`.c`, `.java`, and `.py`.
- **Custom starter templates (`PrefsMenu`):** Save a custom default template per language in `localStorage`
  (`pxl-ide:templates`) and reset any file back to its template.
- **Presentation mode (`Alt+P`):** Hides the chrome, explorer, and status bar for live demos/lectures, with `A−`/`A+`
  font size controls (16–36 px) and a collapsible I/O drawer (`Alt+J`).
- **Top-level Share (`Alt+S`):** Packs the file into the URL `#hash` (deflate + base64url, `src/lib/share.ts`). The
  hash never leaves the browser; opening a shared link imports a copy of the file.
- **Themes, study timer & PXL:** 11 color themes (`src/lib/themes.ts` + pre-paint `themeScript`), per-file daily study
  timer (`IdeTimer.tsx`, with optional auto-start), and seasonal PXL mascot outfits (`LookFx.tsx`).
- **Keyboard shortcuts:** `Ctrl/⌘+Enter` run · `Alt+N` new file · `Alt+B` toggle explorer · `Alt+J` toggle I/O ·
  `Alt+P` presentation mode · `Alt+S` share · `Alt+D` download · `Esc` exit presentation/modals.
- **Running code (Pyodide + self-hosted Piston):**
  - **Python 3** runs **in-browser first via Pyodide WASM** in a Web Worker (`src/lib/pyodide-runner.ts`, 5 s worker
    timeout), falling back to the Arena runner if the CDN is unavailable.
  - **C++ 20, Java 21, and Python fallback** call `POST https://arena.psutacm.com/api/ide/public-run`
    (`apps/arena/src/app/api/ide/public-run/route.ts`), which executes code inside the VPS's self-hosted **Piston**
    container (`pxl-piston`, isolated Linux namespaces/cgroups, no network, 5 s run timeout, memory caps).
  - That endpoint only accepts calls from allowed origins (CORS, `PUBLIC_IDE_ORIGINS` in Arena) and caps each network
    at 400 runs/hour. Each run is recorded anonymously (an HMAC of network + day; no IP stored) and tracked in Arena's
    `/admin` → **IDE**.
- **Shared protocol & files:** Languages, starter code, limits, comparison helpers, and Arena ↔ IDE wire types live
  in `packages/pxl-ide-protocol` (`@pxl/ide-protocol`, re-exported by `src/lib/ide.ts`); UI components (`Editor.tsx`,
  `OutputDiff.tsx`, `IdeTimer.tsx`) remain app-local.
- **Strict CSP (`next.config.ts`):** Only allows `connect-src` to `'self'`, the Arena run origin, and `cdn.jsdelivr.net`
  (for Pyodide), with `frame-ancestors 'none'`.

## Local development

```bash
npm install
npm run dev            # http://localhost:3000 (C++/Java run on arena.psutacm.com; Python runs in-browser)
```

To run C++/Java against a local Arena instead: start `apps/arena` locally (`IDE_LOCAL_RUNNER=1 npm run dev -- -p 3100`),
then `NEXT_PUBLIC_RUN_URL=http://localhost:3100/api/ide/public-run npm run dev`. Arena accepts any `localhost` origin
in development.

| Command | What it does |
| --- | --- |
| `npm run lint` | ESLint |
| `npm run typecheck` | Next's route types, then `tsc --noEmit` |
| `npm test` | Unit tests in `src/lib/*.test.ts` (share links, error parsing, file/template helpers) |

`lightningcss` is pinned to `1.32.0` in `overrides`: 1.33's native module doesn't load in this Next.js version.

## Deploying (VPS / Coolify)

Deployed on our VPS as the **`ide`** Coolify application built from `apps/ide/Dockerfile` (`output: "standalone"`,
Node 24, healthcheck on `/api/health`). See [`infra/DEPLOY.md`](../../infra/DEPLOY.md) for the full server setup.

- **CI/CD (`.github/workflows/ide.yml`):** runs `lint`, `typecheck`, and `test` on every push touching `apps/ide/**`.
  On `main`, triggers Coolify's deploy webhook using `COOLIFY_TOKEN` and `COOLIFY_IDE_WEBHOOK` (Coolify Auto Deploy is
  **OFF**).
- **Domain:** `ide.psutacm.com` points to the VPS IP in Porkbun DNS; Coolify's Traefik proxy handles HTTPS.

| Env var | Needed | What |
| --- | --- | --- |
| `NEXT_PUBLIC_RUN_URL` | no (Build Variable in Coolify) | Where C++/Java code runs (default `https://arena.psutacm.com/api/ide/public-run`) |
