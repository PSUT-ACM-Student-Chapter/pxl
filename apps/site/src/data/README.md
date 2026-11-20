# src/data/

**The site's content.** To change what the site says, you almost always only edit files in this folder (plus
photos in `public/`). Step-by-step recipes for the yearly updates are in the root README under
[Updating content each year](../../README.md#updating-content-each-year).

| File | Shown in | Shape |
| --- | --- | --- |
| `site.ts` | Most sections | Named lists and strings, see below |
| `timeline.ts` | Our story, Hall of fame | `TIMELINE` (years → moments) and `HIGH_SCORES` (table rows) |
| `committees.json` | Committee | One object per year, **oldest first; the last one is the current committee** |
| `contests.json` | Contest archive | Flat list of contest links |

## `site.ts`

| Export | Where it shows | Notes |
| --- | --- | --- |
| `ARENA_URL`, `REVIEWS_URL` | Header, apps, footer, join | The two apps' addresses. `ARENA_URL` is also where the contest calendar is read from |
| `SOCIAL` | Say hi, footer, "Follow us" step | `{ label, short, href }`. Keep Instagram first: the "Follow us" step links to entry 0 |
| `MAP_URL` | Say hi | Google Maps search link for PSUT |
| `STORY`, `MISSION` | Who we are | A paragraph, and a list of paragraphs |
| `STATS` | Navy bar under the hero | `{ value, label }`. Keep exactly four |
| `TICKER` | Scrolling amber bar | Short strings; it loops |
| `PROGRAMS` | What we do | `{ icon, title, text }`. `icon` is an emoji; cards are in a 4-column grid, so multiples of 4 look best |
| `FAQ` | FAQ.TXT | `{ q, a }`. Questions must be unique |

## `timeline.ts`

```ts
type Moment = { month: string; title: string; text?: string; list?: string[]; star?: boolean; photo?: string };
type Year = { year: number; moments: Moment[] };
```

- `TIMELINE` is **newest year first**, and the first year is the one open by default. Moments in a year are newest first.
- `star: true` marks a highlight: ★ on the card, and the year tab shows up to three stars.
- `photo` is a path in `public/` (e.g. `/photos/bigtech-qa.webp`), shown beside the text.
- `HIGH_SCORES` rows are `{ rank, who, what, year }`. Row 0 is highlighted in amber.

The timeline currently stops at 2022 (the last year on the old site). Add newer years at the top.

## `committees.json`

```json
[
  { "year": 2014, "members": [ { "name": "…", "role": "President", "photo": "/committee/2014-….jpg", "linkedin": "https://…" } ] },
  …
  { "year": 2025, "members": [ … ] }
]
```

- `year` is when the term starts (`2025` shows as "2025–26").
- `photo` and `linkedin` are optional. Without a photo the card shows the member's initials.
- Photos: 320 × 320 JPG in `public/committee/`, named `{year}-{first}-{last}.jpg`.
- Members show in the order listed, so put the president first.
- The current committee's group photo is read from `public/photos/committee-{year}.webp`, so add that file (and its `.jpg` original) too.

The type for this data is `Committee` in `src/components/Committees.tsx`.

## `contests.json`

```json
{ "section": "Marathons", "name": "PSUT Coding Marathon IX", "year": "2022", "url": "https://codeforces.com/…" }
```

- `section` must be one of `Marathons`, `Mini Marathons`, `Contests`, `Groups` (spelled exactly; other values are not shown).
- `year` is a **string**. Use `""` when there is no year; those are listed last.
- Each window is sorted newest first, whatever order the file is in. The first "PSUT " in a name is left out on the page.
- `url` must be unique.

## Editing safely

- JSON is strict: double quotes only, commas between items but **not** after the last one, no comments.
- `npm run typecheck` (also run by CI on every push) catches broken JSON and wrong field names in `.ts` files.
- Curly quotes (“ ” ’) are fine in text, and the existing content uses them.
