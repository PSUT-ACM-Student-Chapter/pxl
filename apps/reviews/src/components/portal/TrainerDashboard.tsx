import Link from "next/link";
import type { Semester, Trainer } from "@/db";
import { SemesterNav } from "@/components/SemesterNav";
import { Meter } from "@/components/Meter";
import { Window } from "@/components/Window";
import { portalBase, type Portal } from "@/lib/access";
import { acceptingReviews, CRITERIA, LEVEL_LABELS } from "@/lib/criteria";
import { NewLectureForm } from "./NewLectureForm";
import { type ProgressPoint, ProgressChart } from "./ProgressChart";
import { fmt, lectureStats, overAttendance, responseRate } from "@/lib/stats";
import { semesterQuery } from "@/lib/semesters";

/** A trainer's stats, lecture history and "new lecture" form — shown to admins and to the trainer. */
export async function TrainerDashboard({
  trainer,
  portal,
  semester,
  semesters,
  children,
}: {
  trainer: Trainer;
  portal: Portal;
  /** The semester shown; older ones are the archive (no new lectures). */
  semester: Semester;
  /** The semesters this trainer taught in (plus the current one), for the tabs. */
  semesters: Semester[];
  /** Extra panels shown next to the new-lecture form (admin settings). */
  children?: React.ReactNode;
}) {
  const rows = await lectureStats(trainer.id, semester.id, { archived: !semester.isCurrent });
  const base = portalBase(portal);
  const self = portal === "admin" ? `/admin/trainers/${trainer.id}` : "/trainer";

  const total = rows.reduce((s, r) => s + r.reviews, 0);
  const weighted = (key: (typeof CRITERIA)[number]["key"]) => {
    const n = rows.reduce((s, r) => s + (r.averages[key] == null ? 0 : r.reviews), 0);
    return n ? rows.reduce((s, r) => s + (r.averages[key] ?? 0) * r.reviews, 0) / n : null;
  };
  const today = new Date().toISOString().slice(0, 10);
  const progress: ProgressPoint[] = rows
    .filter((r) => r.reviews > 0)
    .reverse()
    .map((r) => ({
      id: r.id,
      title: r.title,
      date: r.heldOn.toISOString().slice(0, 10),
      level: LEVEL_LABELS[r.level],
      reviews: r.reviews,
      averages: r.averages,
    }));

  return (
    <div className="space-y-6">
      <h1 className="font-pixel text-base text-navy">
        {trainer.name} <span className="text-ink/60">· {semester.name}</span>
      </h1>
      <SemesterNav semesters={semesters} current={semester} href={(s) => `${self}${semesterQuery(s)}`} />
      {!semester.isCurrent && (
        <p className="border-[3px] border-ink bg-amber/40 px-3 py-2 font-term text-lg">&gt; archive: {semester.name}. Kept for the record; new lectures go to the current semester.</p>
      )}

      <Window title="AVERAGES.DAT">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {CRITERIA.map((c) => (
            <div key={c.key} className="flex items-center justify-between gap-3 border-2 border-ink bg-white px-3 py-2">
              <span className="label">{c.label}</span>
              <span className="flex items-center gap-2 font-term text-xl">
                <Meter value={weighted(c.key)} /> {fmt(weighted(c.key))}
              </span>
            </div>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <p className="font-term text-lg">&gt; {total} review(s) across {rows.length} lecture(s)</p>
          {total > 0 && (
            <a
              href={`/export?portal=${portal}${portal === "admin" ? `&trainer=${trainer.id}` : ""}&semester=${semester.slug}`}
              className="btn btn-ghost !px-3 !py-2 !text-[10px]"
              download
            >
              ⇩ DOWNLOAD CSV
            </a>
          )}
        </div>
      </Window>

      {progress.length > 0 && (
        <Window title="PROGRESS.DAT">
          <ProgressChart points={progress} base={base} />
        </Window>
      )}

      <Window title="LECTURES.LOG" bodyClassName="overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="bg-sky font-pixel text-[9px] uppercase">
            <tr>
              <th className="p-3 text-left">Date</th>
              <th className="p-3 text-left">Lecture</th>
              <th className="p-3">Reviews</th>
              <th className="p-3">Turnout</th>
              <th className="p-3">Overall</th>
              <th className="p-3">Easy / Right / Hard</th>
              <th className="p-3">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((l) => (
              <tr key={l.id} className="border-t-2 border-ink/20 hover:bg-white">
                <td className="p-3">{l.heldOn.toISOString().slice(0, 10)}</td>
                <td className="p-3">
                  <Link href={`${base}/lectures/${l.id}`} className="font-semibold text-acm-dark hover:underline">
                    {l.title}
                  </Link>
                  <span className="ml-2 text-xs uppercase text-ink/60">{LEVEL_LABELS[l.level]}</span>
                </td>
                <td className="p-3 text-center">{l.reviews}</td>
                <td className={`p-3 text-center ${overAttendance(l) ? "font-bold text-signal" : ""}`}>
                  {overAttendance(l) && "⚠ "}
                  {responseRate(l)}
                </td>
                <td className="p-3 text-center">{fmt(l.averages.overall)}</td>
                <td className="p-3 text-center">
                  {l.tooEasy} / {l.justRight} / {l.tooHard}
                </td>
                <td className="p-3 text-center font-pixel text-[9px]">
                  {acceptingReviews(l) ? <span className="text-acm-dark">OPEN</span> : "CLOSED"}
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={7} className="p-6 text-center font-term text-xl">&gt; no lectures {semester.isCurrent ? "yet" : "in this semester"}.</td>
              </tr>
            )}
          </tbody>
        </table>
      </Window>

      <div className="grid gap-6 md:grid-cols-2">
        {semester.isCurrent && trainer.active && (
          <Window title="NEW_LECTURE.EXE">
            <NewLectureForm portal={portal} trainerId={trainer.id} today={today} />
          </Window>
        )}
        {children}
      </div>
    </div>
  );
}
