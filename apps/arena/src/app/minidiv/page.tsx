import type { Metadata } from "next";
import Link from "next/link";
import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";
import { requireUser } from "@/lib/auth";
import { COUNTS, DURATIONS, listMinidivs } from "@/lib/minidiv";
import { CreateForm } from "./CreateForm";
import { Empty } from "@/components/Empty";

export const metadata: Metadata = { title: "Mini Div · PXL Arena" };

const whenFmt = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Amman" });
const STATUS: Record<string, string> = { lobby: "bg-amber", running: "bg-signal text-white", finished: "bg-phosphor", cancelled: "bg-beige" };

// Two tabs (?tab=): JOIN (open lobbies and running rounds, then past ones)
// and HOST (the form), so neither is buried under the other.
const TABS = {
  join: { label: "JOIN A MINI DIV", icon: "▶" },
  host: { label: "HOST A MINI DIV", icon: "✚" },
} as const;
type Tab = keyof typeof TABS;

type Round = Awaited<ReturnType<typeof listMinidivs>>[number];

function RoundList({ rows }: { rows: Round[] }) {
  return (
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
          <Link href={`/minidiv/${r.id}`} className={r.status === "lobby" ? "btn" : "chip"}>
            {r.status === "lobby" ? "JOIN ▶" : r.status === "running" ? "STANDINGS ▶" : "OPEN ▶"}
          </Link>
        </li>
      ))}
    </ul>
  );
}


export default async function MinidivPage({ searchParams }: PageProps<"/minidiv">) {
  const sp = await searchParams;
  const tab: Tab = sp.tab === "host" ? "host" : "join";
  const me = await requireUser();
  const rows = await listMinidivs();
  const open = rows.filter((r) => r.status === "lobby" || r.status === "running");
  const past = rows.filter((r) => r.status === "finished" || r.status === "cancelled");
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

      <nav aria-label="Mini Div" className="-mx-4 overflow-x-auto px-4 pb-1">
        <ul className="flex min-w-max gap-2">
          {(Object.keys(TABS) as Tab[]).map((t) => (
            <li key={t}>
              <Link
                href={t === "join" ? "/minidiv" : "/minidiv?tab=host"}
                aria-current={t === tab ? "page" : undefined}
                data-tour={t === "host" ? "div-host" : undefined}
                className={`flex min-h-11 items-center gap-2 border-2 border-line px-4 py-2 text-sm font-semibold ${t === tab ? "bg-navy text-paper" : "bg-panel hover:bg-sky/60"}`}
              >
                <span aria-hidden>{TABS[t].icon}</span>
                {TABS[t].label}
                {t === "join" && <span className={`border border-current px-1.5 font-term text-base leading-tight ${t === tab ? "" : "text-ink/75"}`}>{open.length}</span>}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      {tab === "join" ? (
        <div className="space-y-6">
          <Window title="OPEN_NOW.LOG" tour="div-rounds">
            {open.length === 0 ? (
              <Empty mood="happy" action={{ href: "/minidiv?tab=host", label: "HOST ONE ▶" }}>
                no Mini Div is open right now. host one and invite your friends!
              </Empty>
            ) : (
              <RoundList rows={open} />
            )}
          </Window>
          {past.length > 0 && (
            <Window title="PAST_ROUNDS.LOG">
              <RoundList rows={past} />
            </Window>
          )}
        </div>
      ) : (
        <Window title="HOST.EXE">
          {me.cfHandle ? (
            <>
              <CreateForm counts={COUNTS} durations={DURATIONS} />
              <p className="mt-4 max-w-3xl text-sm leading-relaxed text-ink/75">
                Any number of players can join the lobby. At the start, PXL picks problems within ±300 of the players&apos;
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
      )}
    </div>
  );
}
