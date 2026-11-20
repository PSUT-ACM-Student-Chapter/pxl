# PXL IDE — PSUT ACM's online compiler

**Live:** https://ide.psutacm.com · **Repo:** `PSUT-ACM-Student-Chapter/pxl-ide`

A free online compiler for **C++ 20, Java 21 and Python 3**: write code, give it input, press ▶ Run. No sign-up,
no Codeforces link. Part of the PSUT ACM apps:

| App | URL | Repo |
| --- | --- | --- |
| Landing page | https://psutacm.com | `psutacm-site` |
| PXL Arena | https://arena.psutacm.com | `pxl-arena` |
| PXL Reviews | https://reviews.psutacm.com | `pxl-reviews` |
| **PXL IDE** (this repo) | https://ide.psutacm.com | `pxl-ide` |

## How it works

- **The page** is a static Next.js app: a CodeMirror editor, a language picker, an input box (and an optional expected
  output to compare against), and the output with clickable compiler errors. `Ctrl/⌘+Enter` runs.
- **Files live in the visitor's browser** (`localStorage`, up to 30). Nothing about the visitor or their code is stored
  on a server.
- **Share** copies a link with the file packed into its `#hash` (deflate + base64url, `src/lib/share.ts`). The hash never
  leaves the browser; opening the link adds a copy of the file.
- **Running code** goes to PXL Arena: `POST https://arena.psutacm.com/api/ide/public-run` (code in
  `apps/arena/src/app/api/ide/public-run/route.ts`). It runs in the Arena's Vercel Sandbox (an isolated VM, no internet,
  5 s per run, memory caps). That endpoint only accepts calls from this site (CORS, `PUBLIC_IDE_ORIGINS` in the Arena),
  and only caps each network at 400 runs an hour (scripts can fake the origin; a whole lab shares one address). Each run is recorded anonymously (an HMAC of the visitor's network address and the day; no IP
  address is stored), and admins watch the totals in the Arena's /admin → IDE. Runs use the same free sandbox allowance
  as members' Arena IDE: if it runs out, both pause until next month.
- Languages, starter code and limits (`src/lib/ide.ts`) are copied from the Arena's `src/lib/ide.ts`: keep them in step.

## Local development

```bash
npm install
npm run dev            # http://localhost:3000, runs code on arena.psutacm.com
```

To run code against a local Arena instead: start pxl-arena locally (`IDE_LOCAL_RUNNER=1 npm run dev -- -p 3100`), then
`NEXT_PUBLIC_RUN_URL=http://localhost:3100/api/ide/public-run npm run dev`. The Arena accepts any `localhost` origin in
development.

| Command | What it does |
| --- | --- |
| `npm run lint` | ESLint |
| `npm run typecheck` | Next's route types, then `tsc --noEmit` |
| `npm test` | Unit tests in `src/lib/*.test.ts` (share links, error parsing) |

`lightningcss` is pinned to 1.32 in `overrides`: 1.33's native module doesn't load in this Next.js version.

## Deploying

Vercel project `pxl-ide` (PSUT ACM team). CI (`.github/workflows/ide.yml` (repo root)) checks every push and deploys `main` to
production once the `VERCEL_TOKEN` repository secret exists. The domain `ide.psutacm.com` is a CNAME to
`cname.vercel-dns.com` at the psutacm.com DNS provider.

| Env var | Needed | What |
| --- | --- | --- |
| `NEXT_PUBLIC_RUN_URL` | no | Where code runs (default `https://arena.psutacm.com/api/ide/public-run`) |
