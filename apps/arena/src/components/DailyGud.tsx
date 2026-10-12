"use client";

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { type ActionResult, solvedDaily } from "@/app/quest-actions";
import type { DailyView } from "@/lib/daily";
import { rankColor } from "@/lib/scoring";
import { Flash } from "./Flash";

const TIER_NAMES: Record<number, string> = { 800: "WARM-UP", 1200: "EASY", 1600: "MEDIUM", 2000: "HARD" };

function hms(sec: number) {
  const s = Math.max(0, Math.floor(sec));
  return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60].map((n) => String(n).padStart(2, "0")).join(":");
}

function problemHref(key: string) {
  const [c, i] = key.split("-");
  return `https://codeforces.com/problemset/problem/${c}/${i}`;
}

/** Today's Daily Gud: same four problems for all of PSUT, ranked by time after the 08:00 release. */
export function DailyGud({ view, signedIn, serverNow, full = false }: { view: DailyView; signedIn: boolean; serverNow: number; full?: boolean }) {
  const [skew] = useState(() => serverNow - Date.now());
  const [now, setNow] = useState(() => Date.now() + skew);
  const [result, setResult] = useState<ActionResult | null>(null);
  const [copied, setCopied] = useState<number | null>(null);
  const [pending, start] = useTransition();
  const live = now < view.end;

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() + skew), 1000);
    return () => clearInterval(t);
  }, [skew]);

  const share = async (tier: number, rank: number, seconds: number) => {
    const text = `PXL DAILY #${view.number} · ${tier} · solved in ${hms(seconds)} · #${rank} at PSUT ▣ ${location.origin}/daily`;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(tier);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      // clipboard blocked: nothing to do
    }
  };

  return (
    <div className="space-y-4">
      <p className="font-term text-xl text-acm-dark">
        &gt; same 4 problems for all of PSUT, new ones every day at 08:00 Amman. fastest after the drop wins.{" "}
        {live ? (
          <span className="text-signal">next drop in {hms((view.end - now) / 1000)}</span>
        ) : (
          <span className="text-signal">this round is over</span>
        )}
      </p>

      {view.tiers.length === 0 ? (
        <p className="font-term text-xl text-ink/70">&gt; PXL couldn&apos;t pick today&apos;s problems yet (syncing Codeforces). check back soon.</p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {view.tiers.map((t) => {
            const first = t.solvers[0];
            return (
              <li key={t.tier} className={`flex flex-col gap-2 border-[3px] border-ink bg-white p-3 ${t.mine ? "shadow-[4px_4px_0_0_var(--color-acm)]" : "shadow-[4px_4px_0_0_var(--color-ink)]"}`}>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-pixel text-[9px] text-navy">{TIER_NAMES[t.tier] ?? t.tier}</span>
                  <span className="font-term text-lg text-ink/75">{t.rating}</span>
                </div>
                <a href={problemHref(t.problemKey)} target="_blank" rel="noreferrer" className="font-semibold text-acm-dark underline">
                  {t.problemKey.replace("-", "")} · {t.problemName} ↗
                </a>
                <p className="font-term text-lg">
                  {first ? (
                    <>
                      <span className="bg-signal px-1 font-pixel text-[8px] text-white">FIRST BLOOD</span>{" "}
                      <Link href={`/u/${first.handle}`} className="font-semibold hover:underline" style={{ color: rankColor(first.rating) }}>
                        {first.handle}
                      </Link>{" "}
                      <span className="text-ink/75">{hms(first.seconds)}</span>
                    </>
                  ) : (
                    <span className="text-ink/75">no PSUT solver yet. take first blood!</span>
                  )}
                </p>
                {(full ? t.solvers.slice(1) : t.solvers.slice(1, 3)).length > 0 && (
                  <ol start={2} className="list-decimal pl-6 font-term text-lg text-ink/80">
                    {(full ? t.solvers.slice(1) : t.solvers.slice(1, 3)).map((s) => (
                      <li key={s.handle}>
                        <Link href={`/u/${s.handle}`} className="hover:underline">{s.handle}</Link> <span className="text-ink/70">{hms(s.seconds)}</span>
                      </li>
                    ))}
                  </ol>
                )}
                <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t-2 border-ink/10 pt-2 font-term text-lg">
                  <span>{t.solvers.length} solved</span>
                  {t.mine && (
                    <button type="button" onClick={() => share(t.tier, t.mine!.rank, t.mine!.seconds)} className="text-acm-dark underline" aria-label={`Copy your result for the ${t.tier} problem`}>
                      {copied === t.tier ? "copied ✓" : `you #${t.mine.rank} · share`}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-3">
        {signedIn && live && view.tiers.length > 0 && (
          <button type="button" disabled={pending} aria-busy={pending} className="btn" onClick={() => start(async () => setResult(await solvedDaily()))}>
            {pending ? "CHECKING…" : "✔ I SOLVED A DAILY"}
          </button>
        )}
        {!full && (
          <Link href="/daily" className="font-term text-xl text-acm-dark underline">
            full results ▶
          </Link>
        )}
      </div>
      <div aria-live="polite">
        {result?.ok && <Flash kind="ok">{result.message}</Flash>}
        {result && !result.ok && <Flash>{result.error}</Flash>}
      </div>
    </div>
  );
}
