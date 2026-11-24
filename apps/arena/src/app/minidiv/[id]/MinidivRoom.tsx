"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { CopyButtonInline } from "./CopyInline";
import { PlayerBucket } from "./PlayerBucket";
import { SubmitButton } from "@/components/SubmitButton";
import { hms } from "@/components/format";
import { Window } from "@/components/Window";
import type { MinidivView } from "@/lib/minidiv";
import { rankInk } from "@/lib/scoring";

type Action = (form: FormData) => Promise<void>;

const SHORT: Record<string, string> = { WRONG_ANSWER: "WA", TIME_LIMIT_EXCEEDED: "TLE", MEMORY_LIMIT_EXCEEDED: "MLE", RUNTIME_ERROR: "RE", COMPILATION_ERROR: "CE (free)", TESTING: "judging…", OK: "ACCEPTED" };

function problemHref(key: string) {
  const [c, i] = key.split("-");
  return `https://codeforces.com/problemset/problem/${c}/${i}`;
}

export function MinidivRoom({
  initial,
  canJoin,
  canStart,
  actions,
}: {
  initial: MinidivView;
  canJoin: boolean;
  /** The host or an admin: may start the lobby before its start time. */
  canStart: boolean;
  actions: { join: Action; leave: Action; cancel: Action; forceStart: Action };
}) {
  const [view, setView] = useState(initial);
  const [seen, setSeen] = useState(initial);
  if (seen !== initial) {
    setSeen(initial);
    setView(initial);
  }
  const [skew, setSkew] = useState(() => initial.serverNow - Date.now());
  const [now, setNow] = useState(() => Date.now() + skew);
  const live = view.status === "lobby" || view.status === "running";

  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => setNow(Date.now() + skew), 1000);
    return () => clearInterval(t);
  }, [live, skew]);

  const distantLobby = view.status === "lobby" && view.startsAt != null && view.startsAt - now > 10 * 60_000;

  useEffect(() => {
    if (!live) return;
    let stopped = false;
    const tick = async () => {
      if (document.visibilityState !== "visible") return;
      const res = await fetch(`/api/minidiv/${view.id}`, { cache: "no-store" }).catch(() => null);
      if (res?.ok && !stopped) {
        const next = (await res.json()) as MinidivView;
        setSkew(next.serverNow - Date.now());
        setView(next);
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") tick();
    };
    const interval = view.status === "running" ? 6000 : distantLobby ? 30_000 : 10_000;
    const t = setInterval(tick, interval);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stopped = true;
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [live, view.id, view.status, distantLobby]);

  const hidden = <input type="hidden" name="id" value={view.id} />;
  const letters = view.problems.map((p) => p.letter);

  return (
    <div className="space-y-6">
      <div className="crt flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-2xl">
        <span>
          &gt; {view.title}{" "}
          {view.status === "lobby" && view.startsAt && <span className="text-amber">starts in {hms((view.startsAt - now) / 1000)}</span>}
          {view.status === "running" && view.endsAt && (now < view.endsAt ? <span className="text-amber">{hms((view.endsAt - now) / 1000)} left</span> : <span className="text-glow">time! final judging…</span>)}
          {view.status === "finished" && <span className="text-phosphor">FINISHED{view.standings[0]?.solved ? ` · 🏆 ${view.standings[0].handle}` : ""}</span>}
          {view.status === "cancelled" && <span className="text-signal">cancelled</span>}
          <span className="blink">_</span>
        </span>
        <span className="text-lg opacity-80">
          host {view.host} · {view.problems.length || view.problemCount} problems · {view.durationMin} min{view.tag?.startsWith("@letters") ? ` · ${view.letters}` : view.tag ? ` · ${view.tag}` : ""}
        </span>
      </div>

      {view.status === "lobby" && (
        <Window title="LOBBY">
          <p className="mb-3">
            {view.standings.length} player{view.standings.length === 1 ? "" : "s"} in. Problems are revealed when it starts. Share the link so friends can join.
          </p>
          <div className="flex flex-wrap gap-3">
            {canJoin && !view.joined && (
              <form action={actions.join}>
                {hidden}
                <SubmitButton pendingText="JOINING…">▶ JOIN</SubmitButton>
              </form>
            )}
            {view.joined && !view.isHost && (
              <form action={actions.leave}>
                {hidden}
                <button className="btn btn-ghost">LEAVE</button>
              </form>
            )}
            {canStart && (
              <form
                action={actions.forceStart}
                onSubmit={(e) => {
                  if (!confirm(`Start "${view.title}" now for the ${view.standings.length} players in the lobby?`)) e.preventDefault();
                }}
              >
                {hidden}
                <button className="btn">
                  ⚡ FORCE START
                </button>
              </form>
            )}
            {view.isHost && (
              <form action={actions.cancel} onSubmit={(e) => { if (!confirm("Cancel this Mini Div for everyone?")) e.preventDefault(); }}>
                {hidden}
                <button className="btn btn-danger">CANCEL ROUND</button>
              </form>
            )}
            <CopyButtonInline />
            <a href="/api/contests.ics" className="btn btn-ghost">📅 REMIND ME</a>
          </div>
          <div className="mt-5">
            <PlayerBucket players={view.standings} host={view.host} />
          </div>
        </Window>
      )}

      {view.status === "running" && (
        <Window title="PLAYERS.BKT">
          <PlayerBucket players={view.standings} host={view.host} />
        </Window>
      )}

      {view.problems.length > 0 && (
        <Window title="PROBLEMS.TXT">
          <ul className="grid gap-2 sm:grid-cols-2">
            {view.problems.map((p) => (
              <li key={p.letter} className="flex items-center gap-3 border-2 border-line bg-surface px-3 py-2">
                <span className="grid h-8 min-w-8 shrink-0 place-items-center border-2 border-line bg-navy px-1 font-pixel text-xs text-paper">{p.letter}</span>
                <a href={problemHref(p.key)} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate font-semibold hover:underline">
                  {p.name} ↗
                </a>
                {view.status === "finished" && <span className="font-term text-lg text-ink/75">{p.rating}</span>}
              </li>
            ))}
          </ul>
          {view.status === "running" && <p className="mt-2 text-xs text-ink/75">Submit on Codeforces as usual. Ratings are hidden until the end.</p>}
        </Window>
      )}

      {view.status !== "lobby" && view.status !== "cancelled" && (
        <Window title="STANDINGS (ICPC)" bodyClassName="overflow-x-auto p-0">
          <table className="w-full min-w-[480px] text-left">
            <caption className="sr-only">Standings: solved, then penalty minutes</caption>
            <thead className="bg-beige font-pixel text-[8px] uppercase">
              <tr>
                <th className="p-2">#</th>
                <th className="p-2">Player</th>
                <th className="p-2 text-center">=</th>
                <th className="p-2 text-center">Pen</th>
                {letters.map((l) => <th key={l} className="p-2 text-center">{l}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y-2 divide-ink/10" style={{ fontVariantNumeric: "tabular-nums" }}>
              {view.standings.map((s, i) => (
                <tr key={s.userId} className={i === 0 && s.solved ? "bg-amber/20" : ""}>
                  <td className="p-2 font-pixel text-[10px]">{i + 1}</td>
                  <td className="p-2">
                    <Link href={`/u/${s.handle}`} className="font-semibold hover:underline" style={{ color: rankInk(s.rating) }}>{s.handle}</Link>
                  </td>
                  <td className="p-2 text-center font-semibold">{s.solved}</td>
                  <td className="p-2 text-center text-ink/70">{Math.floor(s.penalty / 60)}</td>
                  {letters.map((l) => {
                    const c = s.cells[l];
                    return (
                      <td key={l} className="p-2 text-center font-term text-lg">
                        {!c ? (
                          <span className="text-ink/30">·</span>
                        ) : c.acSec != null ? (
                          <span className="block bg-phosphor/40" title={`accepted at ${hms(c.acSec)}`}>
                            +{c.wrong || ""}
                            <span className="block text-xs">{Math.floor(c.acSec / 60)}′</span>
                          </span>
                        ) : c.pending ? (
                          <span className="text-acm">?</span>
                        ) : (
                          <span className="block bg-signal/20 text-signal">−{c.wrong}</span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </Window>
      )}

      {view.feed.length > 0 && (
        <Window title="JUDGE_FEED.LOG" bodyClassName="p-0">
          <ul className="crt px-4 py-3 text-lg">
            {view.feed.map((f) => (
              <li key={f.id}>
                &gt; [{hms(f.sec)}] {f.handle} · {f.letter}:{" "}
                <span className={f.verdict === "OK" ? "text-phosphor" : f.verdict === "TESTING" || f.verdict === "COMPILATION_ERROR" ? "text-glow" : "text-amber"}>
                  {SHORT[f.verdict] ?? f.verdict}
                  {f.verdict !== "OK" && f.verdict !== "TESTING" && f.verdict !== "COMPILATION_ERROR" ? ` on test ${f.passedTests + 1} (+20)` : ""}
                </span>
              </li>
            ))}
          </ul>
        </Window>
      )}

      <Link href="/minidiv" className="btn btn-ghost">◀ ALL MINI DIVS</Link>
    </div>
  );
}
