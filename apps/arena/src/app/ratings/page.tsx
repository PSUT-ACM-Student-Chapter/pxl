import type { Metadata } from "next";
import Link from "next/link";
import { Empty } from "@/components/Empty";
import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";
import { profileUrl } from "@/lib/cf";
import { ratedRounds, roundResult } from "@/lib/rated-rounds";
import { type RankMove, signed } from "@/lib/rating-moves";
import { rankInk } from "@/lib/scoring";

export const metadata: Metadata = { title: "Rating changes · PXL Arena" };

const dateFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Amman" });

/**
 * Every rated Codeforces round PSUT played: who gained, who lost, who ranked
 * up or down. ?round=<contest id> picks the round (newest by default); the
 * Discord post after each round links here.
 */
export default async function RatingsPage({ searchParams }: PageProps<"/ratings">) {
  const { round } = await searchParams;
  const rounds = await ratedRounds();
  const asked = Number(round);
  const contestId = Number.isInteger(asked) && asked > 0 ? asked : rounds[0]?.contestId;
  const result = contestId ? await roundResult(contestId) : null;

  return (
    <div className="space-y-6">
      <div className="flex items-end gap-4">
        <Pxl mood={result?.promotions.length ? "wow" : "happy"} size={56} />
        <div>
          <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">RATING CHANGES</h1>
          <p className="font-term text-xl text-acm-dark">&gt; after every rated round: who climbed, who slipped, who ranked up.</p>
        </div>
      </div>

      {!result ? (
        <Window title="RATINGS.LOG">
          <Empty action={{ href: "/contests", label: "NEXT ROUNDS ▶" }}>no rated rounds yet. play one and come back when the ratings are out.</Empty>
        </Window>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[1fr_18rem]">
          <div className="min-w-0 space-y-6">
            <Window title="ROUND.TXT">
              <h2 className="font-semibold">
                <a href={`https://codeforces.com/contest/${result.contestId}/standings`} target="_blank" rel="noreferrer" className="hover:underline">
                  {result.contestName} ↗
                </a>
              </h2>
              <p className="font-term text-xl text-acm-dark">
                &gt; {dateFmt.format(result.at)} · {result.deltas.length} member{result.deltas.length === 1 ? "" : "s"} · {result.gained} gained · {result.lost} lost
              </p>
            </Window>

            <Window title="BY_PLACE.PNG" bodyClassName="p-0">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={`/api/graph/visualrank?contest=${result.contestId}`}
                alt={`Rating change by place in ${result.contestName}, PSUT members marked`}
                loading="lazy"
                width={1000}
                height={520}
                className="h-auto w-full"
              />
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

            <Window title="EVERYONE.TXT">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left font-pixel text-[8px] text-ink/70">
                    <th className="py-1 pr-2">PLACE</th>
                    <th className="py-1 pr-2">MEMBER</th>
                    <th className="py-1 pr-2 text-right">RATING</th>
                    <th className="py-1 text-right">Δ</th>
                  </tr>
                </thead>
                <tbody className="divide-y-2 divide-ink/10">
                  {result.deltas.map((m) => (
                    <tr key={m.handle}>
                      <td className="py-1.5 pr-2 font-term text-lg">#{m.rank}</td>
                      <td className="max-w-0 truncate py-1.5 pr-2">
                        <Link href={`/u/${encodeURIComponent(m.handle)}`} className="font-semibold hover:underline" style={{ color: rankInk(m.newRating) }}>
                          {m.handle}
                        </Link>
                      </td>
                      <td className="py-1.5 pr-2 text-right font-term text-lg whitespace-nowrap">
                        {m.oldRating} → {m.newRating}
                      </td>
                      <td className={`py-1.5 text-right font-pixel text-[9px] ${m.delta > 0 ? "text-acm-dark" : m.delta < 0 ? "text-signal" : ""}`}>{signed(m.delta)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Window>
          </div>

          <Window title="ROUNDS.LOG" bodyClassName="p-3">
            <ul className="divide-y-2 divide-ink/10">
              {rounds.map((r) => (
                <li key={r.contestId}>
                  <Link
                    href={`/ratings?round=${r.contestId}`}
                    aria-current={r.contestId === result.contestId ? "page" : undefined}
                    className={`block px-2 py-1.5 hover:bg-beige ${r.contestId === result.contestId ? "bg-sky" : ""}`}
                  >
                    <span className="block truncate text-sm font-semibold">{r.contestName}</span>
                    <span className="font-term text-base text-ink/75">
                      {dateFmt.format(r.at)} · {r.members} played · ▲{r.gained} ▼{r.lost}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </Window>
        </div>
      )}
    </div>
  );
}

function Moves({ moves }: { moves: RankMove[] }) {
  return (
    <ul className="space-y-1.5">
      {moves.map((m) => (
        <li key={m.handle} className="flex flex-wrap items-baseline gap-x-2">
          <a href={profileUrl(m.handle)} target="_blank" rel="noreferrer" className="font-semibold hover:underline" style={{ color: rankInk(m.newRating) }}>
            {m.handle}
          </a>
          <span className="font-term text-lg">
            {m.from} → <strong>{m.to}</strong> · {m.oldRating} → {m.newRating} ({signed(m.delta)})
          </span>
        </li>
      ))}
    </ul>
  );
}
