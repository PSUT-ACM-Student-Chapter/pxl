import Link from "next/link";
import { Meter } from "@/components/Meter";
import { Window } from "@/components/Window";
import { Sparkline } from "@/components/portal/Sparkline";
import { flaggedLectures, fmt, moderationCount, overallByLecture, trainerOverview } from "@/lib/stats";
import { NewTrainerForm } from "./NewTrainerForm";

export default async function Dashboard() {
  const [rows, flagged, pending, trends] = await Promise.all([
    trainerOverview(),
    flaggedLectures(),
    moderationCount(),
    overallByLecture(),
  ]);
  const totalReviews = rows.reduce((s, r) => s + r.reviews, 0);
  const totalLectures = rows.reduce((s, r) => s + r.lectures, 0);

  return (
    <div className="space-y-6">
      {pending > 0 && (
        <Link
          href="/admin/moderation"
          className="block border-[3px] border-ink bg-signal p-3 font-pixel text-[10px] leading-relaxed text-white shadow-pixel hover:brightness-110"
        >
          ⚑ {pending} COMMENT{pending > 1 ? "S" : ""} NEED{pending > 1 ? "" : "S"} REVIEW — HIDDEN FROM TRAINERS UNTIL YOU DECIDE ▶
        </Link>
      )}
      {flagged.length > 0 && (
        <div role="alert" className="border-[3px] border-ink bg-signal p-3 text-white shadow-pixel">
          <p className="font-pixel text-[10px]">⚠ CHECK THESE ATTENDANCE COUNTS:</p>
          <ul className="mt-2 space-y-1 text-sm">
            {flagged.map((l) => (
              <li key={l.id}>
                <Link href={`/admin/lectures/${l.id}`} className="underline">{l.title}</Link> ({l.trainer}) —{" "}
                {l.reviews} reviews / {l.attendance} attendees
                {l.blocked > 0 && <> · {l.blocked} turned away (lecture full)</>}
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
        <table className="w-full min-w-[780px] text-sm">
          <thead className="bg-sky font-pixel text-[9px] uppercase">
            <tr>
              <th className="p-3 text-left">Trainer</th>
              <th className="p-3">Lectures</th>
              <th className="p-3">Reviews</th>
              <th className="p-3 text-left">Overall</th>
              <th className="p-3 text-left" title="Overall rating per lecture, oldest to newest; change from first to latest lectures">Trend</th>
              <th className="p-3">Clarity</th>
              <th className="p-3">Pace</th>
              <th className="p-3">Interactivity</th>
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
                <td className="p-3">
                  <Sparkline points={trends.get(t.id) ?? []} />
                </td>
                <td className="p-3 text-center">{fmt(t.averages.clarity)}</td>
                <td className="p-3 text-center">{fmt(t.averages.pace)}</td>
                <td className="p-3 text-center">{fmt(t.averages.interactivity)}</td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={8} className="p-6 text-center font-term text-xl">&gt; no trainers yet. add one below.</td>
              </tr>
            )}
          </tbody>
        </table>
      </Window>

      <div className="grid gap-6 md:grid-cols-2">
        <Window title="NEW_TRAINER.EXE">
          <NewTrainerForm />
        </Window>
        <Window title="EXPORT.CSV">
          <p className="mb-4 text-sm">
            Download every review from every trainer as a spreadsheet (opens in Excel or Google Sheets). Each
            trainer&apos;s page and each lecture page has its own download too.
          </p>
          <a href="/export?portal=admin" className="btn" download>
            ⇩ DOWNLOAD ALL REVIEWS
          </a>
        </Window>
      </div>
    </div>
  );
}
