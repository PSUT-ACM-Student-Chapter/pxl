import { RANKS } from "@/lib/scoring";

// Pure-geometry SVG plotter for /api/graph/<kind> PNGs.
// IMPORTANT: Never put <text> inside the returned SVG! Next.js ImageResponse
// (Satori + resvg) renders <img src="data:image/svg+xml;base64,..."> without
// Satori's bundled font, turning every SVG <text> glyph into tofu boxes (□□□)
// on Linux/Vercel. Instead, buildPlot returns exact coordinates for all ticks,
// axis titles, and point labels so route.tsx renders them as Satori JSX.

export type Series = {
  points: [number, number][];
  line?: boolean;
  /** One color, or a color per point from its y value (rank colors). */
  color: string | ((y: number) => string);
  r?: number;
  opacity?: number;
};

export type PlotOptions = {
  w?: number;
  h?: number;
  series: Series[];
  /** x ticks: where and what to write under the axis. */
  xTicks: { at: number; label: string }[];
  yStep: number;
  /** Rank color bands behind everything (for rating-valued y). */
  bands?: boolean;
  /** Text next to points (e.g. member handles). */
  labels?: { x: number; y: number; text: string; color: string }[];
  /** Pad the y range (default 10% each side). */
  yPad?: number;
  /** A horizontal reference line (e.g. Δ = 0). */
  zero?: boolean;
  /** Optional axis titles. */
  xLabel?: string;
  yLabel?: string;
};

export type PlacedLabel = { x: number; y: number; text: string; color: string };

export type PlotLayout = {
  w: number;
  h: number;
  svg: string;
  yTicks: { y: number; label: string }[];
  xTicks: { x: number; label: string }[];
  labels: PlacedLabel[];
  xLabel?: string;
  yLabel?: string;
  padLeft: number;
  padBottom: number;
};

type Box = { x: number; y: number; w: number; h: number };

const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

/** Place point labels without overlapping each other or clipping outside the plot. */
function placeLabels(
  raw: { px: number; py: number; text: string; color: string }[],
  bounds: { left: number; right: number; top: number; bottom: number },
) {
  const placed: { box: Box; px: number; py: number; text: string; color: string; nudged: boolean }[] = [];
  for (const item of raw) {
    const bw = Math.max(40, item.text.length * 9 + 12);
    const bh = 20;
    const clampX = (v: number) => Math.max(bounds.left, Math.min(bounds.right - bw, v));
    const clampY = (v: number) => Math.max(bounds.top, Math.min(bounds.bottom - bh, v));
    const candidates: [number, number, boolean][] = [
      [item.px + 8, item.py - bh - 4, false],
      [item.px - bw - 8, item.py - bh - 4, false],
      [item.px + 8, item.py + 6, false],
      [item.px - bw - 8, item.py + 6, false],
      [item.px + 8, item.py - bh - 26, true],
      [item.px + 8, item.py + 28, true],
      [item.px - bw - 8, item.py - bh - 26, true],
      [item.px - bw - 8, item.py + 28, true],
      [item.px + 8, item.py - bh - 48, true],
      [item.px + 8, item.py + 50, true],
    ];
    let chosen: { box: Box; nudged: boolean } | null = null;
    for (const [cx, cy, nudged] of candidates) {
      const box = { x: clampX(cx), y: clampY(cy), w: bw, h: bh };
      if (!placed.some((p) => overlaps(p.box, box))) {
        chosen = { box, nudged };
        break;
      }
    }
    if (!chosen) continue;
    placed.push({ ...chosen, px: item.px, py: item.py, text: item.text, color: item.color });
  }
  return placed;
}

