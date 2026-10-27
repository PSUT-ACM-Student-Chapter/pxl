import type { Season } from "@/lib/season";

// A few things drifting behind the page: leaves in fall, snow in winter, petals
// in spring, specks of sunlight in summer. Pure CSS, behind every window, and
// gone for members who prefer less motion (or switch it off in the footer).

const SPRITES: Record<Season, { rows: string[]; colors: string[] }> = {
  fall: { rows: ["...XX", "..XXX", ".XXX.", "XXX..", "Y...."], colors: ["#e07b24", "#c4452b", "#e2a43a"] },
  winter: { rows: ["..X..", "X.X.X", ".XXX.", "X.X.X", "..X.."], colors: ["#ffffff"] },
  spring: { rows: [".X.", "XXX", ".X."], colors: ["#f4a6c0", "#f7c6d6", "#ffffff"] },
  summer: { rows: [".X.", "XXX", ".X."], colors: ["#f2d046", "#f2b134"] },
};

// Fixed positions and timings (no randomness, so the server and browser agree).
const FLAKES = [
  { left: 4, delay: 0, duration: 19, size: 14, sway: 30 },
  { left: 13, delay: -11, duration: 23, size: 10, sway: -24 },
  { left: 24, delay: -5, duration: 17, size: 12, sway: 36 },
  { left: 37, delay: -15, duration: 25, size: 9, sway: -30 },
  { left: 49, delay: -8, duration: 21, size: 13, sway: 26 },
  { left: 61, delay: -2, duration: 18, size: 10, sway: -34 },
  { left: 72, delay: -13, duration: 24, size: 14, sway: 28 },
  { left: 83, delay: -7, duration: 20, size: 11, sway: -26 },
  { left: 93, delay: -17, duration: 22, size: 12, sway: 32 },
  { left: 56, delay: -20, duration: 26, size: 8, sway: -20 },
  { left: 18, delay: -18, duration: 20, size: 11, sway: 22 },
  { left: 42, delay: -3, duration: 22, size: 13, sway: -28 },
  { left: 78, delay: -21, duration: 19, size: 9, sway: 34 },
  { left: 98, delay: -9, duration: 24, size: 10, sway: -22 },
];

function Sprite({ season, color }: { season: Season; color: string }) {
  const { rows } = SPRITES[season];
  return (
    <svg viewBox={`0 0 ${rows[0].length} ${rows.length}`} shapeRendering="crispEdges" className="h-full w-full">
      {rows.flatMap((row, y) =>
        [...row].map((c, x) =>
          c === "." ? null : <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill={c === "Y" ? "#7a4a21" : color} />,
        ),
      )}
    </svg>
  );
}

export function SeasonSky({ season }: { season: Season }) {
  const { colors } = SPRITES[season];
  return (
    <div className={`season-sky season-${season}`} aria-hidden>
      {FLAKES.map((f, i) => (
        <span
          key={i}
          className="season-flake"
          style={{ left: `${f.left}%`, width: f.size, height: f.size, animationDelay: `${f.delay}s`, animationDuration: `${f.duration}s` } as React.CSSProperties}
        >
          <span className="season-sway" style={{ "--sway": `${f.sway}px`, animationDelay: `${f.delay / 3}s` } as React.CSSProperties}>
            <Sprite season={season} color={colors[i % colors.length]} />
          </span>
        </span>
      ))}
    </div>
  );
}
