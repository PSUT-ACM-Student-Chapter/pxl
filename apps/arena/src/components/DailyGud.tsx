"use client";

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { type ActionResult, solvedDaily } from "@/app/quest-actions";
import { FocusModeShell } from "@/components/ui";
import type { DailyView } from "@/lib/daily";
import { DAILY_TIER_NAMES, rankInk } from "@/lib/scoring";
import { Flash } from "./Flash";
import { Window } from "@pxl/ui/window";
import { hms } from "./format";
import { OpenInIdeLink, TrackedProblemLink } from "./OpenInIdeLink";
import { triggerSolveCelebration } from "./SolveCelebration";

function problemHref(key: string) {
  const [c, i] = key.split("-");
  return `https://codeforces.com/problemset/problem/${c}/${i}`;
}

/** Today's Daily Gud: same four problems for all of PSUT, ranked by time after the midnight (Amman) release. */
export function DailyGud({
  view,
  signedIn,
  serverNow,
  full = false,
  focusEnabled = false,
  defaultFocused = false,
}: {
  view: DailyView;
  signedIn: boolean;
  serverNow: number;
  full?: boolean;
  focusEnabled?: boolean;
  defaultFocused?: boolean;
}) {
  const [skew] = useState(() => serverNow - Date.now());
  const [now, setNow] = useState(() => Date.now() + skew);
  const [result, setResult] = useState<ActionResult | null>(null);
  const [copied, setCopied] = useState<number | null>(null);
  const [pending, start] = useTransition();
  const live = now < view.end;

  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => setNow(Date.now() + skew), 1000);
    return () => clearInterval(t);
  }, [skew, live]);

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

  const renderBody = (blindSolve: boolean, focused: boolean) => (
    <div className="space-y-4">
      <p className="font-term text-xl text-acm-dark">
        &gt; same 4 problems for all of PSUT, new ones every day at midnight Amman time. fastest after the drop wins.{" "}
        {live ? (
          <span className="text-signal">next drop in {hms((view.end - now) / 1000)}</span>
        ) : (
          <span className="text-signal">this round is over</span>
        )}
      </p>

      {view.tiers.length === 0 ? (
        <p className="font-term text-xl text-ink/70">&gt; PXL couldn&apos;t pick today&apos;s problems yet (syncing Codeforces). check back soon.</p>
      ) : (
        <ul className={`grid gap-3 sm:grid-cols-2 ${focused ? "lg:grid-cols-2" : "lg:grid-cols-4"}`}>
          {view.tiers.map((t, idx) => {
            const first = t.solvers[0];
            const blindLabel = `PROBLEM ${String.fromCharCode(65 + idx)}`;
            return (
              <li
                key={t.tier}
                className={`flex flex-col gap-2 border-[3px] border-line bg-surface p-3 ${t.mine ? "shadow-[4px_4px_0_0_var(--color-acm)]" : "shadow-[4px_4px_0_0_var(--color-shadow)]"}`}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-pixel text-[9px] text-title">
                    {blindSolve ? blindLabel : (DAILY_TIER_NAMES[t.tier] ?? t.tier)}
                  </span>
                  {blindSolve ? (
                    <span className="font-mono text-xs text-ink/65">Blind</span>
                  ) : (
                    <span className="font-term text-lg text-ink/75">{t.rating}</span>
                  )}
                </div>
                <TrackedProblemLink
                  href={problemHref(t.problemKey)}
                  source="daily"
                  problemKey={t.problemKey.replace("-", "")}
                  rating={t.rating}
                  className="font-semibold text-acm-dark underline"
                >
                  {t.problemKey.replace("-", "")} · {t.problemName} ↗
                </TrackedProblemLink>
                {!focused && (
                  <>
                    <p className="font-term text-lg">
                      {first ? (
                        <>
                          <span className="bg-signal px-1 font-pixel text-[8px] text-white">FIRST BLOOD</span>{" "}
                          <Link href={`/u/${first.handle}`} className="font-semibold hover:underline" style={{ color: rankInk(first.rating) }}>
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
                  </>
                )}
                <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t-2 border-ink/10 pt-2 font-term text-lg">
                  <div className="flex flex-wrap items-center gap-2">
                    <span>{t.solvers.length} solved</span>
                    <OpenInIdeLink
                      problem={{
                        source: "daily",
                        key: t.problemKey.replace("-", ""),
                        label: t.problemName,
                        url: problemHref(t.problemKey),
                      }}
                      sourcePage="daily"
                      signedIn={signedIn}
                      label="PXL IDE ▶"
                    />
                  </div>
                  {t.mine && (
                    <button
                      type="button"
                      onClick={() => share(t.tier, t.mine!.rank, t.mine!.seconds)}
                      className="chip"
                      aria-label={blindSolve ? `Copy your result for ${blindLabel}` : `Copy your result for the ${t.tier} problem`}
                    >
                      {copied === t.tier ? "COPIED ✓" : `YOU #${t.mine.rank} · SHARE`}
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
          <button
            type="button"
            disabled={pending}
            aria-busy={pending}
            className="btn"
            onClick={() =>
              start(async () => {
                const res = await solvedDaily();
                setResult(res);
                if (res.ok && res.celebrationId) {
                  triggerSolveCelebration({ itemId: res.celebrationId, label: "DAILY ACCEPTED!" });
                }
              })
            }
          >
            {pending ? "CHECKING…" : "✔ I SOLVED A DAILY"}
          </button>
        )}
      </div>
      <div aria-live="polite">
        {result?.ok && (
          <Flash kind="ok">
            {result.message}
            {result.shopNudge && (
              <span className="ml-2 inline-flex flex-wrap items-center gap-1.5 text-xs font-medium">
                · {result.shopNudge.text} —{" "}
                <Link href={result.shopNudge.href} className="font-semibold underline">
                  {result.shopNudge.cta}
                </Link>
              </span>
            )}
          </Flash>
        )}
        {result && !result.ok && <Flash>{result.error}</Flash>}
      </div>
    </div>
  );

  if (!focusEnabled) {
    return renderBody(false, false);
  }

  return (
    <FocusModeShell
      title={`Daily Gud #${view.number}`}
      subtitle={live ? `Next drop in ${hms((view.end - now) / 1000)}` : "Round complete"}
      mode="practice"
      defaultFocused={defaultFocused}
      allowBlindSolve
      showTimer
    >
      {({ focused, blindSolve }) => (
        <Window title={`Today · Daily Gud #${view.number}`} tour="daily-today">
          {renderBody(blindSolve, focused)}
        </Window>
      )}
    </FocusModeShell>
  );
}
