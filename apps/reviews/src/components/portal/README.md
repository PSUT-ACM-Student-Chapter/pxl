# `src/components/portal/` — screens shared by admins and trainers

Admins and trainers look at the same lecture and trainer screens. Each component takes a
`portal: "admin" | "trainer"` prop that decides the links (`/admin/...` vs `/trainer/...`), which login
the Server Actions require, and what extra is shown to admins (held comments, moderation buttons).

**Callers must check access first** (`requireLectureScope` / `requireTrainer` / `requireAdmin`) — these
components trust the `lecture` / `trainer` they are given.

| File | Kind | What it is |
| --- | --- | --- |
| `TrainerDashboard.tsx` | server | A trainer's averages, `SemesterNav` archive banner, CSV link, progress chart, lecture table and new-lecture form. Admins pass extra panels as `children`. |
| `ProgressChart.tsx` | client | Lecture-to-lecture chart for one question at a time, with the improving/steady/dipping verdict from `src/lib/trend.ts`. Click a dot to open the lecture. |
| `Sparkline.tsx` | server | Tiny overall-rating line per trainer for the admin dashboard table |
| `LectureDetail.tsx` | server | One lecture: status, live code, attendance, averages, difficulty, comments, close/reopen/delete |
| `PresentView.tsx` | server | Full-screen projector view |
| `LiveCode.tsx` | client | Receives an initial 30-code batch (`liveCodeBatch`, 15 min) so QR/codes rotate locally every 30 s, and fetches a fresh batch via `getLiveCodeBatch` only when exhausted; retries if the connection drops |
| `AttendanceForm.tsx` | client | Set / change the head count (also the review cap) |
| `NewLectureForm.tsx` | client | Create a lecture (title, level, date, attendance) |
| `CommentCard.tsx` | server | One comment with its status, plus report (trainer) or approve/hide/delete (admin) buttons |
