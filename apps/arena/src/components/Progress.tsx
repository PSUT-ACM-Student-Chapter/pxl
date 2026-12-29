import Link from "next/link";
import { problemUrl } from "@/lib/cf";
import { GIT_GUD_TAGS } from "@/lib/gitgud";
import type { progress, RatingStatus, TagStatus } from "@/lib/progress-rules";
import { MIN_SAMPLE, WINDOW } from "@/lib/progress-rules";
import type { recentForMarking } from "@/lib/progress";

// PROGRESS on the profile: solo rate per rating (ready for +100 at 80%) and
// per topic, from the member's synced solves. The owner marks solves where
// they needed hints or the editorial; unmarked ones count as solo.

type P = ReturnType<typeof progress>;
type Recent = Awaited<ReturnType<typeof recentForMarking>>;

const RATING: Record<RatingStatus, { label: string; cls: string }> = {
  calibrating: { label: `CALIBRATING (${MIN_SAMPLE}+)`, cls: "bg-surface text-ink/70" },
  ready: { label: "READY TO ADVANCE", cls: "bg-phosphor text-console" },
  consolidate: { label: "CONSOLIDATE", cls: "bg-amber text-console" },
  review: { label: "STEP DOWN / REVIEW", cls: "bg-signal text-white" },
};
const TAG: Record<TagStatus, { label: string; cls: string }> = {
  "more-data": { label: "MORE DATA", cls: "bg-surface text-ink/70" },
  strong: { label: "STRONG", cls: "bg-phosphor text-console" },
  practice: { label: "PRACTICE", cls: "bg-amber text-console" },
  critical: { label: "CRITICAL", cls: "bg-signal text-white" },
};
const badge = "inline-block border-2 border-line px-1.5 py-0.5 font-pixel text-[8px] leading-relaxed align-middle";
const pct = (solo: number, total: number) => `${Math.round((solo / total) * 100)}%`;

