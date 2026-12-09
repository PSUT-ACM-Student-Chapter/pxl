import Link from "next/link";
import { Empty } from "@/components/Empty";
import { fullDateFmt } from "@/components/format";
import { RoundStoryChart } from "@/components/RoundStoryChart";
import { Window } from "@/components/Window";
import { ratedRounds, roundResult } from "@/lib/rated-rounds";
import { type RankMove, signed } from "@/lib/rating-moves";
import { rankInk } from "@/lib/scoring";

const MAX_INT4 = 2_147_483_647;

type RoundSummary = Awaited<ReturnType<typeof ratedRounds>>[number];

/**
 * Rated Codeforces round results: who gained, who lost, who ranked up or down.
 * Embedded inside /contests?tab=results&round=<contestId>.
 */
export async function RoundResultsView({ roundParam }: { roundParam?: string }) {
  const rounds = await ratedRounds();
  const parsed = roundParam ? Number(roundParam) : NaN;
  const asked = Number.isInteger(parsed) && parsed > 0 && parsed <= MAX_INT4 ? parsed : null;

  if (rounds.length === 0) {
    return (
      <Window title="RATINGS.LOG" tour="round-results">
        <Empty action={{ href: "/contests?tab=upcoming", label: "NEXT ROUNDS ▶" }}>
          no rated rounds yet. play one and come back when the ratings are out.
        </Empty>
      </Window>
    );
  }

  const matched = asked ? rounds.some((r) => r.contestId === asked) : false;
  const contestId = matched ? asked! : rounds[0].contestId;
  const result = await roundResult(contestId);

  if (!result) {
    return (
      <Window title="RATINGS.LOG" tour="round-results">
        <Empty action={{ href: "/contests?tab=upcoming", label: "NEXT ROUNDS ▶" }}>
          no rated rounds yet. play one and come back when the ratings are out.
        </Empty>
      </Window>
    );
  }

  return (
    <div className="space-y-4" data-tour="round-results">
      {asked && !matched && (
        <p role="status" className="border-2 border-line bg-sky/50 px-4 py-2.5 font-term text-lg text-title">
          &gt; ratings for round #{asked} aren&apos;t out yet (or it was unrated) — showing the latest rated round.
        </p>
      )}

      {/* Quick round switcher on smaller screens so users don't have to scroll past the chart. */}
      {rounds.length > 1 && (
        <details className="border-2 border-line bg-panel p-3 lg:hidden">
          <summary className="cursor-pointer font-pixel text-[10px] text-title">
            SWITCH ROUND ({rounds.length} PLAYED) ▼
          </summary>
          <RoundList rounds={rounds} currentId={result.contestId} className="mt-3 max-h-64 overflow-y-auto border-t-2 border-line pt-2" />
        </details>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_18rem]">
        <div className="min-w-0 space-y-6">
          <Window title="ROUND.TXT">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-base font-semibold sm:text-lg">
                  <a
                    href={`https://codeforces.com/contest/${result.contestId}/standings`}
                    target="_blank"
                    rel="noreferrer"
                    className="hover:underline"
                  >
                    {result.contestName} ↗
                  </a>
                </h2>
                <p className="font-term text-lg text-ink/75">&gt; {fullDateFmt.format(result.at)}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <StatPill label="PLAYED" value={String(result.deltas.length)} tone="bg-surface" />
                <StatPill label="GAINED" value={`▲ ${result.gained}`} tone="bg-phosphor/20 text-acm-dark" />
                <StatPill label="LOST" value={`▼ ${result.lost}`} tone="bg-signal/15 text-signal" />
                {result.promotions.length > 0 && (
                  <StatPill label="RANK UPS" value={`★ ${result.promotions.length}`} tone="bg-amber/40 text-title" />
                )}
              </div>
            </div>
          </Window>

          <Window title="ROUND_BREAKDOWN.EXE">
            <RoundStoryChart members={result.deltas} />
          </Window>

          {result.promotions.length > 0 && (
            <Window title="RANK_UP.EXE">
              <p className="mb-2 font-pixel text-[10px] leading-relaxed text-acm-dark">🎉 CONGRATULATIONS!</p>
              <Moves moves={result.promotions} />
            </Window>
          )}
          {result.drops.length > 0 && (
            <Window title="RANK_DOWN.LOG">
              <p className="mb-2 font-term text-lg text-ink/75">&gt; one round. the comeback starts with the upsolve.</p>
              <Moves moves={result.drops} />
            </Window>
          )}
        </div>

        <Window title="ROUNDS.LOG" bodyClassName="p-3" className="hidden lg:block">
          <RoundList rounds={rounds} currentId={result.contestId} />
        </Window>
      </div>
    </div>
  );
}

function RoundList({ rounds, currentId, className = "" }: { rounds: RoundSummary[]; currentId: number; className?: string }) {
  return (
    <ul className={`divide-y-2 divide-ink/10 ${className}`}>
      {rounds.map((r) => (
        <li key={r.contestId}>
          <Link
            href={`/contests?tab=results&round=${r.contestId}`}
            aria-current={r.contestId === currentId ? "page" : undefined}
            className={`block px-2 py-1.5 hover:bg-beige ${r.contestId === currentId ? "bg-sky" : ""}`}
          >
            <span className="block truncate text-sm font-semibold">{r.contestName}</span>
            <span className="font-term text-base text-ink/75">
              {fullDateFmt.format(r.at)} · {r.members} played · ▲{r.gained} ▼{r.lost}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function StatPill({ label, value, tone }: { label: string; value: string; tone: string }) {
  return (
    <div className={`border-2 border-line px-2.5 py-1 text-center ${tone}`}>
      <div className="font-pixel text-[7px] text-ink/70">{label}</div>
      <div className="font-term text-lg font-semibold leading-tight">{value}</div>
    </div>
  );
}

function Moves({ moves }: { moves: RankMove[] }) {
  return (
    <ul className="space-y-1.5">
      {moves.map((m) => (
        <li key={m.handle} className="flex flex-wrap items-baseline gap-x-2">
          <Link
            href={`/u/${encodeURIComponent(m.handle)}`}
            className="font-semibold hover:underline"
            style={{ color: rankInk(m.newRating) }}
          >
            {m.handle}
          </Link>
          <span className="font-term text-lg">
            {m.from} → <strong>{m.to}</strong> · {m.oldRating} → {m.newRating} ({signed(m.delta)})
          </span>
        </li>
      ))}
    </ul>
  );
}
