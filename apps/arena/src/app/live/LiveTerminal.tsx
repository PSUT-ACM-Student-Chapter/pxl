"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { hms } from "@/components/format";
import type { LiveView } from "@/lib/live";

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

export function LiveTerminal({ initial }: { initial: LiveView }) {
  const [view, setView] = useState(initial);
  const [skew, setSkew] = useState(() => initial.serverNow - Date.now());
  const [now, setNow] = useState(() => Date.now() + skew);
  // Feed lines that arrived since the page opened get a flash.
  const seen = useRef(new Set(initial.feed.map((f) => f.id)));
  const [fresh, setFresh] = useState<Set<number>>(() => new Set());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() + skew), 1000);
    return () => clearInterval(t);
  }, [skew]);

  const nextStart = view.upcoming.find((c) => c.start > view.serverNow)?.start ?? null;

  useEffect(() => {
    let stopped = false;
    let wakeTimer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      if (document.visibilityState !== "visible") return;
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
    if (view.isLive) {
      const onVisibility = () => {
        if (document.visibilityState === "visible") poll();
      };
      const t = setInterval(poll, 5000);
      document.addEventListener("visibilitychange", onVisibility);
      return () => {
        stopped = true;
        clearInterval(t);
        document.removeEventListener("visibilitychange", onVisibility);
      };
    }
    // Idle: don't poll continuously, but wake up once right when the next upcoming round starts.
    if (!nextStart) return;
    const scheduleWake = () => {
      clearTimeout(wakeTimer);
      const delay = nextStart - (Date.now() + skew) + 2000;
      if (delay <= 0) {
        poll();
      } else if (delay <= 6 * 3600_000) {
        wakeTimer = setTimeout(poll, delay);
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") scheduleWake();
      else clearTimeout(wakeTimer);
    };
    if (document.visibilityState === "visible") scheduleWake();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stopped = true;
      clearTimeout(wakeTimer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [view.isLive, nextStart, skew]);

  const contestName = (id: number) => view.contests.find((c) => c.id === id)?.name ?? `Contest ${id}`;
  const multi = view.contests.length > 1;
  const next = view.upcoming.find((c) => c.start > now);

  return (
    <div className="crt min-h-[70vh] px-4 py-4 text-lg leading-snug sm:px-6 sm:text-xl">
      {/* Status line */}
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-phosphor/40 pb-3">
        <h1 className="font-pixel text-xs sm:text-sm">PXL://LIVE</h1>
        {view.isLive ? (
          <span className="text-signal">
            <span className="blink">●</span> LIVE · {view.standings.length} PSUT player{view.standings.length === 1 ? "" : "s"} in
          </span>
        ) : (
          <span className="opacity-70">no round running</span>
        )}
      </div>

      {view.contests.map((c) => {
        const end = c.start + c.durationSec * 1000;
        return (
          <p key={c.id} className="mt-2">
            &gt; {view.isLive ? "" : "last round: "}
            <a href={`https://codeforces.com/contest/${c.id}`} target="_blank" rel="noreferrer" className="underline">
              {c.name}
            </a>{" "}
            {view.isLive &&
              (now < end ? (
                <span className="text-amber">[{hms((end - now) / 1000)} left]</span>
              ) : (
                <span className="text-glow">[{c.phase === "SYSTEM_TEST" ? "system testing…" : "waiting for system tests…"}]</span>
              ))}
          </p>
        );
      })}
      {next && (
        <p className="mt-1 opacity-80">
          &gt; next:{" "}
          <a href={`https://codeforces.com/contests/${next.id}`} target="_blank" rel="noreferrer" className="underline">
            {next.name}
          </a>{" "}
          in <span className="text-amber">{until(next.start - now)}</span>
        </p>
      )}

      <div className="mt-5 grid gap-6 lg:grid-cols-[3fr_2fr]">
        {/* Feed */}
        <section aria-label="Live submissions">
          <h2 className="mb-2 font-pixel text-[10px] opacity-80">SUBMISSIONS</h2>
          {view.feed.length === 0 ? (
            <p className="opacity-70">
              &gt;{" "}
              {view.isLive
                ? "listening for PSUT submissions… (PXL checks a few players every few seconds)"
                : "nothing recorded for this round. open this page during the next one!"}
              <span className="blink">_</span>
            </p>
          ) : (
            <ul className="space-y-0.5">
              {view.feed.map((f) => {
                const ok = f.verdict === "OK";
                const judging = f.verdict === "TESTING";
                return (
                  <li key={f.id} className={`break-words ${fresh.has(f.id) ? "live-flash" : ""} ${ok || judging ? "" : "opacity-75"}`}>
                    <span className="opacity-60">[{hms(f.sec)}]</span>{" "}
                    <Link href={`/u/${f.handle}`} className="text-paper hover:underline">
                      {f.handle}
                    </Link>{" "}
                    {ok ? (
                      <span className="text-phosphor">✔ PASSED</span>
                    ) : judging ? (
                      <span className="text-glow">… judging</span>
                    ) : (
                      <span className="text-amber">
                        ✗ {SHORT[f.verdict] ?? f.verdict}
                        {f.verdict !== "COMPILATION_ERROR" && f.verdict !== "SKIPPED" ? ` on test ${f.passedTests + 1}` : ""}
                      </span>
                    )}{" "}
                    {f.index}
                    {multi ? <span className="opacity-60"> ({contestName(f.contestId).match(/Div\. ?\d/)?.[0] ?? f.contestId})</span> : null} ·{" "}
                    <span className="opacity-70">{f.name}</span>
                    {f.firstBlood && <span className="ml-2 bg-signal px-1 text-paper">FIRST PSUT SOLVE</span>}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Standings */}
        <section aria-label="PSUT standings">
          <h2 className="mb-2 font-pixel text-[10px] opacity-80">PSUT STANDINGS (unofficial)</h2>
          {view.standings.length === 0 ? (
            <p className="opacity-70">&gt; empty</p>
          ) : (
            view.contests.map((c) => {
              const rows = view.standings.filter((s) => s.contestId === c.id);
              if (!rows.length) return null;
              const problems = [...new Set(rows.flatMap((r) => Object.keys(r.cells)))].sort();
              return (
                <div key={c.id} className="mb-4 overflow-x-auto">
                  {multi && <p className="mb-1 opacity-70">{c.name}</p>}
                  <table className="w-full text-left">
                    <thead className="opacity-70">
                      <tr>
                        <th className="pr-2">#</th>
                        <th className="pr-2">who</th>
                        <th className="pr-2">=</th>
                        <th className="pr-2">pen</th>
                        {problems.map((p) => (
                          <th key={p} className="px-1 text-center">{p}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r, i) => (
                        <tr key={r.handle}>
                          <td className="pr-2">{i + 1}</td>
                          <td className="max-w-32 truncate pr-2">
                            <Link href={`/u/${r.handle}`} className="hover:underline">{r.handle}</Link>
                          </td>
                          <td className="pr-2 text-phosphor">{r.solved}</td>
                          <td className="pr-2 opacity-70">{r.penalty}</td>
                          {problems.map((p) => {
                            const cell = r.cells[p];
                            return (
                              <td key={p} className="px-1 text-center">
                                {!cell ? (
                                  <span className="opacity-30">·</span>
                                ) : cell.acSec != null ? (
                                  <span className="text-phosphor" title={`solved at ${hms(cell.acSec)}`}>
                                    +{cell.wrong || ""}
                                  </span>
                                ) : cell.pending ? (
                                  <span className="text-glow">?</span>
                                ) : (
                                  <span className="text-amber">-{cell.wrong}</span>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            })
          )}
          <p className="mt-3 text-base opacity-60">
            Pretests only until system testing ends. Hidden members aren&apos;t shown. Penalty here is ICPC-style (minutes +
            10 per wrong try) for fun; Codeforces&apos; own scoring may differ.
          </p>
        </section>
      </div>
    </div>
  );
}
