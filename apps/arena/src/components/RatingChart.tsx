// Codeforces rating history drawn over the rank color bands.

const BANDS = [
  { from: 0, to: 1200, color: "#e6e6e6" },
  { from: 1200, to: 1400, color: "#c8f2c8" },
  { from: 1400, to: 1600, color: "#bdf2ee" },
  { from: 1600, to: 1900, color: "#c6cdfa" },
  { from: 1900, to: 2100, color: "#f2c4f2" },
  { from: 2100, to: 2400, color: "#ffdcab" },
  { from: 2400, to: 5000, color: "#ffbcbc" },
];

type Point = { at: Date; newRating: number; contestName: string; rank: number };

export function RatingChart({ history }: { history: Point[] }) {
  if (history.length < 2) {
    return <p className="font-term text-xl text-ink/70">&gt; not enough rated contests for a graph yet.</p>;
  }
  const W = 640;
  const H = 220;
  const pad = { l: 40, r: 10, t: 10, b: 20 };
  const ratings = history.map((h) => h.newRating);
  const lo = Math.max(0, Math.floor((Math.min(...ratings) - 100) / 100) * 100);
  const hi = Math.ceil((Math.max(...ratings) + 100) / 100) * 100;
  const t0 = history[0].at.getTime();
  const t1 = history[history.length - 1].at.getTime();
  const x = (t: number) => pad.l + ((t - t0) / Math.max(1, t1 - t0)) * (W - pad.l - pad.r);
  const y = (r: number) => pad.t + (1 - (r - lo) / (hi - lo)) * (H - pad.t - pad.b);
  const ticks = Array.from({ length: 5 }, (_, i) => Math.round((lo + ((hi - lo) * i) / 4) / 50) * 50);

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full border-[3px] border-ink bg-white" role="img" aria-label="Codeforces rating history">
      {BANDS.filter((b) => b.to > lo && b.from < hi).map((b) => (
        <rect key={b.from} x={pad.l} width={W - pad.l - pad.r} y={y(Math.min(b.to, hi))} height={y(Math.max(b.from, lo)) - y(Math.min(b.to, hi))} fill={b.color} />
      ))}
      {ticks.map((t) => (
        <text key={t} x={pad.l - 4} y={y(t) + 4} textAnchor="end" fontSize="11" fontFamily="var(--font-term)" fill="var(--color-ink)">
          {t}
        </text>
      ))}
      <polyline
        points={history.map((h) => `${x(h.at.getTime())},${y(h.newRating)}`).join(" ")}
        fill="none"
        stroke="var(--color-navy)"
        strokeWidth="2"
      />
      {history.map((h, i) => (
        <rect key={i} x={x(h.at.getTime()) - 3} y={y(h.newRating) - 3} width="6" height="6" fill="var(--color-paper)" stroke="var(--color-navy)" strokeWidth="1.5">
          <title>{`${h.contestName}\nrank ${h.rank} → ${h.newRating}`}</title>
        </rect>
      ))}
    </svg>
  );
}
