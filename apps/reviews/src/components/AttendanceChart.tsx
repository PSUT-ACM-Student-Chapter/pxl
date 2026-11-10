import { LEVEL_LABELS, LEVELS, type Level } from "@/lib/criteria";

// Students in the room, from the head counts entered for each lecture. Two
// SVG bar charts drawn on the server: per week of one semester (stacked by
// level, total on top), and per semester for the whole archive.

const LEVEL_COLOR: Record<Level, string> = {
  level_0: "var(--color-acm)",
  level_1: "var(--color-amber)",
  level_2: "var(--color-grape)",
};
const W = 720;
const H = 240;
const PAD = { l: 36, r: 8, t: 22, b: 30 };

/** A round axis top: 10, 20, 50, 100, 200… above the biggest bar. */
function niceMax(n: number) {
  if (n <= 0) return 10;
  const step = 10 ** Math.floor(Math.log10(n));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * step >= n) return m * step;
  return 10 * step;
}

function Axis({ max }: { max: number }) {
  const y = (v: number) => PAD.t + (1 - v / max) * (H - PAD.t - PAD.b);
  return (
    <g fontSize="11" fill="currentColor">
      {[0, max / 2, max].map((v) => (
        <g key={v}>
          <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} stroke="currentColor" strokeOpacity={v ? 0.12 : 0.5} strokeDasharray={v ? "3 3" : undefined} />
          <text x={PAD.l - 6} y={y(v) + 4} textAnchor="end" opacity="0.7">{v}</text>
        </g>
      ))}
    </g>
  );
}

export type WeekRow = { week: string; level: Level; attendance: number; lectures: number };

/** One stacked bar per week (Sunday to Saturday), split by level. */
export function WeeklyAttendance({ rows }: { rows: WeekRow[] }) {
  if (!rows.length) return <p className="font-term text-xl">&gt; no lectures with a head count yet.</p>;
  const weeks = [...new Set(rows.map((r) => r.week))].sort();
  const at = (w: string, l: Level) => rows.find((r) => r.week === w && r.level === l)?.attendance ?? 0;
  const totals = weeks.map((w) => LEVELS.reduce((s, l) => s + at(w, l), 0));
  const max = niceMax(Math.max(...totals));
  const slot = (W - PAD.l - PAD.r) / weeks.length;
  const bar = Math.min(48, slot * 0.7);
  const y = (v: number) => PAD.t + (1 - v / max) * (H - PAD.t - PAD.b);
  const grand = totals.reduce((a, b) => a + b, 0);
  const byLevel = LEVELS.map((l) => ({ l, n: weeks.reduce((s, w) => s + at(w, l), 0) }));
  const label = (w: string) => new Date(`${w}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  const every = Math.max(1, Math.ceil(weeks.length / 8));

  return (
    <figure className="space-y-3">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full text-ink" role="img" aria-label={`Students per week across all levels: ${grand} in ${weeks.length} weeks.`}>
        <Axis max={max} />
        {weeks.map((w, i) => {
          let top = 0;
          const x = PAD.l + i * slot + (slot - bar) / 2;
          return (
            <g key={w}>
              <title>{`Week of ${label(w)}: ${totals[i]} students (${LEVELS.map((l) => `${LEVEL_LABELS[l]} ${at(w, l)}`).join(", ")})`}</title>
              {LEVELS.map((l) => {
                const v = at(w, l);
                if (!v) return null;
                const rect = <rect key={l} x={x} y={y(top + v)} width={bar} height={y(top) - y(top + v)} fill={LEVEL_COLOR[l]} stroke="var(--color-ink)" strokeWidth="1.5" />;
                top += v;
                return rect;
              })}
              <text x={x + bar / 2} y={y(totals[i]) - 5} textAnchor="middle" fontSize="11" fontWeight="700" fill="currentColor">{totals[i]}</text>
              {i % every === 0 && (
                <text x={x + bar / 2} y={H - 10} textAnchor="middle" fontSize="11" fill="currentColor" opacity="0.7">{label(w)}</text>
              )}
            </g>
          );
        })}
      </svg>
      <figcaption className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        {byLevel.map(({ l, n }) => (
          <span key={l} className="inline-flex items-center gap-1.5">
            <span className="inline-block h-3 w-3 border border-ink" style={{ background: LEVEL_COLOR[l] }} />
            {LEVEL_LABELS[l]}: <strong>{n}</strong>
          </span>
        ))}
        <span className="font-term text-lg">&gt; {grand} students in total (head counts, so one student at two lectures counts twice)</span>
      </figcaption>
    </figure>
  );
}

/** One bar per semester: total students counted across all levels. */
export function SemesterAttendance({ rows }: { rows: { slug: string; name: string; attendance: number; lectures: number; isCurrent: boolean }[] }) {
  if (rows.length < 2) return null;
  const max = niceMax(Math.max(...rows.map((r) => r.attendance)));
  const slot = (W - PAD.l - PAD.r) / rows.length;
  const bar = Math.min(72, slot * 0.6);
  const y = (v: number) => PAD.t + (1 - v / max) * (H - PAD.t - PAD.b);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full text-ink" role="img" aria-label={`Students per semester: ${rows.map((r) => `${r.name} ${r.attendance}`).join(", ")}.`}>
      <Axis max={max} />
      {rows.map((r, i) => {
        const x = PAD.l + i * slot + (slot - bar) / 2;
        return (
          <g key={r.slug}>
            <title>{`${r.name}: ${r.attendance} students over ${r.lectures} lectures`}</title>
            <rect x={x} y={y(r.attendance)} width={bar} height={y(0) - y(r.attendance)} fill={r.isCurrent ? "var(--color-acm)" : "var(--color-navy)"} stroke="var(--color-ink)" strokeWidth="1.5" />
            <text x={x + bar / 2} y={y(r.attendance) - 5} textAnchor="middle" fontSize="11" fontWeight="700" fill="currentColor">{r.attendance}</text>
            <text x={x + bar / 2} y={H - 10} textAnchor="middle" fontSize="11" fill="currentColor" opacity="0.7">{r.name}</text>
          </g>
        );
      })}
    </svg>
  );
}
