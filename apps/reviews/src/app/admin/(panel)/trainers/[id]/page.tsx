import { eq } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { db, trainers } from "@/db";
import { Meter } from "@/components/Meter";
import { Window } from "@/components/Window";
import { CRITERIA, LEVELS } from "@/lib/criteria";
import { fmt, lectureStats } from "@/lib/stats";
import { createLecture, updateTrainer } from "../../../actions";

export default async function TrainerPage({ params }: PageProps<"/admin/trainers/[id]">) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const [trainer] = await db.select().from(trainers).where(eq(trainers.id, id));
  if (!trainer) notFound();
  const rows = await lectureStats(id);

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
                  <Link href={`/admin/lectures/${l.id}`} className="font-semibold text-acm-dark hover:underline">
                    {l.title}
                  </Link>
                  <span className="ml-2 text-xs uppercase text-ink/60">{l.level}</span>
                </td>
                <td className="p-3 text-center">{l.reviews}</td>
                <td className="p-3 text-center">{fmt(l.averages.overall)}</td>
                <td className="p-3 text-center">
                  {l.tooEasy} / {l.justRight} / {l.tooHard}
                </td>
                <td className="p-3 text-center font-pixel text-[9px]">
                  {l.isOpen ? <span className="text-acm-dark">OPEN</span> : "CLOSED"}
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="p-6 text-center font-term text-xl">&gt; no lectures yet.</td>
              </tr>
            )}
          </tbody>
        </table>
      </Window>

      <div className="grid gap-6 md:grid-cols-2">
        <Window title="NEW_LECTURE.EXE">
          <form action={createLecture} className="space-y-3">
            <input type="hidden" name="trainerId" value={trainer.id} />
            <label className="label block" htmlFor="title">Title / topic</label>
            <input id="title" name="title" required className="field" placeholder="e.g. Binary search on answer" />
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <label className="label block" htmlFor="level">Level</label>
                <select id="level" name="level" className="field">
                  {LEVELS.map((l) => (
                    <option key={l} value={l}>{l}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                <label className="label block" htmlFor="heldOn">Date</label>
                <input id="heldOn" name="heldOn" type="date" defaultValue={today} required className="field" />
              </div>
            </div>
            <button className="btn">+ CREATE & GET CODE</button>
          </form>
        </Window>

        <Window title="SETTINGS.INI">
          <form action={updateTrainer} className="space-y-3">
            <input type="hidden" name="id" value={trainer.id} />
            <label className="label block" htmlFor="driveFolderId">Drive folder ID</label>
            <input id="driveFolderId" name="driveFolderId" defaultValue={trainer.driveFolderId ?? ""} className="field" />
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="active" defaultChecked={trainer.active} className="h-4 w-4" /> Active trainer
            </label>
            <button className="btn btn-ghost">SAVE</button>
          </form>
        </Window>
      </div>
    </div>
  );
}
