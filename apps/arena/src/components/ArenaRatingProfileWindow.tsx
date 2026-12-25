import Link from "next/link";
import { CONTEST_CLASSES } from "@pxl/rating";
import { ArenaDeltaText, ArenaTierBadge, MascotClassIcon } from "@/components/ArenaRatingUi";
import { ArenaRatingHistoryChart } from "@/components/ArenaRatingWidgets";
import { fullDateFmt } from "@/components/format";
import { Badge, ButtonLink, Card } from "@/components/ui";
import { Window } from "@/components/Window";
import type { ProfileArenaRatingSummary } from "@/lib/arena-rating";

export function ArenaRatingProfileWindow({ data }: { data: ProfileArenaRatingSummary }) {
  const { config, allTime, currentSemester, semesters } = data;
  const recentEvents = [...allTime.history].reverse().slice(0, 12);

  return (
    <Window
      title="PXL Arena Rating"
      barRight={
        <ButtonLink href="/leaderboard?view=arena" variant="ghost" size="sm">
          Arena Leaderboard ▶
        </ButtonLink>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <Card padding="sm" className="space-y-1">
            <div className="font-mono text-[11px] font-semibold uppercase text-ink/65">All-Time Solo</div>
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="font-pixel text-lg text-title">{allTime.rating ?? "—"}</span>
              <ArenaTierBadge rating={allTime.rating} rankLadder={config.rankLadder} provisional={allTime.provisional} />
            </div>
            <div className="font-mono text-xs text-ink/65">
              Peak {allTime.maxRating ?? "—"} · {allTime.ratedCount} rated event{allTime.ratedCount === 1 ? "" : "s"}
            </div>
          </Card>

          <Card padding="sm" className="space-y-1">
            <div className="font-mono text-[11px] font-semibold uppercase text-ink/65">
              Semester · {currentSemester.semesterName}
            </div>
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="font-pixel text-lg text-title">{currentSemester.rating ?? "—"}</span>
              {currentSemester.rating != null ? (
                <ArenaTierBadge
                  rating={currentSemester.rating}
                  rankLadder={config.rankLadder}
                  provisional={currentSemester.provisional}
                />
              ) : null}
            </div>
            <div className="font-mono text-xs text-ink/65">
              {currentSemester.ratedCount > 0
                ? `Peak ${currentSemester.maxRating ?? currentSemester.rating} · ${currentSemester.ratedCount} event${currentSemester.ratedCount === 1 ? "" : "s"}`
                : "Not rated this semester yet"}
            </div>
          </Card>

          <Card padding="sm" className="space-y-1">
            <div className="font-mono text-[11px] font-semibold uppercase text-ink/65">Best Performance</div>
            <div className="font-pixel text-lg text-title">
              {allTime.history.length > 0 ? Math.max(...allTime.history.map((h) => h.performance)) : "—"}
            </div>
            <div className="font-mono text-xs text-ink/65">
              {allTime.history.length > 0
                ? `Across ${semesters.length} semester${semesters.length === 1 ? "" : "s"}`
                : "Play a rated Solo ICPC or Tournament"}
            </div>
          </Card>
        </div>

        <ArenaRatingHistoryChart
          rankLadder={config.rankLadder}
          allTimeHistory={allTime.history}
          semesters={semesters}
        />

        {recentEvents.length > 0 ? (
          <div className="overflow-x-auto rounded-[2px] border border-line-soft bg-surface">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-line-soft bg-beige/30 font-mono text-xs uppercase text-ink/70">
                  <th className="px-3 py-2">Event</th>
                  <th className="px-3 py-2">Class</th>
                  <th className="px-3 py-2 text-right">Rank</th>
                  <th className="px-3 py-2 text-right">Perf</th>
                  <th className="px-3 py-2 text-right">Rating</th>
                  <th className="px-3 py-2 text-right">Delta</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line-soft/60">
                {recentEvents.map((ev) => (
                  <tr key={ev.eventId} className="hover:bg-beige/20">
                    <td className="px-3 py-2">
                      <Link href={ev.href} className="font-medium text-ink hover:underline">
                        {ev.title}
                      </Link>
                      <div className="font-mono text-[11px] text-ink/55">
                        {fullDateFmt.format(new Date(ev.occurredAt))} · {ev.semesterName}
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      {ev.contestClass ? (
                        <span className="inline-flex items-center gap-1.5 font-mono text-xs">
                          <MascotClassIcon contestClass={ev.contestClass} size={18} />
                          {CONTEST_CLASSES[ev.contestClass].name}
                        </span>
                      ) : (
                        <Badge tone="neutral">{ev.sourceType === "tournament" ? "Tournament" : "Mini Div"}</Badge>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-xs tabular-nums text-ink/75">#{ev.rank}</td>
                    <td className="px-3 py-2 text-right font-mono text-xs tabular-nums text-ink/75">{ev.performance}</td>
                    <td className="px-3 py-2 text-right font-mono text-xs tabular-nums">
                      <span className="text-ink/55">{ev.oldRating ?? "—"}</span>
                      <span className="mx-1 text-ink/40">→</span>
                      <strong className="text-ink">{ev.newRating}</strong>
                    </td>
                    <td className="px-3 py-2 text-right text-xs">
                      <ArenaDeltaText delta={ev.delta} oldRating={ev.oldRating} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>
    </Window>
  );
}
