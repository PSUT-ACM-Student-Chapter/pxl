import Link from "next/link";
import { BoardTable } from "@/components/BoardTable";
import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";
import { currentUser } from "@/lib/auth";
import { batches, board, BOARDS, type BoardId, lastSyncedLabel } from "@/lib/boards";
import { LEAGUES, type LeagueId } from "@/lib/scoring";
import { syncIfStale } from "@/lib/sync";

const UNITS: Record<BoardId, string> = { week: "pts", month: "pts", streak: "days", improved: "delta", duel: "", rating: "", zzz: "days" };

export default async function LeaderboardPage({ searchParams }: PageProps<"/leaderboard">) {
  await syncIfStale();
  const sp = await searchParams;
  const id = (BOARDS.find((b) => b.id === sp.board)?.id ?? "week") as BoardId;
  const league = LEAGUES.find((l) => l.id === sp.league)?.id as LeagueId | undefined;
  const batch = Number(sp.batch) || undefined;
  const [user, rows, years, synced] = await Promise.all([
    currentUser(),
    board(id, { league, batch }),
    batches(),
    lastSyncedLabel(),
  ]);
  const meta = BOARDS.find((b) => b.id === id)!;

  const href = (patch: Record<string, string | number | undefined>) => {
    const q = new URLSearchParams();
    const next = { board: id, league, batch, ...patch };
    for (const [k, v] of Object.entries(next)) if (v !== undefined) q.set(k, String(v));
    return `/leaderboard?${q}`;
  };
  const chip = (active: boolean) =>
    `border-2 border-ink px-2 py-1 font-pixel text-[9px] ${active ? "bg-navy text-paper" : "bg-paper hover:bg-beige"}`;

  return (
    <div className="space-y-6">
      <h1 className="font-pixel text-lg leading-relaxed text-navy sm:text-xl">HIGH SCORES</h1>

      <nav className="flex flex-wrap gap-2" aria-label="Boards">
        {BOARDS.map((b) => (
          <Link key={b.id} href={href({ board: b.id })} className={chip(b.id === id)} aria-current={b.id === id ? "page" : undefined}>
            {b.name.toUpperCase()}
          </Link>
        ))}
      </nav>

      <div className="flex flex-wrap items-center gap-2 font-term text-lg">
        <span>league:</span>
        <Link href={href({ league: undefined })} className={chip(!league)}>ALL</Link>
        {LEAGUES.map((l) => (
          <Link key={l.id} href={href({ league: l.id })} className={chip(league === l.id)}>
            {l.name.toUpperCase()}
          </Link>
        ))}
        {years.length > 0 && (
          <>
            <span className="ml-3">batch:</span>
            <Link href={href({ batch: undefined })} className={chip(!batch)}>ALL</Link>
            {years.map((y) => (
              <Link key={y} href={href({ batch: y })} className={chip(batch === y)}>{y}</Link>
            ))}
          </>
        )}
      </div>

      <Window title={`${meta.name.toUpperCase().replace(/ /g, "_")}.SCORES`}>
        {id === "zzz" ? (
          <div className="mb-4 flex items-end gap-3">
            <Pxl mood="sleep" size={56} />
            <span className="zzz font-pixel text-xs text-acm-dark">z z Z</span>
            <p className="font-term text-xl text-acm-dark">&gt; {meta.blurb}</p>
          </div>
        ) : (
          <p className="mb-4 font-term text-xl text-acm-dark">&gt; {meta.blurb}</p>
        )}
        <BoardTable rows={rows} unit={UNITS[id]} highlight={user?.id} />
      </Window>

      <p className="text-xs text-ink/60">
        Leagues: Bronze &lt; 1200 ≤ Silver &lt; 1600 ≤ Gold (current Codeforces rating). Points: a problem at your
        own rating is worth 10, doubling every 300 above it and halving every 300 below (1–40). {synced}
      </p>
    </div>
  );
}
