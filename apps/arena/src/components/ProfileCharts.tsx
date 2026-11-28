"use client";

import { useState } from "react";
import { gitgudDeltas, performances, solveCurve, thin } from "@/lib/chart-data";
import { plotSvg, yearTicks } from "@/lib/plot";
import { addDaysKey, dayKey, rankColor, weekStart } from "@/lib/scoring";
import { tagColor } from "@/lib/tag-colors";

type ChartDef = { id: string; label: string };
type HistoryPoint = { at: string; oldRating: number; newRating: number };
type QuestPoint = { problemRating: number; ratingAtRoll: number | null };

function ClientBars({ data, every = 1 }: { data: { label: string; value: number; color: string }[]; every?: number }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  const top = data.reduce((b, d) => (d.value > b.value ? d : b), data[0]);
  return (
    <div className="p-4">
      <div className="flex h-52 items-end gap-1 border-b-2 border-line">
        {data.map((d) => (
          <div key={d.label} className="flex h-full flex-1 flex-col items-center justify-end" title={`${d.label}: ${d.value}`}>
            {d === top && d.value > 0 && <span className="mb-1 text-xs font-semibold text-ink">{d.value}</span>}
            <div
              className="w-full rounded-t-sm"
              style={{
                height: `${d.value ? Math.max(2, (d.value / max) * 88) : 0.8}%`,
                background: d.color,
                opacity: d.value ? 1 : 0.2,
              }}
            />
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex gap-1">
        {data.map((d, i) => (
          <span key={d.label} className="flex-1 text-center text-[11px] text-ink/70">
            {i % every === 0 ? d.label : ""}
          </span>
        ))}
      </div>
    </div>
  );
}

/**
 * Renders profile charts client-side as crisp SVGs/bars using data already
 * loaded for the profile page, avoiding server ImageResponse PNG generation.
 * Charts requiring live Codeforces API calls (`extreme`, `speed`) still lazy-load
 * from `/api/graph/<kind>`.
 */
export function ProfileCharts({
  charts,
  handle,
  history,
  solvePoints,
  tags,
  perDay,
  doneQuests,
  nowMs,
}: {
  charts: readonly ChartDef[];
  handle: string;
  history: HistoryPoint[];
  solvePoints: [number, number | null][];
  tags: [string, number][];
  perDay: [string, number][];
  doneQuests: QuestPoint[];
  nowMs: number;
}) {
  const [opened, setOpened] = useState<Set<string>>(() => new Set());
  const markOpen = (id: string, isOpen: boolean) => {
    if (!isOpen) return;
    setOpened((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));
  };

  const renderLocal = (id: string) => {
    if (id === "perf") {
      const perf = performances(history.map((h) => ({ at: new Date(h.at).getTime(), oldRating: h.oldRating, newRating: h.newRating })));
      if (perf.length < 2) return <p className="p-4 text-sm text-ink/70">Not enough rated contests to draw a graph yet.</p>;
      const svg = plotSvg({
        bands: true,
        yStep: 200,
        xTicks: yearTicks(perf[0].at, perf.at(-1)!.at),
        series: [
          { points: history.map((h) => [new Date(h.at).getTime(), h.newRating]), line: true, color: "#13162b", r: 0, opacity: 0.25 },
          { points: perf.map((x) => [x.at, x.perf]), line: true, color: rankColor },
        ],
      });
      return <div className="bg-[#f5f0e3] p-3" dangerouslySetInnerHTML={{ __html: svg }} />;
    }

    if (id === "curve") {
      const curve = solveCurve(solvePoints.map(([at]) => at));
      if (curve.length < 2) return <p className="p-4 text-sm text-ink/70">Not enough solves to draw a graph yet.</p>;
      const svg = plotSvg({
        yStep: Math.max(10, Math.ceil(solvePoints.length / 6 / 50) * 50),
        yPad: 0,
        xTicks: yearTicks(curve[0].at, curve.at(-1)!.at),
        series: [{ points: curve.map((c) => [c.at, c.total]), line: true, color: "#0085ca", r: 0 }],
      });
      return <div className="bg-[#f5f0e3] p-3" dangerouslySetInnerHTML={{ __html: svg }} />;
    }

    if (id === "scatter") {
      const dots = solvePoints
        .filter((p): p is [number, number] => p[1] != null)
        .sort((a, b) => a[0] - b[0]);
      if (dots.length < 2) return <p className="p-4 text-sm text-ink/70">Not enough solves to draw a graph yet.</p>;
      const svg = plotSvg({
        bands: true,
        yStep: 200,
        yPad: 100,
        xTicks: yearTicks(dots[0][0], dots.at(-1)![0]),
        series: [{ points: thin(dots, 4000), color: rankColor, r: 3, opacity: 0.8 }],
      });
      return <div className="bg-[#f5f0e3] p-3" dangerouslySetInnerHTML={{ __html: svg }} />;
    }

    if (id === "howgud") {
      if (!doneQuests.length) return <p className="p-4 text-sm text-ink/70">No gitguds solved yet. Roll one on the Arena!</p>;
      const deltas = gitgudDeltas(doneQuests);
      return (
        <ClientBars
          data={deltas.map((d) => ({
            label: `${d.delta > 0 ? "+" : ""}${d.delta}${d.delta === -300 ? "↓" : d.delta === 500 ? "↑" : ""}`,
            value: d.n,
            color: d.delta < 0 ? "#9aa3b5" : d.delta === 0 ? "#0085ca" : "#3ddc5f",
          }))}
        />
      );
    }

    if (id === "tags") {
      if (!tags.length) return <p className="p-4 text-sm text-ink/70">No tagged solves yet.</p>;
      const max = Math.max(1, ...tags.map(([, n]) => n));
      return (
        <div className="space-y-2 p-4">
          {tags.map(([tag, n]) => (
            <div key={tag} className="flex items-center gap-3 text-sm">
              <span className="w-36 shrink-0 truncate text-right font-medium text-ink/80">{tag}</span>
              <div className="h-5 flex-1 bg-ink/10">
                <div className="h-full" style={{ width: `${Math.max(2, (n / max) * 100)}%`, background: tagColor(tag) }} />
              </div>
              <span className="w-10 shrink-0 font-term text-base">{n}</span>
            </div>
          ))}
        </div>
      );
    }

    if (id === "activity") {
      const dayMap = new Map(perDay);
      const start = weekStart(new Date(nowMs));
      const weeks = Array.from({ length: 26 }, (_, i) => {
        const wStart = new Date(start.getTime() - (25 - i) * 7 * 86400_000);
        const startKey = dayKey(wStart);
        let value = 0;
        for (let d = 0; d < 7; d++) value += dayMap.get(addDaysKey(startKey, d)) ?? 0;
        return { label: startKey.slice(5), value, color: "#0085ca" };
      });
      return <ClientBars data={weeks} every={4} />;
    }

    // `extreme` and `speed` need live Codeforces submissions, so lazy-load their PNGs on open.
    return (
      /* eslint-disable-next-line @next/next/no-img-element */
      <img
        src={`/api/graph/${id}?handle=${encodeURIComponent(handle)}`}
        alt={`${handle}: ${id}`}
        loading="lazy"
        width={1000}
        height={520}
        className="h-auto w-full"
      />
    );
  };

  return (
    <div className="space-y-2">
      {charts.map((c) => (
        <details
          key={c.id}
          className="border-2 border-line bg-surface"
          onToggle={(e) => markOpen(c.id, e.currentTarget.open)}
        >
          <summary className="cursor-pointer px-3 py-1.5 font-pixel text-[9px] leading-relaxed hover:bg-beige">
            {c.label.toUpperCase()}
          </summary>
          {opened.has(c.id) && <div className="border-t-2 border-line">{renderLocal(c.id)}</div>}
        </details>
      ))}
    </div>
  );
}
