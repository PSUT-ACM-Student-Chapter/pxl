import type { Metadata } from "next";
import Link from "next/link";
import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";
import { problemUrl } from "@/lib/cf";
import { ammanMidnight, rankColor, weekStart } from "@/lib/scoring";
import { wrapup } from "@/lib/wrapup";

export const metadata: Metadata = { title: "Weekly wrap-up · PXL Arena" };

const dayFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Amman" });
const MEDALS = ["bg-amber", "bg-beige", "bg-beige-dark"];

function Who({ handle, rating }: { handle: string; rating: number | null }) {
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
          <span className="font-pixel text-[10px] text-navy">{value(r)}</span>
        </li>
      ))}
    </ol>
  );
}

export default async function WrapupPage({ searchParams }: PageProps<"/wrapup">) {
  const { week } = await searchParams;
  const thisWeek = weekStart();
  const lastWeek = new Date(thisWeek.getTime() - 7 * 86400_000);
  const asked = typeof week === "string" && /^\d{4}-\d{2}-\d{2}$/.test(week) ? ammanMidnight(week) : null;
  const start = asked && asked < thisWeek ? weekStart(new Date(asked.getTime() + 3600_000)) : lastWeek;
  const w = await wrapup(start);
  const weeks = Array.from({ length: 8 }, (_, i) => new Date(lastWeek.getTime() - i * 7 * 86400_000));
  const keyOf = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Amman" }).format(d);
  const end = new Date(w.end.getTime() - 1);

  return (
    <div className="space-y-6">
      <div className="flex items-end gap-4">
        <Pxl mood="happy" size={64} />
        <div>
          <h1 className="font-pixel text-lg leading-relaxed text-navy sm:text-xl">WEEKLY WRAP-UP</h1>
          <p className="font-term text-xl text-acm-dark">
            &gt; {dayFmt.format(w.start)} – {dayFmt.format(end)} · {w.totals.solves} problems solved by {w.totals.active} PSUT player
            {w.totals.active === 1 ? "" : "s"}
          </p>
        </div>
      </div>

      <nav aria-label="Weeks" className="flex flex-wrap gap-2">
        {weeks.map((d) => {
          const active = keyOf(d) === keyOf(w.start);
          return (
            <Link
              key={d.getTime()}
              href={`/wrapup?week=${keyOf(d)}`}
              aria-current={active ? "page" : undefined}
              className={`border-2 border-ink px-2 py-1 font-pixel text-[8px] ${active ? "bg-navy text-paper" : "bg-paper hover:bg-beige"}`}
            >
              {dayFmt.format(d).toUpperCase()}
            </Link>
          );
        })}
      </nav>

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
    </div>
  );
}
