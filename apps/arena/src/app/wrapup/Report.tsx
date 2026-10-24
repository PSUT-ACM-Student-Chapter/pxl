import Link from "next/link";
import { Window } from "@/components/Window";
import { problemUrl } from "@/lib/cf";
import { rankColor } from "@/lib/scoring";
import type { wrapup } from "@/lib/wrapup";

export type Wrapup = Awaited<ReturnType<typeof wrapup>>;

const MEDALS = ["bg-amber", "bg-beige", "bg-beige-dark"];

export function Who({ handle, rating }: { handle: string; rating: number | null }) {
  return (
    <Link href={`/u/${handle}`} className="font-semibold hover:underline" style={{ color: rankColor(rating) }}>
      {handle}
    </Link>
  );
}

function Podium<T extends { handle: string; rating: number | null }>({ rows, value }: { rows: T[]; value: (r: T) => string }) {
  if (!rows.length) return <p className="font-term text-xl text-ink/70">&gt; nobody this week.</p>;
  return (
    <ol className="space-y-1.5">
      {rows.map((r, i) => (
        <li key={r.handle} className="flex items-center gap-3">
          <span className={`grid h-7 w-7 place-items-center border-2 border-ink font-pixel text-[9px] ${MEDALS[i]}`}>{i + 1}</span>
          <span className="min-w-0 flex-1 truncate"><Who handle={r.handle} rating={r.rating} /></span>
          <span className="font-pixel text-[10px] text-title">{value(r)}</span>
        </li>
      ))}
    </ol>
  );
}

/** The full wrap-up of one week: leaders, hardest solve, dailies, duels and Mini Divs. */
export function WrapupReport({ w }: { w: Wrapup }) {
  return (
    <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3 [&>*]:min-w-0">
      <Window title="TOP GITGUDDERS">
        <Podium rows={w.gitgudders} value={(r) => `${r.value} GP`} />
      </Window>
      <Window title="MOST SOLVES">
        <Podium rows={w.solvers} value={(r) => `${r.n}`} />
      </Window>
      <Window title="BIGGEST RATING GAINS">
        <Podium rows={w.gains} value={(r) => `+${r.delta}`} />
      </Window>
      <Window title="HARDEST SOLVE">
        {w.hardest ? (
          <p>
            <Who handle={w.hardest.handle} rating={w.hardest.rating} /> solved{" "}
            <a href={problemUrl(w.hardest.key)} target="_blank" rel="noreferrer" className="font-semibold underline">
              {w.hardest.key.replace("-", "")} · {w.hardest.name}
            </a>{" "}
            <span className="font-pixel text-[10px] text-signal">[{w.hardest.problemRating}]</span>
          </p>
        ) : (
          <p className="font-term text-xl text-ink/70">&gt; nothing rated was solved.</p>
        )}
      </Window>
      <Window title="DAILY GUD FIRST BLOODS">
        <Podium rows={w.firstBloods} value={(r) => `${r.n}×`} />
      </Window>
      <Window title="DUELS & MINI DIVS">
        <p>
          {w.duels.count} duel{w.duels.count === 1 ? "" : "s"} fought
          {w.duels.top && (
            <>
              {" "}· top duelist <Who handle={w.duels.top.handle} rating={w.duels.top.rating} /> ({w.duels.top.wins} win{w.duels.top.wins === 1 ? "" : "s"})
            </>
          )}
        </p>
        {w.minidivs.length > 0 && (
          <ul className="mt-2 space-y-1 text-sm">
            {w.minidivs.map((m) => (
              <li key={m.id}>
                <Link href={`/minidiv/${m.id}`} className="underline">{m.title}</Link>: {m.winner ? `🏆 ${m.winner}` : "no winner"}
              </li>
            ))}
          </ul>
        )}
      </Window>
    </div>
  );
}
