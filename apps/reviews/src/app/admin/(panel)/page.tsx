import Link from "next/link";
import { Meter } from "@/components/Meter";
import { Window } from "@/components/Window";
import { driveConfigured } from "@/lib/drive";
import { flaggedLectures, fmt, trainerOverview } from "@/lib/stats";
import { createTrainer } from "../actions";
import { SyncButton } from "./SyncButton";

export default async function Dashboard() {
  const [rows, flagged] = await Promise.all([trainerOverview(), flaggedLectures()]);
  const totalReviews = rows.reduce((s, r) => s + r.reviews, 0);
  const totalLectures = rows.reduce((s, r) => s + r.lectures, 0);

  return (
    <div className="space-y-6">
      {flagged.length > 0 && (
        <div role="alert" className="border-[3px] border-ink bg-signal p-3 text-white shadow-pixel">
          <p className="font-pixel text-[10px]">⚠ MORE REVIEWS THAN ATTENDEES:</p>
          <ul className="mt-2 space-y-1 text-sm">
            {flagged.map((l) => (
              <li key={l.id}>
                <Link href={`/admin/lectures/${l.id}`} className="underline">{l.title}</Link> ({l.trainer}) —{" "}
                {l.reviews} reviews / {l.attendance} attendees
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-3">
        {[
          ["TRAINERS", rows.length],
          ["LECTURES", totalLectures],
          ["REVIEWS", totalReviews],
        ].map(([label, value]) => (
          <div key={label} className="crt px-4 py-3">
            <div className="text-lg opacity-80">{label}</div>
            <div className="text-5xl leading-none">{value}</div>
          </div>
        ))}
      </div>

      <Window title="TRAINERS.DB" bodyClassName="overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="bg-sky font-pixel text-[9px] uppercase">
            <tr>
              <th className="p-3 text-left">Trainer</th>
              <th className="p-3">Lectures</th>
              <th className="p-3">Reviews</th>
              <th className="p-3 text-left">Overall</th>
              <th className="p-3">Clarity</th>
              <th className="p-3">Pace</th>
              <th className="p-3">Drive</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((t) => (
              <tr key={t.id} className="border-t-2 border-ink/20 hover:bg-white">
                <td className="p-3">
                  <Link href={`/admin/trainers/${t.id}`} className="font-semibold text-acm-dark hover:underline">
                    {t.name}
                  </Link>
                  {!t.active && <span className="ml-2 text-xs text-ink/50">(inactive)</span>}
                </td>
                <td className="p-3 text-center">{t.lectures}</td>
                <td className="p-3 text-center">{t.reviews}</td>
                <td className="p-3">
                  <span className="flex items-center gap-2">
                    <Meter value={t.averages.overall} /> {fmt(t.averages.overall)}
                  </span>
                </td>
                <td className="p-3 text-center">{fmt(t.averages.clarity)}</td>
                <td className="p-3 text-center">{fmt(t.averages.pace)}</td>
                <td className="p-3 text-center">{t.driveFolderId ? "✓" : "—"}</td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={7} className="p-6 text-center font-term text-xl">&gt; no trainers yet. add one below.</td>
              </tr>
            )}
          </tbody>
        </table>
      </Window>

      <div className="grid gap-6 md:grid-cols-2">
        <Window title="NEW_TRAINER.EXE">
          <form action={createTrainer} className="space-y-3">
            <label className="label block" htmlFor="name">Name</label>
            <input id="name" name="name" required className="field" />
            <button className="btn">+ ADD TRAINER</button>
          </form>
        </Window>
        <Window title="DRIVE_SYNC.EXE">
          <p className="mb-4 text-sm">
            Exports each lecture as a Google Sheet into its trainer&apos;s Drive folder, plus a per-trainer summary,
            and shares each folder with the trainer&apos;s portal email. Runs daily automatically; trigger it now
            for fresh numbers.
          </p>
          <SyncButton configured={driveConfigured()} />
        </Window>
      </div>
    </div>
  );
}
