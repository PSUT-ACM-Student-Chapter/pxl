import Link from "next/link";
import { Window } from "@/components/Window";
import type { ContestDna } from "@/lib/contest-dna-rules";
import { signed } from "@/lib/rating-moves";
import { rankColor, rankInk } from "@/lib/scoring";

/**
 * The CONTESTS tab on `/u/[handle]?tab=contests`:
 * Best global rank, upsolve discipline, ICPC/team count & frequent teammates,
 * division performance breakdown, contest solve speed by difficulty, verdict DNA,
 * and language split.
 */
export function ContestDnaView({ dna }: { dna: ContestDna }) {
  const { bestRank, roundsSummary, divisions, cf } = dna;

  return (
    <div className="space-y-6">
      {/* Top 4 KPI cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="border-[3px] border-line bg-surface p-3 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <span className="block font-pixel text-[8px] tracking-widest text-ink/70">BEST GLOBAL RANK</span>
          <span className="mt-1 block font-pixel text-lg text-title">{bestRank ? `#${bestRank.rank}` : "—"}</span>
          {bestRank ? (
            <a
              href={`https://codeforces.com/contest/${bestRank.contestId}/standings`}
              target="_blank"
              rel="noreferrer"
              className="block truncate font-term text-base text-acm-dark hover:underline"
            >
              {bestRank.contestName}
            </a>
          ) : (
            <span className="block font-term text-base text-ink/75">no rated rounds yet</span>
          )}
        </div>

        <div className="border-[3px] border-line bg-surface p-3 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <span className="block font-pixel text-[8px] tracking-widest text-ink/70">RATED WIN RATE</span>
          <span className="mt-1 block font-pixel text-lg text-acm-dark">
            {roundsSummary.gainRate != null ? `${roundsSummary.gainRate}%` : "—"}
          </span>
          <span className="block font-term text-base text-ink/75">
            {roundsSummary.total > 0
              ? `▲${roundsSummary.gained} gained · ▼${roundsSummary.lost} lost (${roundsSummary.total})`
              : "no rated rounds yet"}
          </span>
        </div>

        <div className="border-[3px] border-line bg-surface p-3 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <span className="block font-pixel text-[8px] tracking-widest text-ink/70">BIGGEST GAIN</span>
          <span className="mt-1 block font-pixel text-lg text-acm-dark">
            {roundsSummary.biggestGain ? signed(roundsSummary.biggestGain.delta) : "—"}
          </span>
          {roundsSummary.biggestGain ? (
            <a
              href={`https://codeforces.com/contest/${roundsSummary.biggestGain.contestId}/standings`}
              target="_blank"
              rel="noreferrer"
              className="block truncate font-term text-base text-ink/75 hover:underline"
            >
              {roundsSummary.biggestGain.contestName}
            </a>
          ) : (
            <span className="block font-term text-base text-ink/75">no positive rounds yet</span>
          )}
        </div>

        <div className="border-[3px] border-line bg-surface p-3 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <span className="block font-pixel text-[8px] tracking-widest text-ink/70">UPSOLVE RATE</span>
          <span className="mt-1 block font-pixel text-lg text-title">
            {cf?.upsolve.rate != null ? `${cf.upsolve.rate}%` : "—"}
          </span>
          <span className="block font-term text-base text-ink/75">
            {cf ? `${cf.upsolve.upsolved}/${cf.upsolve.missed} missed round probs` : "sync from Codeforces"}
          </span>
        </div>
      </div>

      {/* Division breakdown (instant from DB ratingChanges) */}
      {divisions.length > 0 && (
        <Window title="DIVISION_BREAKDOWN.DAT">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b-2 border-line font-pixel text-[8px] text-ink/70">
                  <th className="py-1.5 pr-3">DIVISION</th>
                  <th className="py-1.5 pr-3 text-right">ROUNDS</th>
                  <th className="py-1.5 pr-3 text-right">AVG Δ</th>
                  <th className="py-1.5 pr-3 text-right">BEST Δ</th>
                  <th className="py-1.5 text-right">BEST RANK</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink/10">
                {divisions.map((d) => (
                  <tr key={d.division} className="hover:bg-surface">
                    <td className="py-2 pr-3 font-semibold text-title">{d.division}</td>
                    <td className="py-2 pr-3 text-right font-term text-lg">{d.rounds}</td>
                    <td className={`py-2 pr-3 text-right font-pixel text-[10px] ${d.avgDelta > 0 ? "text-acm-dark" : d.avgDelta < 0 ? "text-signal" : ""}`}>
                      {signed(d.avgDelta)}
                    </td>
                    <td className={`py-2 pr-3 text-right font-term text-lg ${d.bestDelta > 0 ? "text-acm-dark" : ""}`}>
                      {signed(d.bestDelta)}
                    </td>
                    <td className="py-2 text-right font-term text-lg text-ink/80">#{d.bestRank}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Window>
      )}

      {!cf ? (
        <Window title="CODEFORCES_DNA.LOG">
          <p className="font-term text-xl text-ink/75">
            &gt; live Codeforces submission stats aren&apos;t available for this handle right now (cached for 6h once fetched).
          </p>
        </Window>
      ) : (
        <>
          {/* Contest Solve Speed by Difficulty */}
          <Window title="CONTEST_SOLVE_SPEED.EXE">
            {cf.speeds.length === 0 ? (
              <p className="font-term text-xl text-ink/70">&gt; no rated problems solved during official rounds yet.</p>
            ) : (
              <div className="space-y-2">
                <p className="font-term text-lg text-ink/80">
                  &gt; median minutes per problem during official rounds (dimmed when sample size n &lt; 3)
                </p>
                {(() => {
                  const maxMin = Math.max(10, ...cf.speeds.map((s) => s.medianMin));
                  return (
                    <ul className="space-y-1.5">
                      {cf.speeds.map((s) => {
                        const pct = Math.max(4, Math.round((s.medianMin / maxMin) * 100));
                        const lowSample = s.n < 3;
                        return (
                          <li key={s.rating} className={`flex items-center gap-3 text-sm ${lowSample ? "opacity-60" : ""}`}>
                            <span className="w-12 shrink-0 font-term text-lg font-semibold" style={{ color: rankInk(s.rating) }}>
                              {s.rating}
                            </span>
                            <div className="h-4 flex-1 border border-line/40 bg-surface">
                              <div className="h-full" style={{ width: `${pct}%`, backgroundColor: rankColor(s.rating) }} />
                            </div>
                            <span className="w-24 shrink-0 text-right font-term text-base">
                              <strong className="text-title">{s.medianMin}m</strong>{" "}
                              <span className="text-ink/65">(n={s.n})</span>
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  );
                })()}
              </div>
            )}
          </Window>

          {/* Verdict DNA + Languages + Frequent Teammates */}
          <div className="grid gap-6 md:grid-cols-2 [&>*]:min-w-0">
            <Window title="VERDICT_DNA.LOG">
              {cf.verdicts.totalRejected === 0 ? (
                <p className="font-term text-xl text-ink/70">&gt; no rejected submissions recorded.</p>
              ) : (
                <div className="space-y-2.5">
                  <p className="font-term text-lg text-ink/80">
                    &gt; breakdown of <strong>{cf.verdicts.totalRejected}</strong> non-AC submissions
                  </p>
                  {(
                    [
                      ["WA on early tests (≤3)", cf.verdicts.waEarly, "var(--color-signal)", "misreading or missed sample/edge case"],
                      ["WA on late tests (4+)", cf.verdicts.waLate, "var(--color-amber)", "corner cases or subtle logic bug"],
                      ["Time Limit (TLE)", cf.verdicts.tle, "var(--color-acm)", "complexity or constant factor"],
                      ["RE / MLE", cf.verdicts.reMle, "var(--color-grape)", "bounds, overflow or memory"],
                      ["Other", cf.verdicts.other, "var(--color-ink)", "ILE, hacked, etc."],
                    ] as const
                  )
                    .filter(([, count]) => count > 0)
                    .map(([label, count, color, hint]) => {
                      const pct = Math.round((count / cf.verdicts.totalRejected) * 100);
                      return (
                        <div key={label} className="space-y-0.5" title={hint}>
                          <div className="flex items-baseline justify-between gap-2 text-sm">
                            <span className="font-semibold">{label}</span>
                            <span className="font-term text-base text-ink/75">
                              {count} ({pct}%)
                            </span>
                          </div>
                          <div className="h-3 w-full bg-ink/10">
                            <div className="h-full" style={{ width: `${Math.max(3, pct)}%`, backgroundColor: color }} />
                          </div>
                        </div>
                      );
                    })}
                </div>
              )}
            </Window>

            <div className="space-y-6">
              <Window title="ICPC_GYM_TEAMMATES.LOG">
                {cf.teammates.length === 0 ? (
                  <p className="font-term text-xl text-ink/70">&gt; no ICPC gym or team virtuals found yet.</p>
                ) : (
                  <div className="space-y-2">
                    <p className="font-term text-base text-ink/75">
                      &gt; {cf.teamContests} gym/ICPC team virtual{cf.teamContests === 1 ? "" : "s"} across {cf.distinctTeams} team{cf.distinctTeams === 1 ? "" : "s"}
                    </p>
                    <ul className="divide-y divide-ink/10 text-sm">
                      {cf.teammates.map((t) => (
                        <li key={t.handle} className="flex items-center justify-between gap-2 py-1.5">
                          <Link href={`/u/${encodeURIComponent(t.handle)}`} className="font-semibold text-title hover:underline">
                            {t.handle}
                          </Link>
                          <span className="font-term text-base text-ink/75">
                            {t.contests} gym/virtual{t.contests === 1 ? "" : "s"}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </Window>

              {cf.languages.length > 0 && (
                <Window title="LANGUAGES.DAT">
                  <ul className="space-y-1.5 text-sm">
                    {cf.languages.map((l) => (
                      <li key={l.name} className="flex items-center gap-3">
                        <span className="w-20 shrink-0 font-semibold">{l.name}</span>
                        <div className="h-3 flex-1 bg-ink/10">
                          <div className="h-full bg-acm" style={{ width: `${Math.max(3, l.pct)}%` }} />
                        </div>
                        <span className="w-20 shrink-0 text-right font-term text-base text-ink/75">
                          {l.pct}% ({l.count})
                        </span>
                      </li>
                    ))}
                  </ul>
                </Window>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
