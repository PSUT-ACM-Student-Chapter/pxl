# public/

Files served as-is from the site root: `public/photos/img4.jpg` is `https://psutacm.com/photos/img4.jpg`.
Everything here is public, including this README, so never put private files here.

Images are **not** resized by Next.js (`images.unoptimized` in `next.config.ts`), so resize them before adding them.

| Folder | What's in it | Size |
| --- | --- | --- |
| `committee/` | One photo per committee member, named `{year}-{first}-{last}.jpg` (lower-case, dashes), referenced from `src/data/committees.json` | 320 × 320 JPG, under ~60 KB |
| `photos/` | Contest and event photos (`img1–4` in the Hall of fame, `bigtech-qa` in the 2022 timeline) and the committee group photos `committee-{year}` (only the current committee's is shown; older ones are kept for reference). The page shows the `.webp` copies (`cwebp -q 80`, about half the size); the `.jpg` originals stay, and `img4.jpg` is the link-preview image (set in `src/app/layout.tsx`) | about 1368 × 600 JPG + WebP |
| `brand/` | Logos: `acm-psut-white.svg` (chapter logo, in the footer), `acm-psut.svg` (dark version, currently unused, for light backgrounds), `psut.svg` (university logo, turned white in the footer) | SVG |
| `.well-known/` | `security.txt`: who to contact about security problems, for psutacm.com and both apps. **Update its `Expires:` date every year** | |

The tab icons are not here; they are `icon.svg`, `favicon.ico` and `apple-icon.png` in `src/app/`.
