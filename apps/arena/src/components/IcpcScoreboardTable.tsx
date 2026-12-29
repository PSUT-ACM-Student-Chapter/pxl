"use client";

import {
  formatTeamCategorySuffix,
  isUnofficialCategory,
  type IcpcStandingsScope,
  type IcpcTeamCategory,
} from "@/lib/icpc-standings-policy";

export type UnifiedScoreboardProblem = {
  id: string;
  letter: string;
  balloonColor?: string | null;
};

export type UnifiedScoreboardCell = {
  letter: string;
  solved: boolean;
  attempts: number;
  pending: number;
  time: number | null;
  firstToSolve: boolean;
};

export type UnifiedScoreboardRow = {
  rank: number;
  teamId: string;
  teamName: string;
  affiliation?: string | null;
  category?: IcpcTeamCategory;
  isMe?: boolean;
  solved: number;
  penalty: number;
  problems: UnifiedScoreboardCell[];
};

export const FROZEN_SNOWFLAKES = [
  { left: "4%", delay: "0s", duration: "6.5s", size: "13px", glyph: "❄" },
  { left: "11%", delay: "1.6s", duration: "7.8s", size: "10px", glyph: "❅" },
  { left: "19%", delay: "0.7s", duration: "6.0s", size: "15px", glyph: "❄" },
  { left: "28%", delay: "2.3s", duration: "7.2s", size: "11px", glyph: "❆" },
  { left: "37%", delay: "1.1s", duration: "6.8s", size: "14px", glyph: "❄" },
  { left: "46%", delay: "2.9s", duration: "8.1s", size: "10px", glyph: "❅" },
  { left: "55%", delay: "0.4s", duration: "6.3s", size: "15px", glyph: "❄" },
  { left: "64%", delay: "2.0s", duration: "7.5s", size: "12px", glyph: "❆" },
  { left: "73%", delay: "1.4s", duration: "6.6s", size: "14px", glyph: "❄" },
  { left: "82%", delay: "3.2s", duration: "7.9s", size: "11px", glyph: "❅" },
  { left: "91%", delay: "0.9s", duration: "6.4s", size: "14px", glyph: "❄" },
  { left: "96%", delay: "2.6s", duration: "7.1s", size: "10px", glyph: "❆" },
] as const;

export function FrozenSnowOverlay({ stage = false }: { stage?: boolean }) {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
      {FROZEN_SNOWFLAKES.map((flake, i) => (
        <span
          key={i}
          className={`icpc-snowflake ${stage ? "text-sky-200/70" : "text-sky-400/75 dark:text-sky-200/75"}`}
          style={{
            left: flake.left,
            fontSize: flake.size,
            animationDelay: flake.delay,
            animationDuration: flake.duration,
          }}
        >
          {flake.glyph}
        </span>
      ))}
    </div>
  );
}

export function ScoreboardColorLegend({ stage = false }: { stage?: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] font-bold">
      <span className="border border-emerald-500 bg-emerald-700 px-1.5 py-0.5 text-white">★ First AC</span>
      <span
        className={`border border-emerald-500/70 bg-emerald-500/20 px-1.5 py-0.5 ${
          stage ? "text-emerald-200" : "text-emerald-800 dark:text-emerald-200"
        }`}
      >
        + AC
      </span>
      <span
        className={`border border-rose-500/70 bg-rose-500/20 px-1.5 py-0.5 ${
          stage ? "text-rose-200" : "text-rose-700 dark:text-rose-300"
        }`}
      >
        -1 WA
      </span>
      <span
        className={`border border-violet-500/70 bg-violet-500/20 px-1.5 py-0.5 ${
          stage ? "text-violet-200" : "text-violet-800 dark:text-violet-200"
        }`}
      >
        ? Pending / Blind
      </span>
    </div>
  );
}

