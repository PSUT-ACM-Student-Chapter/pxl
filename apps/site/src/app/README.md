# src/app/

The Next.js App Router folder. Every file here has a special meaning to Next.js, so file names matter.

| File | What it does |
| --- | --- |
| `page.tsx` | The home page, and the only page. Lists the sections in order (each one is in `src/components/sections/`), fetches the upcoming contests, and sets `revalidate = 3600`: the page is static but rebuilt in the background at most once an hour |
| `layout.tsx` | Wraps every page: `<html>`, fonts, `<head>` metadata (title, description, Open Graph/Twitter preview using `public/photos/img4.jpg`), the sticky navy header with section links and the ARENA button, `<LookFx />` (seasonal effects), and the footer |
| `globals.css` | Tailwind v4 import, the **theme tokens** (`@theme`: colours and fonts, e.g. `bg-navy`, `text-acm`, `font-pixel`), and the shared pixel-art classes (`.window`, `.crt`, `.btn`, `.marquee`, `.pixel-frame`, `.lift`, …). Animations are turned off for visitors with "reduce motion" on |
| `api/health/route.ts` | Container readiness endpoint (`GET /api/health` → `{ ok: true }`) used by Docker and Coolify |
| `icon.svg` | Browser tab icon (the blue PXL face) |
| `favicon.ico` | The same icon for older browsers (16/32/48 px) |
| `apple-icon.png` | 180 × 180 icon for iPhone/iPad home screens |
| `robots.ts` | Generates `/robots.txt` (allow everything, points to the sitemap) |
| `sitemap.ts` | Generates `/sitemap.xml` (just `https://psutacm.com`) |

## Adding a navigation link

The header links are the `NAV` list in `layout.tsx`. Each `#anchor` must match the `id` passed to `SectionHead` in
the section component.

## Changing colours or fonts

Change the `--color-*` / `--font-*` values in the `@theme` block of `globals.css`; every Tailwind class that uses
them (`bg-acm`, `border-ink`, …) follows. The same palette is used by PXL Arena and PXL Reviews, so keep the three
in sync if you want them to keep matching.

## Adding a second page

Create `src/app/<name>/page.tsx`. It gets the same header and footer from `layout.tsx`. Add it to `sitemap.ts`. The
header links are `#anchors` on the home page, so use `/#about` etc. if they should work from the new page too.
