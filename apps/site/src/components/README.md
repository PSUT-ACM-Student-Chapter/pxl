# src/components/

React components. All are **server components** (rendered to HTML at build time, no JavaScript sent to the
browser) except the ones marked "client", which need a bit of JavaScript for interactive tabs or seasonal effects.

## Building blocks

| File | What it is |
| --- | --- |
| `Window.tsx` | The retro "app window" box: navy title bar with a ▣ icon and two dots, then the content. Used for most panels (`OUR_STORY.TXT`, `FAQ.TXT`, …) |
| `SectionHead.tsx` | Every section's heading: `> kicker` line, pixel-font title, optional intro. Its `id` is the anchor the nav links to |
| `Pxl.tsx` | PXL, the chapter mascot, drawn as a 16×18 pixel-art SVG. `mood` (`idle`, `happy`, `think`, `wow`) changes the mouth; `animate` makes him bob and blink |
| `Committees.tsx` (client) | `PlayerCard`: one member (photo or initials, name, role, LinkedIn link). `PastCommittees`: year tabs over all earlier committees |
| `Storyline.tsx` (client) | The "Our story" timeline: year tabs on the left (★ per highlight), that year's moments on the right |
| `LookFx.tsx` (client) | Idle-loads `src/lib/look-fx.ts` for seasonal/holiday PXL outfits, drifting sprites, Halloween ghost, and synthesized music/SFX dock |

## Page sections: `sections/`

One file per section of the home page, in the order `src/app/page.tsx` renders them:

| File | Section |
| --- | --- |
| `Hero.tsx` | Title, CTA buttons, the PXL.EXE window, stats bar and the scrolling highlights ticker |
| `About.tsx` | Who we are: story and mission |
| `Programs.tsx` | What we do: one card per program |
| `Apps.tsx` | Cards for PXL Arena and PXL Reviews, plus the live "NEXT ROUNDS" list (receives the contests from `page.tsx`) |
| `HallOfFame.tsx` | The HIGH SCORES table and the photo gallery (the photo list is at the top of the file) |
| `Story.tsx` | Wraps `Storyline` with the timeline data |
| `Team.tsx` | Current committee (group photo `public/photos/committee-{year}.webp` + cards) and past committees |
| `ContestArchive.tsx` | Four windows of contest links: Marathons, Mini Marathons, Contests, Groups |
| `Join.tsx` | The three "join" steps and the FAQ |
| `Contact.tsx` | Social buttons and the map link |

The text and lists these show come from `src/data/`; change content there, not here.

## Conventions

- Styling is Tailwind classes plus the shared classes in `src/app/globals.css`. Thick `border-[3px] border-ink`
  edges and hard offset shadows (`shadow-pixel-sm`) give the pixel look; reuse them rather than inventing new ones.
- Images use plain `<img>` (photos in `public/` are already sized for the web), with an
  `eslint-disable-next-line @next/next/no-img-element` comment above each.
- Decorative glyphs (▣, ▶, ★) get `aria-hidden`; every section has `aria-labelledby` pointing at its heading.
- To add a section: create `sections/MySection.tsx` starting with `<SectionHead id="my-section" …/>`, wrap it in
  `<section aria-labelledby="my-section-h">`, add it to `page.tsx`, and add `#my-section` to `NAV` in `layout.tsx` if
  it should be in the header.
