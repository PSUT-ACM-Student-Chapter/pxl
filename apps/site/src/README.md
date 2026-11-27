# src/

All the code and content of the site. Imports use the `@/` alias for this folder (`@/data/site` is
`src/data/site.ts`), set in `tsconfig.json`.

| Folder | What's in it |
| --- | --- |
| [`app/`](app/README.md) | Next.js App Router entry: the one page, the layout (header/footer/metadata), global CSS, icons, robots and sitemap |
| [`components/`](components/README.md) | React components: shared building blocks and one component per page section |
| [`data/`](data/README.md) | **The content.** Committees, timeline, contests, programs, FAQ, links. Most updates only touch this folder |
| [`lib/`](lib/README.md) | Helpers: reading the Arena's contest calendar (`upcoming.ts`) and holiday effects (`look-fx.ts`) |

Rule of thumb: **words, people and links go in `data/`; layout and styling go in `components/`.**
