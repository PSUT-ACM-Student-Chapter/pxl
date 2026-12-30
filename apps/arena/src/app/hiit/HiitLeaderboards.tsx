"use client";

import Link from "next/link";
import { ClientTabs } from "@pxl/ui/ClientTabs";
import { Badge } from "@/components/ui";
import type { HiitBatchStanding, HiitLeader, HiitTodaySolver } from "@/lib/hiit";
import { formatAmmanShortDateTime } from "@/lib/hiit-rules";
import { rankInk } from "@/lib/scoring";

/** Tabbed HIIT Leaderboards: Overall · By Batch · Day #N First Solvers. */
export function HiitLeaderboards({
  leaderboard,
  batchLeaderboard,
  todaySolvers,
  todaySolversTotal,
  latestDayNumber,
  viewerId,
  viewerBatch,
}: {
  leaderboard: HiitLeader[];
  batchLeaderboard: HiitBatchStanding[];
  todaySolvers: HiitTodaySolver[];
  todaySolversTotal: number;
  latestDayNumber: number;
  viewerId: string | null;
  viewerBatch: number | null;
}) {
  return (
    <ClientTabs
      label="HIIT leaderboard views"
      defaultId="overall"
      panels={[
        {
          id: "overall",
          label: "Overall",
          icon: "🏆",
          count: leaderboard.length,
          content:
            leaderboard.length === 0 ? (
              <p className="font-term text-xl text-ink/70">&gt; nobody has solved a problem in this edition yet. be the first!</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[26rem] text-sm">
                  <thead>
                    <tr className="text-left font-pixel text-[8px] text-ink/70">
                      <th scope="col" className="py-1.5 pr-2">#</th>
                      <th scope="col" className="py-1.5 pr-2">MEMBER</th>
                      <th scope="col" className="py-1.5 pr-2 text-right">ON TIME</th>
                      <th scope="col" className="py-1.5 pr-2 text-right">UPSOLVED</th>
                      <th scope="col" className="py-1.5 pr-2 text-right">TOTAL</th>
                      <th scope="col" className="py-1.5 text-right">STREAK</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y-2 divide-ink/10">
                    {leaderboard.map((row, idx) => (
                      <tr key={row.userId} className={viewerId === row.userId ? "bg-acm/10" : ""}>
                        <td className="py-1.5 pr-2 font-pixel text-[9px] text-ink/70">{idx + 1}</td>
                        <td className="py-1.5 pr-2 font-semibold">
                          <Link
                            href={`/u/${encodeURIComponent(row.handle)}`}
                            className="hover:underline focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber"
                            style={{ color: rankInk(row.rating) }}
                          >
                            {row.handle}
                          </Link>
                          {row.batch != null && <span className="ml-1.5 text-xs font-normal text-ink/60">&apos;{String(row.batch).slice(-2)}</span>}
                        </td>
                        <td className="py-1.5 pr-2 text-right font-term text-lg font-semibold">{row.onTime}</td>
                        <td className="py-1.5 pr-2 text-right font-term text-lg text-ink/75">{row.upsolved}</td>
                        <td className="py-1.5 pr-2 text-right font-term text-lg">{row.total}</td>
                        <td className="py-1.5 text-right font-term text-lg">🔥 {row.streak}d</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ),
        },
        {
          id: "batch",
          label: "By Batch",
          icon: "🎓",
          count: batchLeaderboard.length,
          content:
            batchLeaderboard.length === 0 ? (
              <p className="font-term text-xl text-ink/70">&gt; no batch standings yet — set your PSUT batch in Settings to represent your year!</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[22rem] text-sm">
                  <thead>
                    <tr className="text-left font-pixel text-[8px] text-ink/70">
                      <th scope="col" className="py-1.5 pr-2">#</th>
                      <th scope="col" className="py-1.5 pr-2">BATCH</th>
                      <th scope="col" className="py-1.5 pr-2 text-right">SOLVERS</th>
                      <th scope="col" className="py-1.5 pr-2 text-right">ON TIME</th>
                      <th scope="col" className="py-1.5 text-right">TOTAL SOLVES</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y-2 divide-ink/10">
                    {batchLeaderboard.map((b, idx) => (
                      <tr key={b.batch} className={viewerBatch != null && viewerBatch === b.batch ? "bg-acm/10" : ""}>
                        <td className="py-1.5 pr-2 font-pixel text-[9px] text-ink/70">{idx + 1}</td>
                        <td className="py-1.5 pr-2 font-semibold text-title">
                          Batch {b.batch}
                          {viewerBatch != null && viewerBatch === b.batch && (
                            <span className="ml-1.5 text-xs font-normal text-ink/65">(yours)</span>
                          )}
                        </td>
                        <td className="py-1.5 pr-2 text-right font-term text-lg text-ink/75">{b.members}</td>
                        <td className="py-1.5 pr-2 text-right font-term text-lg font-semibold">{b.onTime}</td>
                        <td className="py-1.5 text-right font-term text-lg">{b.total}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ),
        },
        {
          id: "today",
          label: latestDayNumber > 0 ? `Day #${latestDayNumber} First Solvers` : "Today's First Solvers",
          icon: "⚡",
          count: todaySolversTotal,
          content:
            todaySolvers.length === 0 ? (
              <p className="font-term text-xl text-ink/70">&gt; nobody has solved the latest day yet — grab first blood!</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[22rem] text-sm">
                  <thead>
                    <tr className="text-left font-pixel text-[8px] text-ink/70">
                      <th scope="col" className="py-1.5 pr-2">#</th>
                      <th scope="col" className="py-1.5 pr-2">MEMBER</th>
                      <th scope="col" className="py-1.5 pr-2">STATUS</th>
                      <th scope="col" className="py-1.5 text-right">SOLVED (AMMAN)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y-2 divide-ink/10">
                    {todaySolvers.map((s, idx) => {
                      const dt = new Date(s.solvedAtIso);
                      return (
                        <tr key={s.userId} className={viewerId === s.userId ? "bg-acm/10" : ""}>
                          <td className="py-1.5 pr-2 font-pixel text-[9px] text-ink/70">{idx + 1}</td>
                          <td className="py-1.5 pr-2 font-semibold">
                            <Link
                              href={`/u/${encodeURIComponent(s.handle)}`}
                              className="hover:underline focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber"
                              style={{ color: rankInk(s.rating) }}
                            >
                              {s.handle}
                            </Link>
                          </td>
                          <td className="py-1.5 pr-2">
                            {s.preSolved ? (
                              <Badge tone="neutral">Pre-solved</Badge>
                            ) : s.onTime ? (
                              <Badge tone="success">On time</Badge>
                            ) : (
                              <Badge tone="info">Upsolved</Badge>
                            )}
                          </td>
                          <td className="py-1.5 text-right font-mono text-xs text-ink/75">
                            {formatAmmanShortDateTime(dt)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ),
        },
      ]}
    />
  );
}
