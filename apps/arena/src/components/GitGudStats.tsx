import { Columns } from "./Columns";
import { GitGudProgress } from "./GitGudProgress";
import { dayKey, gitgudTrend, rankColor, weekStart } from "@/lib/scoring";
import { Empty } from "./Empty";

// TLE's ;gitgudplot on the profile: GP per week, gitguds by problem rating, and
// time to solve per rating (each quest a dot, the average a diamond).

type Q = { problemKey: string; problemName: string; problemRating: number; ratingAtRoll: number | null; gp: number | null; rolledAt: Date; solvedAt: Date | null };

const H = 150;
const MAX_H = 48; // hours; slower solves sit on the right edge

function hours(q: Q) {
  return q.solvedAt ? Math.max(0, (q.solvedAt.getTime() - q.rolledAt.getTime()) / 3600_000) : 0;
}

export function GitGudStats({ quests }: { quests: Q[] }) {
  if (!quests.length) {
    return <Empty action={{ href: "/gitgud", label: "ROLL A GITGUD ▶" }}>no gitguds solved yet.</Empty>;
  }

  // 0. Improving or not: rating of each quest over time + verdict.
  const progress = quests
    .filter((q) => q.solvedAt)
    .map((q) => ({ key: q.problemKey, name: q.problemName, solvedAt: q.solvedAt!.getTime(), problemRating: q.problemRating, ratingAtRoll: q.ratingAtRoll, hours: hours(q), gp: q.gp ?? 0 }));
  const trend = gitgudTrend(progress);

  // 1. GP per week, last 12 weeks.
  const thisWeek = weekStart().getTime();
  const weeks = Array.from({ length: 12 }, (_, i) => thisWeek - (11 - i) * 7 * 86400_000);
  const gpWeeks = weeks.map((start, i) => {
    const gp = quests.filter((q) => q.solvedAt && q.solvedAt.getTime() >= start && q.solvedAt.getTime() < start + 7 * 86400_000).reduce((s, q) => s + (q.gp ?? 0), 0);
    const label = dayKey(new Date(start)).slice(5).replace("-", "/");
    return { key: String(start), label, value: gp, tip: `week of ${label}: ${gp} GP`, tick: i % 3 === 0 || i === 11 };
  });

  // 2. Quests by problem rating.
  const ratings = [...new Set(quests.map((q) => q.problemRating))].sort((a, b) => a - b);
  const lo = ratings[0];
  const hi = ratings[ratings.length - 1];
  const span: number[] = [];
  for (let r = lo; r <= hi; r += 100) span.push(r);
  const byRating = span.map((r) => {
    const n = quests.filter((q) => q.problemRating === r).length;
    return { key: String(r), label: String(r), value: n, tip: `${r}: ${n} gitgud${n === 1 ? "" : "s"}`, tick: span.length <= 8 || r % 200 === 0, color: rankColor(r) };
  });

  // 3. Time to solve per rating.
  const W = 900;
  const pad = { l: 46, r: 12, t: 8, b: 22 };
  const rowH = Math.max(18, Math.min(28, (H * 1.4) / Math.max(1, ratings.length)));
  const plotH = rowH * ratings.length;
  const x = (h: number) => pad.l + (Math.min(h, MAX_H) / MAX_H) * (W - pad.l - pad.r);
  const ticks = [0, 6, 12, 24, 36, 48];

  return (
    <div className="space-y-6">
      <section>
        <h3 className="mb-2 font-pixel text-[9px] text-title">ARE YOU GETTING BETTER?</h3>
        <GitGudProgress quests={progress} trend={trend} />
      </section>

      <div className="grid gap-6 md:grid-cols-2">
        <section>
          <h3 className="mb-2 font-pixel text-[9px] text-title">GP PER WEEK (LAST 12)</h3>
          <Columns data={gpWeeks} ariaLabel="GIT GUD points per week, last 12 weeks" />
        </section>
        <section>
          <h3 className="mb-2 font-pixel text-[9px] text-title">GITGUDS BY PROBLEM RATING</h3>
          <Columns data={byRating} ariaLabel="Solved gitguds by problem rating" />
        </section>
      </div>

      <section>
        <h3 className="mb-2 font-pixel text-[9px] text-title">TIME TO SOLVE, BY RATING</h3>
        <svg viewBox={`0 0 ${W} ${plotH + pad.t + pad.b}`} className="w-full border-[3px] border-line bg-surface" role="img" aria-label="Hours from rolling to accepted, per problem rating. Each dot is a gitgud; the diamond is the average.">
          {ticks.map((t) => (
            <g key={t}>
              <line x1={x(t)} x2={x(t)} y1={pad.t} y2={pad.t + plotH} className="stroke-(--chart-grid)" />
              <text x={x(t)} y={pad.t + plotH + 15} textAnchor="middle" fontSize="11" className="fill-(--chart-label)">
                {t === MAX_H ? "48h+" : `${t}h`}
              </text>
            </g>
          ))}
          {ratings.map((r, i) => {
            const y = pad.t + i * rowH + rowH / 2;
            const qs = quests.filter((q) => q.problemRating === r);
            const avg = qs.reduce((s, q) => s + hours(q), 0) / qs.length;
            return (
              <g key={r}>
                <text x={pad.l - 6} y={y + 4} textAnchor="end" fontSize="11" className="fill-(--chart-label)" style={{ fontVariantNumeric: "tabular-nums" }}>
                  {r}
                </text>
                {qs.map((q) => (
                  <circle key={q.problemKey} cx={x(hours(q))} cy={y} r={4} fill="var(--color-acm)" fillOpacity="0.55" stroke="white" strokeWidth="2">
                    <title>{`${q.problemKey.replace("-", "")} ${q.problemName}: ${hours(q).toFixed(1)}h, +${q.gp ?? 0} GP`}</title>
                  </circle>
                ))}
                <rect x={x(avg) - 5} y={y - 5} width={10} height={10} transform={`rotate(45 ${x(avg)} ${y})`} className="fill-(--chart-line) stroke-(--color-surface)" strokeWidth="2">
                  <title>{`${r}: average ${avg.toFixed(1)}h over ${qs.length} gitgud${qs.length === 1 ? "" : "s"}`}</title>
                </rect>
              </g>
            );
          })}
        </svg>
        <p className="mt-1 flex items-center gap-4 text-xs text-ink/75">
          <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-full bg-acm/60" /> one gitgud</span>
          <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rotate-45 bg-(--chart-line)" /> average</span>
        </p>
      </section>

      <details>
        <summary className="chip">VIEW AS TABLE</summary>
        <div className="mt-2 max-h-72 overflow-auto border-2 border-line bg-surface">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Solved gitguds</caption>
            <thead className="sticky top-0 bg-beige font-pixel text-[8px] uppercase">
              <tr>
                <th className="p-2">Solved</th>
                <th className="p-2">Problem</th>
                <th className="p-2 text-right">Rating</th>
                <th className="p-2 text-right">Time</th>
                <th className="p-2 text-right">GP</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink/10" style={{ fontVariantNumeric: "tabular-nums" }}>
              {[...quests].sort((a, b) => (b.solvedAt?.getTime() ?? 0) - (a.solvedAt?.getTime() ?? 0)).map((q) => (
                <tr key={q.problemKey + q.rolledAt.getTime()}>
                  <td className="whitespace-nowrap p-2">{q.solvedAt ? dayKey(q.solvedAt) : "-"}</td>
                  <td className="p-2">{q.problemKey.replace("-", "")} · {q.problemName}</td>
                  <td className="p-2 text-right">{q.problemRating}</td>
                  <td className="p-2 text-right">{hours(q).toFixed(1)}h</td>
                  <td className="p-2 text-right font-semibold">{q.gp ?? 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
