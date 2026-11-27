# `src/app/trainer/` — trainer portal

| URL | Folder | What |
| --- | --- | --- |
| `/trainer/login` | `login/` | Email + password login |
| `/trainer` | `(portal)/page.tsx` | The trainer's dashboard: semester switcher (`?semester=<slug>`, `SemesterNav`), averages, progress chart, lecture list, new lecture form, CSV |
| `/trainer/lectures/<id>` | `(portal)/lectures/[id]/` | One of their lectures: stats, live code, attendance, open/close, visible comments, ⚑ report |
| `/trainer/lectures/<id>/present` | `(portal)/lectures/[id]/present/` | Full-screen projector view (code + QR) |

`(portal)/layout.tsx` requires a trainer session (`requireTrainer()`) and draws the portal nav. A trainer
only ever sees their own lectures: `requireLectureScope("trainer", id)` answers 404 for anyone else's.
Ephemeral test trainers (from `/admin/test-accounts`) use the same portal with `<TestModeBanner />` at the top.

`actions.ts`: `trainerLogin`, `trainerLogout`, and `acceptInvite` (used by `/invite/<token>`, which lives
in `src/app/invite/` because invited trainers have no session yet).

The pages are thin wrappers: the real screens are `TrainerDashboard`, `LectureDetail` and `PresentView` in
`src/components/portal/`, shared with the admin panel. Lecture actions are in `src/app/lecture-actions.ts`.