export function ProgressTable({ p, isMe }: { p: P; isMe: boolean }) {
  if (!p.ratings.length) return <p className="font-term text-xl text-ink/70">&gt; no rated solves yet</p>;
  // Ratings below the highest "ready" one that are all ready too fold into one line.
  const topReady = p.ratings.findLastIndex((r) => r.status === "ready");
  let fold = 0;
  while (fold < topReady && p.ratings[fold].status === "ready") fold++;
  const folded = p.ratings.slice(0, fold);
  const rows = p.ratings.slice(fold);
  return (
    <div className="space-y-3">
      <p className="text-xs text-ink/75">
        The last {WINDOW} rated solves at each rating. Solo means no hints or editorial; 80% solo over {MIN_SAMPLE}+ problems means ready for +100. Based on {p.sample} solves, {p.marked} marked by {isMe ? "you" : "them"}; unmarked ones count as solo.
      </p>
      {p.readyFor && (
        <p className="flex flex-wrap items-center gap-3 border-2 border-line bg-phosphor/30 px-3 py-2 font-term text-xl">
          &gt; {isMe ? "you're" : "they're"} ready for {p.readyFor}.
          {isMe && <Link href={`/gitgud?rating=${p.readyFor}`} className="btn px-2 py-1 text-xs">GITGUD A {p.readyFor} ▶</Link>}
        </p>
      )}
      {/* Mobile cards (< sm) */}
      <ul className="space-y-2 sm:hidden">
        {folded.length > 0 && (
          <li className="flex flex-wrap items-center justify-between gap-2 rounded-[2px] border-2 border-line-soft bg-surface p-2.5">
            <div>
              <div className="font-term text-lg font-semibold text-title">
                {folded[0].rating === folded.at(-1)!.rating ? folded[0].rating : `${folded[0].rating}–${folded.at(-1)!.rating}`}
              </div>
              <div className="text-xs text-ink/75">all ≥80% solo</div>
            </div>
            <span className={`${badge} bg-phosphor text-console`}>MASTERED</span>
          </li>
        )}
        {rows.map((r) => (
          <li key={r.rating} className="flex flex-wrap items-center justify-between gap-2 rounded-[2px] border-2 border-line-soft bg-surface p-2.5">
            <div>
              <div className="font-term text-lg font-semibold text-title tabular-nums">{r.rating}</div>
              <div className="font-mono text-xs text-ink/75 tabular-nums">
                {r.solo}/{r.total} solo · {pct(r.solo, r.total)}
              </div>
            </div>
            <span className={`${badge} ${RATING[r.status].cls}`}>{RATING[r.status].label}</span>
          </li>
        ))}
      </ul>

      {/* Desktop table (sm+) */}
      <div className="hidden overflow-x-auto sm:block">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left font-pixel text-[8px] text-ink/70">
              <th className="p-2">RATING</th>
              <th className="p-2 text-center">SOLO</th>
              <th className="p-2 text-right">RATE</th>
              <th className="p-2">STATUS</th>
            </tr>
          </thead>
          <tbody className="divide-y-2 divide-ink/10">
            {folded.length > 0 && (
              <tr>
                <td className="p-2 font-term text-lg">{folded[0].rating === folded.at(-1)!.rating ? folded[0].rating : `${folded[0].rating}–${folded.at(-1)!.rating}`}</td>
                <td colSpan={2} className="p-2 text-center font-term text-lg">all ≥80%</td>
                <td className="p-2"><span className={`${badge} bg-phosphor text-console`}>MASTERED</span></td>
              </tr>
            )}
            {rows.map((r) => (
              <tr key={r.rating}>
                <td className="p-2 font-term text-lg">{r.rating}</td>
                <td className="p-2 text-center font-term text-lg" style={{ fontVariantNumeric: "tabular-nums" }}>{r.solo}/{r.total}</td>
                <td className="p-2 text-right font-term text-lg" style={{ fontVariantNumeric: "tabular-nums" }}>{pct(r.solo, r.total)}</td>
                <td className="p-2"><span className={`${badge} ${RATING[r.status].cls}`}>{RATING[r.status].label}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function WeaknessTable({ p, isMe }: { p: P; isMe: boolean }) {
  if (!p.weakness.length) return <p className="font-term text-xl text-ink/70">&gt; no tagged solves yet</p>;
  const practicable = new Set<string>(GIT_GUD_TAGS);
  return (
    <ul className="divide-y-2 divide-ink/10">
      {p.weakness.slice(0, 12).map((w) => (
        <li key={w.tag} className="flex flex-wrap items-center gap-2 py-1.5 text-sm">
          <span className="min-w-0 flex-1 truncate">{w.tag}</span>
          <span className="font-term text-lg" style={{ fontVariantNumeric: "tabular-nums" }}>{w.solo}/{w.total} · {pct(w.solo, w.total)}</span>
          <span className={`${badge} ${TAG[w.status].cls}`}>{TAG[w.status].label}</span>
          {isMe && (w.status === "critical" || w.status === "practice") && practicable.has(w.tag) && (
            <Link href={`/gitgud?topic=${encodeURIComponent(w.tag)}`} className="font-pixel text-[8px] underline">PRACTICE ▶</Link>
          )}
        </li>
      ))}
    </ul>
  );
}

/** The owner's recent rated solves, each with a solo / needed-help toggle. */
export function MarkSolves({ recent, action }: { recent: Recent; action: (form: FormData) => Promise<void> }) {
  if (!recent.length) return <p className="font-term text-xl text-ink/70">&gt; no rated solves in the last 60 days</p>;
  return (
    <div className="space-y-2">
      <p className="text-xs text-ink/75">Needed a hint or the editorial? Mark it, so PROGRESS stays honest. Solves that took a fight are flagged with a question.</p>
      <ul className="divide-y-2 divide-ink/10">
        {recent.map((s) => (
          <li key={s.key} className="flex flex-wrap items-center gap-2 py-1.5 text-sm">
            <a href={problemUrl(s.key)} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate hover:underline">
              {s.key.replace("-", "")} · {s.name}
            </a>
            <span className="font-term text-lg">{s.rating}</span>
            {s.help === null && s.struggle && (
              <span className="font-term text-base text-ink/75">{s.wrong > 0 ? `${s.wrong} wrong · ` : ""}solo?</span>
            )}
            {s.hinted ? (
              <span className={`${badge} bg-amber text-console`} title="You opened a hint from your coach before solving it.">🆘 HELP · COACH&apos;S HINT</span>
            ) : (
              <form action={action} className="flex gap-1">
                <input type="hidden" name="problem" value={s.key} />
                <button
                  name="value"
                  value={s.help === false ? "clear" : "solo"}
                  aria-pressed={s.help !== true}
                  className={`${badge} ${s.help === true ? "bg-surface text-ink/70 hover:bg-phosphor/40" : "bg-phosphor text-console"}`}
                >
                  ✓ SOLO
                </button>
                <button
                  name="value"
                  value={s.help === true ? "clear" : "help"}
                  aria-pressed={s.help === true}
                  className={`${badge} ${s.help === true ? "bg-amber text-console" : "bg-surface text-ink/70 hover:bg-amber/40"}`}
                >
                  🆘 HELP
                </button>
              </form>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
