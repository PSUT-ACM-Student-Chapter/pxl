# `src/components/` — shared UI

| File | What it is |
| --- | --- |
| `Pxl.tsx` | **PXL**, the chapter mascot, drawn as pixel art on a 16×18 grid. Moods: `idle`, `happy`, `think`, `wow`. |
| `Window.tsx` | The retro "program window" frame (title bar + body) used for every panel |
| `Meter.tsx` | A 5-block "HP bar" for averages (green ≥ 4, amber ≥ 3, red below) |
| `SubmitButton.tsx` | Submit button that disables itself while saving (prevents double submits) |
| `ConfirmSubmit.tsx` | A destructive button that opens a confirm dialog before submitting its form |
| `AlreadyReviewed.tsx` | "One review per lecture" message (full page, or the inner text used by the review form's pop-up) |
| `ActivityTable.tsx` | The activity-log table (admin log page and trainer pages) |
| [`portal/`](portal/README.md) | Screens shared by the admin panel and the trainer portal |

Styling uses Tailwind classes plus the retro classes defined in `src/app/globals.css` (`window`, `btn`,
`btn-ghost`, `btn-danger`, `field`, `label`, `crt`, `blink`…). Colours come from the theme there
(`navy`, `acm`, `ink`, `paper`, `phosphor`, `signal`, `amber`…).

Components without `"use client"` are Server Components (they can query the database); those with it run
in the browser and can only call Server Actions.
