import { type Look, LOOKS, type Sprite } from "@/lib/looks";

// A few things drifting behind the page: leaves in fall, snow in winter, bats
// for Halloween, stars and crescents in Ramadan… Pure CSS, behind every window,
// and gone for members who prefer less motion (or switch it off in the footer).

const SPRITES: Record<Sprite, string[]> = {
  leaf: ["...XX", "..XXX", ".XXX.", "XXX..", "Y...."],
  snow: ["..X..", "X.X.X", ".XXX.", "X.X.X", "..X.."],
  petal: [".X.", "XXX", ".X."],
  light: [".X.", "XXX", ".X."],
  star: ["..X..", "..X..", "XXXXX", ".XXX.", ".X.X."],
  crescent: [".XX", "X..", "X..", "X..", ".XX"],
  confetti: ["XX", "XX"],
  bat: ["X.....X", "XX.X.XX", "XXXXXXX", "...X..."],
  pumpkin: ["..Y..", ".XXX.", "XXXXX", ".XXX."],
  heart: [".X.X.", "XXXXX", ".XXX.", "..X.."],
  question: ["XXX", "..X", ".X.", "...", ".X."],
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

function SpriteSvg({ sprite, color }: { sprite: Sprite; color: string }) {
  const rows = SPRITES[sprite];
  return (
    <svg viewBox={`0 0 ${rows[0].length} ${rows.length}`} shapeRendering="crispEdges" className="h-full w-full">
      {rows.flatMap((row, y) =>
        [...row].map((c, x) =>
          c === "." ? null : <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill={c === "Y" ? (sprite === "leaf" ? "#7a4a21" : "#3a8a3a") : color} />,
        ),
      )}
    </svg>
  );
}

export function LookSky({ look }: { look: Look }) {
  const { sprites, colors } = LOOKS[look];
  return (
    <div className={`season-sky look-${look}`} aria-hidden>
      {FLAKES.map((f, i) => (
        <span
          key={i}
          className="season-flake"
          style={{ left: `${f.left}%`, width: f.size, height: f.size, animationDelay: `${f.delay}s`, animationDuration: `${f.duration}s` } as React.CSSProperties}
        >
          <span className="season-sway" style={{ "--sway": `${f.sway}px`, animationDelay: `${f.delay / 3}s` } as React.CSSProperties}>
            <SpriteSvg sprite={sprites[i % sprites.length]} color={colors[i % colors.length]} />
          </span>
        </span>
      ))}
    </div>
  );
}
