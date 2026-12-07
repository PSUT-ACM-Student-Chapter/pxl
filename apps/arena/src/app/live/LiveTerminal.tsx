"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { hms } from "@/components/format";
import { Pagination } from "@/components/Pagination";
import { Window } from "@/components/Window";
import type { LiveView } from "@/lib/live";
import { paginate } from "@/lib/pagination";

const SHORT: Record<string, string> = {
  WRONG_ANSWER: "WA",
  TIME_LIMIT_EXCEEDED: "TLE",
  MEMORY_LIMIT_EXCEEDED: "MLE",
  RUNTIME_ERROR: "RE",
  IDLENESS_LIMIT_EXCEEDED: "ILE",
  COMPILATION_ERROR: "CE",
  CHALLENGED: "HACKED",
  SKIPPED: "SKIPPED",
};

function until(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86400);
  return d ? `${d}d ${hms(s % 86400)}` : hms(s);
}

function mins(sec: number) {
  const m = Math.floor(sec / 60);
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
}

type VerdictFilter = "all" | "ok" | "wrong" | "fb";

type Award = {
  icon: string;
  title: string;
  winner: string;
  detail: string;
  accent: string;
  handle?: string;
};

export function LiveTerminal({ initial }: { initial: LiveView }) {
  const [view, setView] = useState(initial);
  const [skew, setSkew] = useState(() => initial.serverNow - Date.now());
  const [now, setNow] = useState(() => Date.now() + skew);
  const [verdictFilter, setVerdictFilter] = useState<VerdictFilter>("all");
  const [probFilter, setProbFilter] = useState<string>("");
  const [userFilter, setUserFilter] = useState<string>("");
  const [feedPage, setFeedPage] = useState(1);
  const [feedPageSize, setFeedPageSize] = useState(15);
  const [standingsPages, setStandingsPages] = useState<Record<number, number>>({});
  const [standingsPageSize, setStandingsPageSize] = useState(20);

  const seen = useRef(new Set(initial.feed.map((f) => f.id)));
  const [fresh, setFresh] = useState<Set<number>>(() => new Set());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() + skew), 1000);
    return () => clearInterval(t);
  }, [skew]);

  useEffect(() => {
    let stopped = false;
    const poll = async () => {
      if (document.hidden) return;
      try {
        const res = await fetch("/api/live", { cache: "no-store" });
        if (!res.ok || stopped) return;
        const next = (await res.json()) as LiveView;
        const added = next.feed.filter((f) => !seen.current.has(f.id)).map((f) => f.id);
        added.forEach((id) => seen.current.add(id));
        if (added.length) setFresh(new Set(added));
        setSkew(next.serverNow - Date.now());
        setView(next);
      } catch {
        // offline for a moment
      }
    };
    const onVisible = () => {
      if (!document.hidden) void poll();
    };
    const t = setInterval(poll, view.isLive ? 5000 : 60_000);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [view.isLive]);

  const contestName = (id: number) => view.contests.find((c) => c.id === id)?.name ?? `Contest ${id}`;
  const multi = view.contests.length > 1;
  const next = view.upcoming.find((c) => c.start > now);

  // Derive meaningful round superlatives & problem stats directly from live data.
  const { awards, problemList, players } = useMemo(() => {
    const playerNames = [...new Set(view.standings.map((s) => s.handle))];

    // Problem names and solve stats (keyed by contestId-index so Div. 1 + Div. 2 never collide).
    const probMap = new Map<
      string,
      { key: string; contestId: number; index: string; name: string; rating: number | null; solved: number; attempted: number; tries: number; firstBlood: string | null }
    >();
    for (const c of view.contests) {
      for (const p of c.problems ?? []) {
        const key = `${c.id}-${p.index}`;
        probMap.set(key, { key, contestId: c.id, index: p.index, name: p.name, rating: p.rating, solved: 0, attempted: 0, tries: 0, firstBlood: null });
      }
    }
    for (const f of view.feed) {
      const key = `${f.contestId}-${f.index}`;
      const cur = probMap.get(key) ?? { key, contestId: f.contestId, index: f.index, name: f.name, rating: null, solved: 0, attempted: 0, tries: 0, firstBlood: null };
      if (!cur.name || cur.name === cur.index) cur.name = f.name;
      cur.tries++;
      if (f.firstBlood) cur.firstBlood = f.handle;
      probMap.set(key, cur);
    }
    const contestPlayers = new Map<number, number>();
    for (const r of view.standings) {
      contestPlayers.set(r.contestId, (contestPlayers.get(r.contestId) ?? 0) + 1);
      for (const [idx, cell] of Object.entries(r.cells)) {
        const key = `${r.contestId}-${idx}`;
        const cur = probMap.get(key) ?? { key, contestId: r.contestId, index: idx, name: idx, rating: null, solved: 0, attempted: 0, tries: 0, firstBlood: null };
        cur.attempted++;
        if (cell.acSec != null) cur.solved++;
        probMap.set(key, cur);
      }
    }
    const problemList = [...probMap.values()];

    const list: Award[] = [];

    // 1. First Blood Hunter (most first PSUT solves)
    const fbCounts = new Map<string, string[]>();
    for (const f of view.feed) {
      if (f.firstBlood) fbCounts.set(f.handle, [...(fbCounts.get(f.handle) ?? []), f.index]);
    }
    const topFb = [...fbCounts.entries()].sort((a, b) => b[1].length - a[1].length)[0];
    if (topFb) {
      list.push({
        icon: "🩸",
        title: "FIRST BLOOD HUNTER",
        winner: topFb[0],
        handle: topFb[0],
        detail: `${topFb[1].length} first solve${topFb[1].length === 1 ? "" : "s"} (${topFb[1].sort().join(", ")})`,
        accent: "border-signal/60",
      });
    }

    // 2. Speed Demon (fastest accepted solve in the round)
    const fastest = view.feed
      .filter((f) => f.verdict === "OK")
      .sort((a, b) => a.sec - b.sec)[0];
    if (fastest) {
      list.push({
        icon: "⚡",
        title: "SPEED DEMON",
        winner: fastest.handle,
        handle: fastest.handle,
        detail: `cracked ${fastest.index} in ${mins(fastest.sec)}`,
        accent: "border-amber/80",
      });
    }

    // 3. Most Persistent (cracked a problem after the most wrong tries; fallback: most tries on an unsolved wall)
    let bestSolvedPersist: { handle: string; problem: string; wrong: number } | null = null;
    let bestUnsolvedPersist: { handle: string; problem: string; wrong: number } | null = null;
    for (const r of view.standings) {
      for (const [idx, cell] of Object.entries(r.cells)) {
        if (cell.acSec != null && cell.wrong > 0) {
          if (!bestSolvedPersist || cell.wrong > bestSolvedPersist.wrong) {
            bestSolvedPersist = { handle: r.handle, problem: idx, wrong: cell.wrong };
          }
        } else if (cell.acSec == null && cell.wrong > 0) {
          if (!bestUnsolvedPersist || cell.wrong > bestUnsolvedPersist.wrong) {
            bestUnsolvedPersist = { handle: r.handle, problem: idx, wrong: cell.wrong };
          }
        }
      }
    }
    const persist = bestSolvedPersist ?? bestUnsolvedPersist;
    if (persist) {
      list.push({
        icon: "🪨",
        title: "MOST PERSISTENT",
        winner: persist.handle,
        handle: persist.handle,
        detail: bestSolvedPersist
          ? `solved ${persist.problem} after ${persist.wrong} wrong ${persist.wrong === 1 ? "try" : "tries"}`
          : `${persist.wrong} tries on ${persist.problem} — never gave up`,
        accent: "border-grape/60",
      });
    }

    // 4. Sniper / Cleanest Run (most solves with 0 wrong attempts on solved problems)
    const clean = view.standings
      .filter((r) => r.solved >= 2 && Object.values(r.cells).every((c) => c.wrong === 0))
      .sort((a, b) => b.solved - a.solved || a.penalty - b.penalty)[0];
    if (clean) {
      list.push({
        icon: "🎯",
        title: "CLEANEST RUN",
        winner: clean.handle,
        handle: clean.handle,
        detail: `${clean.solved}/${clean.solved} first-try ACs (0 WAs)`,
        accent: "border-phosphor/70",
      });
    }

    // 5. Clutch Finisher (latest AC in the round)
    const clutch = view.feed
      .filter((f) => f.verdict === "OK")
      .sort((a, b) => b.sec - a.sec)[0];
    if (clutch && clutch.id !== fastest?.id) {
      list.push({
        icon: "⏱️",
        title: "CLUTCH FINISHER",
        winner: clutch.handle,
        handle: clutch.handle,
        detail: `landed ${clutch.index} at ${mins(clutch.sec)}`,
        accent: "border-acm/70",
      });
    }

    // 6. Club Wall (attempted problem with lowest solve rate in its contest)
    const wall = [...problemList]
      .filter((p) => p.attempted > 0 && p.solved < (contestPlayers.get(p.contestId) ?? view.standings.length))
      .sort(
        (a, b) =>
          a.solved / Math.max(1, contestPlayers.get(a.contestId) ?? 1) - b.solved / Math.max(1, contestPlayers.get(b.contestId) ?? 1) ||
          b.tries - a.tries,
      )[0];
    if (wall) {
      const totalInContest = contestPlayers.get(wall.contestId) ?? view.standings.length;
      list.push({
        icon: "🧱",
        title: "CLUB WALL",
        winner: `${wall.index} · ${wall.name}`,
        detail: `${wall.solved}/${totalInContest} solved (${wall.tries} total tries)`,
        accent: "border-line",
      });
    }

    return { awards: list, problemList, players: playerNames };
  }, [view.contests, view.feed, view.standings]);

  const filteredFeed = useMemo(() => {
    return view.feed.filter((f) => {
      if (verdictFilter === "ok" && f.verdict !== "OK") return false;
      if (verdictFilter === "wrong" && (f.verdict === "OK" || f.verdict === "TESTING")) return false;
      if (verdictFilter === "fb" && !f.firstBlood) return false;
      if (probFilter && `${f.contestId}-${f.index}` !== probFilter) return false;
      if (userFilter && f.handle !== userFilter) return false;
      return true;
    });
  }, [view.feed, verdictFilter, probFilter, userFilter]);

  const hasFilter = Boolean(probFilter || userFilter || verdictFilter !== "all");

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className={`flex flex-wrap items-center justify-between gap-4 border-2 border-line p-4 ${view.isLive ? "bg-signal/10" : "bg-surface"}`}>
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            {view.isLive ? (
              <span className="border-2 border-signal bg-signal px-2 py-0.5 font-pixel text-[9px] text-white">
                <span className="blink">●</span> LIVE · {view.standings.length} IN
              </span>
            ) : (
              <span className="border-2 border-line bg-panel px-2 py-0.5 font-pixel text-[9px] text-ink/80">
                LAST ROUND RECAP
              </span>
            )}
            {view.contests.map((c) => {
              const end = c.start + c.durationSec * 1000;
              return (
                <span key={c.id} className="font-term text-xl text-title">
                  <a href={`https://codeforces.com/contest/${c.id}`} target="_blank" rel="noreferrer" className="font-semibold underline hover:text-acm-dark">
                    {c.name} ↗
                  </a>{" "}
                  {view.isLive &&
                    (now < end ? (
                      <span className="text-signal">[{hms((end - now) / 1000)} left]</span>
                    ) : (
                      <span className="text-ink/75">[{c.phase === "SYSTEM_TEST" ? "system testing…" : "waiting for system tests…"}]</span>
                    ))}
                </span>
              );
            })}
          </div>
          {next && (
            <p className="font-term text-lg text-ink/75">
              &gt; next:{" "}
              <a href={`https://codeforces.com/contests/${next.id}`} target="_blank" rel="noreferrer" className="underline">
                {next.name}
              </a>{" "}
              in <strong className="text-title">{until(next.start - now)}</strong>
            </p>
          )}
        </div>

        {!view.isLive && view.contests[0] && (
          <Link href={`/contests?tab=results&round=${view.contests[0].id}`} className="btn">
            RATING CHANGES ▶
          </Link>
        )}
      </div>

      {/* Round Awards / Highlights */}
      {awards.length > 0 && (
        <Window title="ROUND_AWARDS.EXE">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {awards.map((a) => (
              <div key={a.title} className={`border-2 ${a.accent} bg-surface p-3`}>
                <div className="flex items-center gap-1.5 font-pixel text-[8px] tracking-wider text-ink/70">
                  <span aria-hidden>{a.icon}</span>
                  <span>{a.title}</span>
                </div>
                <div className="mt-1 truncate text-base font-bold text-title">
                  {a.handle ? (
                    <Link href={`/u/${encodeURIComponent(a.handle)}`} className="hover:underline">
                      {a.winner}
                    </Link>
                  ) : (
                    a.winner
                  )}
                </div>
                <div className="font-term text-base text-ink/80">{a.detail}</div>
              </div>
            ))}
          </div>
        </Window>
      )}

      {/* PSUT Standings */}
      <Window
        title={
          !multi && view.contests[0]?.problems?.length
            ? `PSUT_STANDINGS (${view.standings.length} PLAYER${view.standings.length === 1 ? "" : "S"} · ${view.contests[0].problems.length} PROBLEM${view.contests[0].problems.length === 1 ? "" : "S"})`
            : `PSUT_STANDINGS (${view.standings.length} PLAYER${view.standings.length === 1 ? "" : "S"})`
        }
      >
        {view.standings.length === 0 ? (
          <p className="font-term text-xl text-ink/70">&gt; no PSUT submissions recorded yet.</p>
        ) : (
          view.contests.map((c) => {
            const rows = view.standings.filter((s) => s.contestId === c.id);
            if (!rows.length) return null;
            const problems = c.problems?.length
              ? c.problems.map((p) => p.index)
              : [...new Set(rows.flatMap((r) => Object.keys(r.cells)))].sort((a, b) =>
                  a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }),
                );
            const paged = paginate(rows, standingsPages[c.id] ?? 1, standingsPageSize);
            return (
              <div key={c.id} className="space-y-2">
                <div className="overflow-x-auto">
                  {multi && (
                    <p className="mb-2 font-semibold">
                      {c.name}
                      {problems.length > 0 && <span className="ml-2 font-term text-base font-normal text-ink/65">({problems.length} problems)</span>}
                    </p>
                  )}
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b-2 border-line font-pixel text-[8px] text-ink/70">
                        <th className="whitespace-nowrap py-2 pr-2">#</th>
                        <th className="whitespace-nowrap py-2 pr-3">MEMBER</th>
                        <th className="whitespace-nowrap py-2 pr-2 text-center">SOLVED</th>
                        <th className="whitespace-nowrap py-2 pr-3 text-right">PEN</th>
                        {problems.map((p) => {
                          const pKey = `${c.id}-${p}`;
                          const info = problemList.find((x) => x.key === pKey);
                          const untouched = !rows.some((r) => r.cells[p]);
                          const tip = info
                            ? `${p} · ${info.name}${info.rating ? ` (${info.rating})` : ""}${untouched ? " — no PSUT attempts yet" : ""}`
                            : p;
                          return (
                            <th key={p} className="whitespace-nowrap px-1.5 py-2 text-center" title={tip}>
                              <button
                                type="button"
                                onClick={() => {
                                  setProbFilter(probFilter === pKey ? "" : pKey);
                                  setFeedPage(1);
                                }}
                                className={`px-1.5 py-0.5 hover:underline ${
                                  probFilter === pKey ? "bg-sky text-title" : untouched ? "text-ink/40 hover:text-ink/80" : ""
                                }`}
                              >
                                {p}
                              </button>
                            </th>
                          );
                        })}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-ink/10">
                      {paged.items.map((r, i) => {
                        const rank = paged.start + i;
                        return (
                          <tr key={r.handle} className={userFilter === r.handle ? "bg-sky/50" : "hover:bg-surface"}>
                            <td className="py-2 pr-2 font-term text-lg tabular-nums text-ink/75">{rank}</td>
                            <td className="py-2 pr-3 whitespace-nowrap">
                              <Link href={`/u/${encodeURIComponent(r.handle)}`} className="font-semibold text-title hover:underline">
                                {r.handle}
                              </Link>
                              <button
                                type="button"
                                onClick={() => {
                                  setUserFilter(userFilter === r.handle ? "" : r.handle);
                                  setFeedPage(1);
                                }}
                                className="ml-2 text-xs text-ink/55 hover:text-acm-dark hover:underline"
                                title={`Filter submissions by ${r.handle}`}
                              >
                                {userFilter === r.handle ? "[filtered]" : "[subs]"}
                              </button>
                            </td>
                            <td className="py-2 pr-2 text-center font-pixel text-xs tabular-nums text-acm-dark">{r.solved}</td>
                            <td className="py-2 pr-3 text-right font-term text-lg tabular-nums text-ink/75">{r.penalty}</td>
                            {problems.map((p) => {
                              const cell = r.cells[p];
                              return (
                                <td key={p} className="px-1.5 py-1.5 text-center">
                                  {!cell ? (
                                    <span className="text-ink/25">·</span>
                                  ) : cell.acSec != null ? (
                                    <div
                                      className="inline-flex flex-col items-center rounded-[3px] border border-phosphor/60 bg-phosphor/15 px-2 py-0.5 leading-none"
                                      title={`Solved at ${hms(cell.acSec)}${cell.wrong ? ` (${cell.wrong} wrong)` : ""}`}
                                    >
                                      <span className="font-semibold text-acm-dark">+{cell.wrong || ""}</span>
                                      <span className="mt-0.5 font-term text-xs text-ink/70">{Math.floor(cell.acSec / 60)}m</span>
                                    </div>
                                  ) : cell.pending ? (
                                    <span className="rounded-[3px] border border-acm/50 bg-acm/10 px-2 py-0.5 font-semibold text-acm-dark">?</span>
                                  ) : (
                                    <span className="rounded-[3px] border border-signal/50 bg-signal/10 px-2 py-0.5 font-semibold text-signal">
                                      -{cell.wrong}
                                    </span>
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      <tr className="border-t-2 border-line bg-surface/70 font-term text-sm text-ink/75">
                        <td colSpan={4} className="whitespace-nowrap py-1.5 pr-3 text-right">
                          PSUT solve rate:
                        </td>
                        {problems.map((p) => {
                          const solved = rows.filter((r) => r.cells[p]?.acSec != null).length;
                          const attempted = rows.filter((r) => r.cells[p] != null).length;
                          const pct = Math.round((solved / rows.length) * 100);
                          return (
                            <td key={p} className={`px-1.5 py-1.5 text-center ${attempted === 0 ? "opacity-45" : ""}`}>
                              <span className="font-semibold text-title">{solved}/{rows.length}</span>
                              <span className="block text-xs leading-none text-ink/60">{pct}%</span>
                            </td>
                          );
                        })}
                      </tr>
                    </tfoot>
                  </table>
                </div>
                <Pagination
                  page={paged.page}
                  total={paged.total}
                  pageSize={standingsPageSize}
                  onPageChange={(p) => setStandingsPages((prev) => ({ ...prev, [c.id]: p }))}
                  onPageSizeChange={(sz) => {
                    setStandingsPageSize(sz);
                    setStandingsPages({});
                  }}
                  pageSizeOptions={[20, 50, 100]}
                  itemLabel="players"
                />
              </div>
            );
          })
        )}
        <p className="mt-3 text-xs text-ink/65">
          Pretests only until system testing ends. Unofficial ICPC-style penalty (minutes + 10 per wrong try).
        </p>
      </Window>

      {/* Submissions Feed with explicit, intuitive filters */}
      <Window title={`SUBMISSIONS (${filteredFeed.length}${filteredFeed.length !== view.feed.length ? ` / ${view.feed.length}` : ""})`}>
        <div className="mb-4 flex flex-wrap items-end gap-3 border-b-2 border-ink/10 pb-3">
          <div>
            <label htmlFor="live-player" className="label block">Player</label>
            <select
              id="live-player"
              value={userFilter}
              onChange={(e) => {
                setUserFilter(e.target.value);
                setFeedPage(1);
              }}
              className="field mt-1 w-44"
            >
              <option value="">All PSUT ({players.length})</option>
              {players.map((h) => (
                <option key={h} value={h}>{h}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="live-problem" className="label block">Problem</label>
            <select
              id="live-problem"
              value={probFilter}
              onChange={(e) => {
                setProbFilter(e.target.value);
                setFeedPage(1);
              }}
              className="field mt-1 w-48"
            >
              <option value="">All problems</option>
              {problemList.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.index}
                  {multi ? ` (${contestName(p.contestId).match(/Div\. ?\d/)?.[0] ?? p.contestId})` : ""} · {p.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by verdict">
            {(
              [
                ["all", "ALL"],
                ["ok", "AC ONLY"],
                ["wrong", "WRONG TRIES"],
                ["fb", "FIRST BLOOD"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setVerdictFilter(id);
                  setFeedPage(1);
                }}
                className={verdictFilter === id ? "btn !py-1.5 !text-[9px]" : "chip"}
              >
                {label}
              </button>
            ))}
          </div>

          {hasFilter && (
            <button
              type="button"
              onClick={() => {
                setUserFilter("");
                setProbFilter("");
                setVerdictFilter("all");
                setFeedPage(1);
              }}
              className="chip"
            >
              RESET ×
            </button>
          )}
        </div>

        {filteredFeed.length === 0 ? (
          <p className="font-term text-xl text-ink/70">
            &gt;{" "}
            {view.feed.length > 0
              ? "no submissions match those filters."
              : view.isLive
                ? "listening for PSUT submissions…"
                : "nothing recorded for this round yet."}
          </p>
        ) : (() => {
          const pagedFeed = paginate(filteredFeed, feedPage, feedPageSize);
          return (
            <>
              <ul className="divide-y divide-ink/10">
                {pagedFeed.items.map((f) => {
                  const ok = f.verdict === "OK";
                  const judging = f.verdict === "TESTING";
                  return (
                    <li
                      key={f.id}
                      className={`flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm ${fresh.has(f.id) ? "bg-sky/40" : ""}`}
                    >
                      <span className="w-16 shrink-0 font-term text-base tabular-nums text-ink/65">{hms(f.sec)}</span>
                      <Link href={`/u/${encodeURIComponent(f.handle)}`} className="w-32 shrink-0 truncate font-semibold text-title hover:underline">
                        {f.handle}
                      </Link>
                      {ok ? (
                        <span className="shrink-0 whitespace-nowrap rounded-[3px] border border-phosphor/70 bg-phosphor/15 px-1.5 py-0.5 font-pixel text-[8px] text-acm-dark">
                          ✔ PASSED
                        </span>
                      ) : judging ? (
                        <span className="shrink-0 whitespace-nowrap rounded-[3px] border border-acm/60 bg-acm/10 px-1.5 py-0.5 font-pixel text-[8px] text-acm-dark">
                          … JUDGING
                        </span>
                      ) : (
                        <span className="shrink-0 whitespace-nowrap rounded-[3px] border border-signal/60 bg-signal/10 px-1.5 py-0.5 font-pixel text-[8px] text-signal">
                          ✗ {SHORT[f.verdict] ?? f.verdict}
                          {f.verdict !== "COMPILATION_ERROR" && f.verdict !== "SKIPPED" ? ` #${f.passedTests + 1}` : ""}
                        </span>
                      )}
                      <span className="min-w-0 flex-1 truncate">
                        <strong className="text-title">{f.index}</strong>
                        {multi ? <span className="text-ink/60"> ({contestName(f.contestId).match(/Div\. ?\d/)?.[0] ?? f.contestId})</span> : null} ·{" "}
                        <span className="text-ink/80">{f.name}</span>
                      </span>
                      {f.firstBlood && (
                        <span className="shrink-0 whitespace-nowrap rounded-[3px] bg-signal px-1.5 py-0.5 font-pixel text-[8px] text-paper">
                          🩸 FIRST BLOOD
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
              <Pagination
                page={pagedFeed.page}
                total={pagedFeed.total}
                pageSize={feedPageSize}
                onPageChange={setFeedPage}
                onPageSizeChange={(sz) => {
                  setFeedPageSize(sz);
                  setFeedPage(1);
                }}
                pageSizeOptions={[15, 30, 50]}
                itemLabel="submissions"
              />
            </>
          );
        })()}
      </Window>
    </div>
  );
}
