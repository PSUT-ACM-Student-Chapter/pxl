import { RANKS } from "@/lib/scoring";

// A small SVG plotter for charts that need axes (lines and dots), shared by
// the Discord PNG route (/api/graph/[kind]) and the client-side ProfileCharts.

export type Series = {
  points: [number, number][];
  line?: boolean;
  /** One color, or a color per point from its y value (rank colors). */
  color: string | ((y: number) => string);
  r?: number;
  opacity?: number;
};

type PlotOptions = {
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
};

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function plotSvg({ w = 940, h = 400, series, xTicks, yStep, bands = false, labels = [], yPad, zero = false }: PlotOptions) {
  const all = series.flatMap((s) => s.points);
  const xs = all.map((p) => p[0]);
  const ys = all.map((p) => p[1]);
  const pad = yPad ?? Math.max(yStep / 2, (Math.max(...ys) - Math.min(...ys)) * 0.1);
  const lo = Math.min(...ys, zero ? 0 : Infinity) - pad;
  const hi = Math.max(...ys, zero ? 0 : -Infinity) + pad;
  const x0 = Math.min(...xs);
  const x1 = Math.max(Math.max(...xs), x0 + 1);
  const x = (v: number) => 60 + ((v - x0) / (x1 - x0)) * (w - 80);
  const y = (v: number) => 10 + (1 - (v - lo) / (hi - lo)) * (h - 40);
  const out: string[] = [];
  if (bands) {
    RANKS.forEach((k, i) => {
      const top = Math.min(hi, RANKS[i + 1]?.min ?? 5000);
      const bottom = Math.max(lo, k.min);
      if (top > bottom) out.push(`<rect x="60" y="${y(top)}" width="${w - 80}" height="${y(bottom) - y(top)}" fill="${k.color}" fill-opacity="0.14"/>`);
    });
  }
  for (let v = Math.ceil(lo / yStep) * yStep; v <= hi; v += yStep) {
    out.push(`<line x1="60" x2="${w - 20}" y1="${y(v)}" y2="${y(v)}" stroke="#13162b" stroke-opacity="0.08"/>`);
    out.push(`<text x="54" y="${y(v) + 5}" font-size="15" text-anchor="end" fill="#5b5f73">${v}</text>`);
  }
  if (zero) out.push(`<line x1="60" x2="${w - 20}" y1="${y(0)}" y2="${y(0)}" stroke="#13162b" stroke-opacity="0.45" stroke-width="1.5"/>`);
  for (const t of xTicks) {
    if (t.at < x0 || t.at > x1) continue;
    out.push(`<text x="${x(t.at)}" y="${h - 6}" font-size="15" text-anchor="middle" fill="#5b5f73">${esc(t.label)}</text>`);
  }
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
  for (const l of labels) {
    out.push(`<text x="${x(l.x) + 8}" y="${y(l.y) - 8}" font-size="16" font-weight="700" fill="${l.color}" stroke="white" stroke-width="3" paint-order="stroke">${esc(l.text)}</text>`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" class="h-auto w-full">${out.join("")}</svg>`;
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
