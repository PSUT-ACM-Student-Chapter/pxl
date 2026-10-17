# psutacm.com

Landing page of the **ACM PSUT Student Chapter**, in the same PXL pixel style as
[PXL Arena](https://arena.psutacm.com) and [PXL Reviews](https://reviews.psutacm.com).

Content was carried over from the previous site (psutsc.acm.org).

## Updating content

Everything editable lives in `src/data/`:

| File | What |
|---|---|
| `committees.json` | Every committee by year. **The last entry is shown as the current committee.** Photos go in `public/committee/` (square-ish, ~320px). |
| `timeline.ts` | The storyline (`TIMELINE`) and the Hall of Fame table (`HIGH_SCORES`). |
| `site.ts` | Mission text, stats, the highlights ticker, programs, FAQ, social links. |
| `contests.json` | The contest archive (marathons, mini marathons, contests, groups). |

The current committee's group photo is `public/photos/committee-2025.jpg`.

"Next rounds" is read live from the Arena's calendar feed (`/api/contests.ics`), refreshed every 15 minutes.

## Run locally

```sh
npm install
npm run dev
```

Pushing to `main` deploys to Vercel.
