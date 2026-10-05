import Link from "next/link";
import type { Trainer } from "@/db";
import { createLecture } from "@/app/lecture-actions";
import { Meter } from "@/components/Meter";
import { Window } from "@/components/Window";
import { portalBase, type Portal } from "@/lib/access";
import { acceptingReviews, CRITERIA, DEFAULT_REVIEW_WINDOW_HOURS, LEVEL_LABELS, LEVELS, REVIEW_WINDOWS_HOURS } from "@/lib/criteria";
import { fmt, lectureStats, overAttendance, responseRate } from "@/lib/stats";

/** A trainer's stats, lecture history and "new lecture" form — shown to admins and to the trainer. */
export async function TrainerDashboard({
  trainer,
  portal,
  children,
}: {
  trainer: Trainer;
  portal: Portal;
  /** Extra panels shown next to the new-lecture form (admin settings). */
  children?: React.ReactNode;
}) {
  const rows = await lectureStats(trainer.id);
  const base = portalBase(portal);

  const total = rows.reduce((s, r) => s + r.reviews, 0);
  const weighted = (key: (typeof CRITERIA)[number]["key"]) => {
    const n = rows.reduce((s, r) => s + (r.averages[key] == null ? 0 : r.reviews), 0);
    return n ? rows.reduce((s, r) => s + (r.averages[key] ?? 0) * r.reviews, 0) / n : null;
  };
  const today = new Date().toISOString().slice(0, 10);

  return (
    <div className="space-y-6">
      <h1 className="font-pixel text-base text-navy">{trainer.name}</h1>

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
        <p className="mt-3 font-term text-lg">&gt; {total} review(s) across {rows.length} lecture(s)</p>
      </Window>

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
                <td colSpan={7} className="p-6 text-center font-term text-xl">&gt; no lectures yet.</td>
              </tr>
            )}
          </tbody>
        </table>
      </Window>

      <div className="grid gap-6 md:grid-cols-2">
        <Window title="NEW_LECTURE.EXE">
          <form action={createLecture} className="space-y-3">
            <input type="hidden" name="portal" value={portal} />
            <input type="hidden" name="trainerId" value={trainer.id} />
            <label className="label block" htmlFor="title">Title / topic</label>
            <input id="title" name="title" required className="field" placeholder="e.g. Binary search on answer" />
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <label className="label block" htmlFor="level">Level</label>
                <select id="level" name="level" className="field">
                  {LEVELS.map((l) => (
                    <option key={l} value={l}>{LEVEL_LABELS[l]}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                <label className="label block" htmlFor="heldOn">Date</label>
                <input id="heldOn" name="heldOn" type="date" defaultValue={today} required className="field" />
              </div>
            </div>
            <label className="label block" htmlFor="windowHours">Accept reviews for</label>
            <select id="windowHours" name="windowHours" defaultValue={DEFAULT_REVIEW_WINDOW_HOURS} className="field">
              {REVIEW_WINDOWS_HOURS.map((h) => (
                <option key={h} value={h}>{h} hour{h > 1 ? "s" : ""} from now</option>
              ))}
            </select>
            <button className="btn">+ CREATE & GET CODE</button>
          </form>
        </Window>
        {children}
      </div>
    </div>
  );
}