export function unifiedCellTone(cell: UnifiedScoreboardCell | undefined, stage: boolean): string {
  if (!cell) return stage ? "text-slate-600" : "";
  if (cell.solved) {
    if (cell.firstToSolve) {
      return "border border-emerald-500 bg-emerald-700 font-bold text-white shadow-sm";
    }
    return stage
      ? "border border-emerald-400/50 bg-emerald-500/25 font-bold text-emerald-100"
      : "border border-emerald-500/50 bg-emerald-500/25 font-bold text-emerald-800 dark:text-emerald-200";
  }
  if (cell.pending > 0) {
    return stage
      ? "border border-violet-400/50 bg-violet-500/25 font-bold text-violet-100"
      : "border border-violet-500/50 bg-violet-500/25 font-bold text-violet-800 dark:text-violet-200";
  }
  if (cell.attempts > 0) {
    return stage
      ? "border border-rose-400/40 bg-rose-500/20 font-bold text-rose-200"
      : "border border-rose-500/40 bg-rose-500/20 font-bold text-rose-700 dark:text-rose-300";
  }
  return stage ? "text-slate-600" : "";
}

export function IcpcScoreboardTable({
  problems,
  rows,
  isFrozen,
  variant = "hub",
  emptyText = "No scoreboard rows yet.",
  errorText = null,
  scope = "all",
  onScopeChange,
  showScopeToggle = false,
  myTeamId = null,
}: {
  problems: readonly UnifiedScoreboardProblem[];
  rows: readonly UnifiedScoreboardRow[];
  isFrozen: boolean;
  variant?: "hub" | "projector";
  emptyText?: string;
  errorText?: string | null;
  scope?: IcpcStandingsScope;
  onScopeChange?: (scope: IcpcStandingsScope) => void;
  showScopeToggle?: boolean;
  myTeamId?: string | null;
}) {
  const stage = variant === "projector";
  const compactStage = stage && problems.length >= 10;

  return (
    <div
      className={`relative overflow-x-clip ${
        stage
          ? isFrozen
            ? "rounded border-2 border-sky-400/75 bg-gradient-to-b from-sky-500/20 via-cyan-500/10 to-slate-900/80 shadow-[0_0_40px_rgba(56,189,248,0.18)]"
            : "rounded border border-slate-700/80 bg-slate-900/65"
          : isFrozen
            ? "border-2 border-sky-400/80 bg-gradient-to-b from-sky-500/15 via-cyan-500/5 to-panel p-5 space-y-3"
            : "border-2 border-line bg-panel p-5 space-y-3"
      }`}
    >
      {isFrozen && <FrozenSnowOverlay stage={stage} />}

      <div
        className={`relative z-10 flex flex-wrap items-center justify-between gap-2 ${
          stage ? "border-b border-slate-700/80 px-4 py-3" : ""
        }`}
      >
        <div className="flex flex-wrap items-center gap-2">
          <h2 className={`font-pixel ${stage ? "text-xs md:text-sm text-white" : "text-sm text-title"}`}>
            {isFrozen ? "❄️ FROZEN STANDINGS" : "🏆 LIVE SCOREBOARD"}
          </h2>
          {isFrozen && (
            <span
              className={`border border-sky-400/80 bg-sky-500/20 px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${
                stage ? "text-sky-200" : "text-sky-800 dark:text-sky-200"
              }`}
            >
              ❄ FROZEN · BLIND HOUR
            </span>
          )}
          {showScopeToggle && onScopeChange && (
            <div
              role="group"
              aria-label="Standings filter"
              className={`inline-flex border font-mono text-[11px] font-bold ${
                stage
                  ? "rounded border-slate-600 bg-slate-800/80"
                  : "border-line/60 bg-surface"
              }`}
            >
              <button
                type="button"
                onClick={() => onScopeChange("official")}
                aria-pressed={scope === "official"}
                className={`px-2 py-0.5 transition-colors focus-visible:outline-2 focus-visible:outline-amber focus-visible:outline-offset-[-2px] ${
                  stage ? "rounded-l" : ""
                } ${
                  scope === "official"
                    ? stage
                      ? "bg-cyan-500/30 text-cyan-100"
                      : "bg-acm text-white"
                    : stage
                      ? "text-slate-300 hover:bg-slate-700/70"
                      : "text-ink/75 hover:bg-panel"
                }`}
              >
                Official
              </button>
              <button
                type="button"
                onClick={() => onScopeChange("all")}
                aria-pressed={scope === "all"}
                className={`border-l px-2 py-0.5 transition-colors focus-visible:outline-2 focus-visible:outline-amber focus-visible:outline-offset-[-2px] ${
                  stage ? "rounded-r border-slate-600" : "border-line/40"
                } ${
                  scope === "all"
                    ? stage
                      ? "bg-cyan-500/30 text-cyan-100"
                      : "bg-acm text-white"
                    : stage
                      ? "text-slate-300 hover:bg-slate-700/70"
                      : "text-ink/75 hover:bg-panel"
                }`}
              >
                Unofficial (All)
              </button>
            </div>
          )}
          {errorText && (
            <span className={`font-mono text-xs ${stage ? "text-rose-300" : "text-rose-800 dark:text-rose-200"}`}>
              {errorText}
            </span>
          )}
        </div>
        <ScoreboardColorLegend stage={stage} />
      </div>

      {rows.length === 0 ? (
        <p
          className={`relative z-10 ${
            stage ? "px-4 py-12 text-center font-mono text-sm text-slate-400" : "font-term text-base text-ink/70"
          }`}
        >
          {emptyText}
        </p>
      ) : (
        <div className={`relative z-10 ${stage ? "max-xl:overflow-x-auto xl:overflow-x-clip" : "overflow-x-auto"}`}>
          <table
            className={`w-full border-collapse text-left font-mono ${
              compactStage ? "text-xs" : stage ? "text-sm" : "text-xs"
            }`}
          >
            <thead className={`sticky top-0 z-20 ${stage ? "bg-slate-900 shadow-sm" : "bg-panel"}`}>
              <tr
                className={
                  stage
                    ? "border-b border-slate-700 bg-slate-900 text-xs uppercase text-slate-300"
                    : "border-b-2 border-line/40 bg-panel text-ink/70"
                }
              >
                <th
                  className={`${
                    compactStage ? "w-10 px-1.5 py-2.5" : stage ? "w-14 px-3 py-3" : "py-2 pr-2"
                  } text-center`}
                >
                  #
                </th>
                <th
                  className={
                    compactStage
                      ? "min-w-[155px] max-w-[220px] px-2 py-2.5"
                      : stage
                        ? "min-w-[200px] px-3 py-3"
                        : "py-2 pr-3"
                  }
                >
                  Team
                </th>
                <th
                  className={`${
                    compactStage ? "w-12 px-1.5 py-2.5" : stage ? "w-20 px-3 py-3" : "py-2 pr-2"
                  } text-center`}
                >
                  {compactStage ? "=" : "Solved"}
                </th>
                <th
                  className={`${
                    compactStage ? "w-16 px-1.5 py-2.5" : stage ? "w-24 px-3 py-3" : "py-2 pr-3"
                  } text-center`}
                >
                  {compactStage ? "Pen" : "Penalty"}
                </th>
                {problems.map((p) => (
                  <th
                    key={p.id}
                    className={`${
                      compactStage
                        ? "min-w-[48px] px-1 py-2.5"
                        : stage
                          ? "min-w-[64px] px-1.5 py-3"
                          : "min-w-[54px] px-1.5 py-2"
                    } text-center font-bold`}
                  >
                    <div className="inline-flex items-center justify-center gap-1">
                      {p.balloonColor && (
                        <span
                          className={`inline-block shrink-0 rounded-full border ${
                            compactStage
                              ? "h-2.5 w-2.5 border-white/40"
                              : stage
                                ? "h-3 w-3 border-white/40"
                                : "h-2.5 w-2.5 border-line/40"
                          }`}
                          style={{ backgroundColor: p.balloonColor }}
                        />
                      )}
                      <span className={stage ? (compactStage ? "text-xs font-bold text-white" : "text-sm font-bold text-white") : ""}>
                        {p.letter}
                      </span>
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className={stage ? "divide-y divide-slate-800/90" : ""}>
              {rows.map((r) => {
                const cellByLetter = new Map(r.problems.map((c) => [c.letter, c]));
                const isUnofficial = isUnofficialCategory(r.category);
                const categorySuffix = formatTeamCategorySuffix(r.category);
                const isMyTeam = Boolean(r.isMe || (myTeamId && r.teamId === myTeamId));
                return (
                  <tr
                    key={r.teamId}
                    className={
                      stage
                        ? "transition-colors hover:bg-slate-800/50"
                        : `border-b border-line/20 ${isMyTeam ? "bg-acm/15 font-bold" : "hover:bg-surface/60"}`
                    }
                  >
                    <td
                      className={`text-center tabular-nums ${
                        compactStage
                          ? `px-1.5 py-2 text-sm font-bold ${isUnofficial || r.rank <= 0 ? "text-slate-400" : "text-slate-300"}`
                          : stage
                            ? `px-3 py-3 text-base font-bold ${isUnofficial || r.rank <= 0 ? "text-slate-400" : "text-slate-300"}`
                            : `py-2 pr-2 ${isUnofficial || r.rank <= 0 ? "text-ink/55" : ""}`
                      }`}
                      title={isUnofficial ? "Out of competition (unranked)" : undefined}
                    >
                      {isUnofficial || r.rank <= 0 ? (
                        <span aria-label="Out of competition (unranked)">*</span>
                      ) : (
                        r.rank
                      )}
                    </td>
                    <td className={compactStage ? "max-w-[220px] px-2 py-2" : stage ? "px-3 py-3" : "py-2 pr-3"}>
                      <div
                        className="flex min-w-0 items-baseline gap-1.5"
                        title={categorySuffix ? `${r.teamName} ${categorySuffix}` : r.teamName}
                      >
                        <span
                          className={
                            compactStage
                              ? "min-w-0 truncate font-sans text-sm font-semibold text-white"
                              : stage
                                ? "font-sans text-base font-semibold text-white"
                                : ""
                          }
                        >
                          {r.teamName}
                        </span>
                        {categorySuffix && (
                          <span
                            className={`shrink-0 font-mono text-[11px] font-normal ${
                              stage ? "text-cyan-300/90" : "text-ink/60"
                            }`}
                          >
                            {categorySuffix}
                          </span>
                        )}
                      </div>
                      {stage && r.affiliation && (
                        <p className={`font-sans text-xs text-slate-400 ${compactStage ? "truncate" : ""}`}>
                          {r.affiliation}
                        </p>
                      )}
                    </td>
                    <td
                      className={`text-center font-bold tabular-nums ${
                        compactStage
                          ? "px-1.5 py-2 text-base text-emerald-300"
                          : stage
                            ? "px-3 py-3 text-lg text-emerald-300"
                            : "py-2 pr-2"
                      }`}
                    >
                      {r.solved}
                    </td>
                    <td
                      className={`text-center tabular-nums ${
                        compactStage
                          ? "px-1.5 py-2 text-xs text-slate-300"
                          : stage
                            ? "px-3 py-3 text-sm text-slate-300"
                            : "py-2 pr-3"
                      }`}
                    >
                      {r.penalty}
                    </td>
                    {problems.map((hdr) => {
                      const cell = cellByLetter.get(hdr.letter);
                      const tone = unifiedCellTone(cell, stage);
                      let top = stage ? "·" : "";
                      let sub = "";
                      if (cell?.solved) {
                        top = `${cell.firstToSolve ? "★" : ""}+${cell.attempts > 1 ? cell.attempts - 1 : ""}`;
                        sub = cell.time !== null ? `${cell.time}m` : "";
                      } else if ((cell?.pending ?? 0) > 0) {
                        top = `?${cell!.pending > 1 ? cell!.pending : ""}`;
                        sub = cell!.attempts > 0 ? `(${cell!.attempts})` : "";
                      } else if ((cell?.attempts ?? 0) > 0) {
                        top = `-${cell!.attempts}`;
                      }
                      return (
                        <td
                          key={hdr.id}
                          className={`${
                            compactStage
                              ? "px-0.5 py-1.5"
                              : stage
                                ? "px-1.5 py-2"
                                : "border-l border-line/15 px-1 py-1"
                          } text-center tabular-nums`}
                        >
                          <div
                            className={`${
                              compactStage ? "rounded px-1 py-1" : stage ? "rounded px-1.5 py-1.5" : "px-1.5 py-1"
                            } ${tone}`}
                          >
                            <div className={`${compactStage ? "text-xs" : stage ? "text-sm" : "text-xs"} font-bold leading-tight`}>
                              {top || "\u00A0"}
                            </div>
                            {sub && (
                              <div className={`${compactStage ? "text-[10px]" : stage ? "text-[11px]" : "text-[10px]"} leading-tight opacity-85`}>
                                {sub}
                              </div>
                            )}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
