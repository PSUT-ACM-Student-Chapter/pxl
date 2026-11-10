# `src/` — application code

| Folder | What's inside |
| --- | --- |
| [`app/`](app/README.md) | Every URL of the site (Next.js App Router): pages, layouts, route handlers, and the Server Actions that change data |
| [`components/`](components/README.md) | Reusable UI: the PXL mascot, retro windows, buttons, and the screens shared by the admin panel and the trainer portal |
| [`lib/`](lib/README.md) | Logic with no UI: auth, permissions, statistics, the comment filter, CSV export, rate limiting |
| [`db/`](db/README.md) | The database schema (tables) and the database client |

Imports use the `@/` alias for this folder (`import { db } from "@/db"`), configured in `tsconfig.json`.

Server-only code (anything touching the database, cookies or secrets) starts with
`import "server-only"`, so it fails the build if a client component ever imports it.