export function buildPlot({ w = 940, h = 400, series, xTicks, yStep, bands = false, labels = [], yPad, zero = false, xLabel, yLabel }: PlotOptions): PlotLayout {
  const all = series.flatMap((s) => s.points);
  const xs = all.map((p) => p[0]);
  const ys = all.map((p) => p[1]);
  const pad = yPad ?? Math.max(yStep / 2, (Math.max(...ys) - Math.min(...ys)) * 0.1);
  const lo = Math.min(...ys, zero ? 0 : Infinity) - pad;
  const hi = Math.max(Math.max(...ys, zero ? 0 : -Infinity) + pad, lo + 1);
  const x0 = Math.min(...xs);
  const x1 = Math.max(Math.max(...xs), x0 + 1);

  const padLeft = yLabel ? 78 : 60;
  const padRight = 20;
  const padTop = 12;
  const padBottom = xLabel ? 48 : 30;
  const plotW = w - padLeft - padRight;
  const plotH = h - padTop - padBottom;

  const x = (v: number) => padLeft + ((v - x0) / (x1 - x0)) * plotW;
  const y = (v: number) => padTop + (1 - (v - lo) / (hi - lo)) * plotH;

  const out: string[] = [];
  if (bands) {
    RANKS.forEach((k, i) => {
      const top = Math.min(hi, RANKS[i + 1]?.min ?? 5000);
      const bottom = Math.max(lo, k.min);
      if (top > bottom) out.push(`<rect x="${padLeft}" y="${y(top).toFixed(1)}" width="${plotW}" height="${(y(bottom) - y(top)).toFixed(1)}" fill="${k.color}" fill-opacity="0.14"/>`);
    });
  }

  const placedYTicks: { y: number; label: string }[] = [];
  let step = Math.max(1, yStep);
  while ((hi - lo) / step > 12) step *= 2;
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) {
    const py = y(v);
    out.push(`<line x1="${padLeft}" x2="${w - padRight}" y1="${py.toFixed(1)}" y2="${py.toFixed(1)}" stroke="#13162b" stroke-opacity="0.09"/>`);
    placedYTicks.push({ y: py, label: String(v) });
  }
  if (zero) {
    const py0 = y(0);
    out.push(`<line x1="${padLeft}" x2="${w - padRight}" y1="${py0.toFixed(1)}" y2="${py0.toFixed(1)}" stroke="#13162b" stroke-opacity="0.45" stroke-width="1.5"/>`);
  }

  const placedXTicks: { x: number; label: string }[] = [];
  for (const t of xTicks) {
    if (t.at < x0 || t.at > x1) continue;
    const px = x(t.at);
    out.push(`<line x1="${px.toFixed(1)}" x2="${px.toFixed(1)}" y1="${h - padBottom}" y2="${h - padBottom + 5}" stroke="#13162b" stroke-opacity="0.3"/>`);
    placedXTicks.push({ x: px, label: t.label });
  }

  // Axis frame lines
  out.push(`<line x1="${padLeft}" x2="${w - padRight}" y1="${h - padBottom}" y2="${h - padBottom}" stroke="#13162b" stroke-opacity="0.25" stroke-width="1.5"/>`);

  for (const s of series) {
    const color = (v: number) => (typeof s.color === "string" ? s.color : s.color(v));
    if (s.line && s.points.length > 1) {
      const d = s.points.map(([px, py], i) => `${i ? "L" : "M"}${x(px).toFixed(1)},${y(py).toFixed(1)}`).join(" ");
      out.push(`<path d="${d}" fill="none" stroke="${typeof s.color === "string" ? s.color : "#13162b"}" stroke-width="2.5" stroke-opacity="${s.opacity ?? 1}"/>`);
    }
    const r = s.r ?? 4.5;
    if (r > 0) {
      for (const [px, py] of s.points) {
        out.push(`<circle cx="${x(px).toFixed(1)}" cy="${y(py).toFixed(1)}" r="${r}" fill="${color(py)}" fill-opacity="${s.opacity ?? 1}"${r >= 4 ? ' stroke="white" stroke-width="1.5"' : ""}/>`);
      }
    }
  }

  const placedLabels = placeLabels(
    labels.map((l) => ({ px: x(l.x), py: y(l.y), text: l.text, color: l.color })),
    { left: padLeft + 4, right: w - padRight - 4, top: padTop + 2, bottom: h - padBottom - 4 },
  );
  for (const l of placedLabels) {
    if (l.nudged) {
      const cx = l.box.x + l.box.w / 2;
      const cy = l.box.y + l.box.h / 2;
      out.push(`<line x1="${l.px.toFixed(1)}" y1="${l.py.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${cy.toFixed(1)}" stroke="#13162b" stroke-opacity="0.35" stroke-width="1" stroke-dasharray="3 2"/>`);
    }
  }

  return {
    w,
    h,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${out.join("")}</svg>`,
    yTicks: placedYTicks,
    xTicks: placedXTicks,
    labels: placedLabels.map((l) => ({ x: l.box.x, y: l.box.y, text: l.text, color: l.color })),
    xLabel,
    yLabel,
    padLeft,
    padBottom,
  };
}

/** Year ticks between two times (ms). */
export function yearTicks(t0: number, t1: number) {
  const ticks = [];
  for (let yr = new Date(t0).getUTCFullYear() + 1; yr <= new Date(t1).getUTCFullYear(); yr++) ticks.push({ at: Date.UTC(yr, 0, 1), label: String(yr) });
  // A short span crosses no new year: label the months instead.
  if (ticks.length < 2) {
    const months = [];
    const d = new Date(t0);
    for (let m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).getTime(); m <= t1; ) {
      const md = new Date(m);
      months.push({ at: m, label: md.toLocaleString("en-GB", { month: "short", timeZone: "UTC" }) + (md.getUTCMonth() === 0 ? ` ${md.getUTCFullYear()}` : "") });
      m = Date.UTC(md.getUTCFullYear(), md.getUTCMonth() + 1, 1);
    }
    const every = Math.ceil(months.length / 8);
    return months.filter((_, i) => i % every === 0);
  }
  return ticks;
}
