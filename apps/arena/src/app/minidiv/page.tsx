import type { Metadata } from "next";
import Link from "next/link";
import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";
import { requireUser } from "@/lib/auth";
import { COUNTS, DURATIONS, listMinidivs, MAX_PLAYERS } from "@/lib/minidiv";
import { CreateForm } from "./CreateForm";
import { Empty } from "@/components/Empty";

export const metadata: Metadata = { title: "Mini Div · PXL Arena" };

const whenFmt = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Amman" });
const STATUS: Record<string, string> = { lobby: "bg-amber", running: "bg-signal text-white", finished: "bg-phosphor", cancelled: "bg-beige" };

export default async function MinidivPage() {
  const me = await requireUser();
  const rows = await listMinidivs();
  return (
    <div className="space-y-6">
      <div className="flex items-end gap-4">
        <Pxl mood="wow" size={64} />
        <div>
          <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">MINI DIV</h1>
          <p className="font-term text-xl text-acm-dark">
            &gt; your own mini Codeforces round with friends: 4–6 problems none of you has solved, live ICPC standings.
          </p>
        </div>
      </div>

      <div className="space-y-6">
        <Window title="HOST.EXE" tour="div-host">
          {me.cfHandle ? (
            <>
              <CreateForm counts={COUNTS} durations={DURATIONS} />
              <p className="mt-4 max-w-3xl text-sm leading-relaxed text-ink/75">
                Up to {MAX_PLAYERS} players join in the lobby. At the start, PXL picks problems within ±300 of the players&apos;
                average rating (plus your difficulty choice) that no player has solved, ordered A (easiest) to the hardest. By letter,
                A is a real A from a round of the division you chose, B a B from another round, and so on.
                Scoring: problems solved, then penalty (minutes to accepted + 20 per wrong try). Needs 2+ players to start.
              </p>
            </>
          ) : (
            <p className="flex flex-wrap items-center gap-3">
              <Link href="/me" className="btn">LINK YOUR HANDLE ▶</Link> to host or join.
            </p>
          )}
        </Window>

        <Window title="ROUNDS.LOG" tour="div-rounds">
          {rows.length === 0 ? (
            <Empty mood="happy">no Mini Divs yet. host the first one with the form here!</Empty>
          ) : (
            <ul className="divide-y-2 divide-ink/10">
              {rows.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-3 py-2">
                  <span className={`w-20 shrink-0 border-2 border-line text-center font-pixel text-[8px] ${STATUS[r.status]}`}>{r.status.toUpperCase()}</span>
                  <div className="min-w-0 flex-1">
                    <Link href={`/minidiv/${r.id}`} className="font-semibold hover:underline">{r.title}</Link>
                    <div className="text-xs text-ink/75">
                      by {r.host} · {r.players} player{r.players === 1 ? "" : "s"} · {r.problemCount} problems · {r.durationMin} min
                      {r.startsAt ? ` · ${whenFmt.format(r.startsAt)}` : ""}
                      {r.winner ? ` · 🏆 ${r.winner}` : ""}
                    </div>
                  </div>
                  <Link href={`/minidiv/${r.id}`} className="chip">OPEN ▶</Link>
                </li>
              ))}
            </ul>
          )}
        </Window>
      </div>
    </div>
  );
}
