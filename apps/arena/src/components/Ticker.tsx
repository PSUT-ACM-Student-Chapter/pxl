import Link from "next/link";
import { problemUrl } from "@/lib/cf";

type Item = { handle: string; problemKey: string; problemName: string; problemRating: number | null; points: number; solvedAt: Date };

function ago(d: Date) {
  const m = Math.round((Date.now() - d.getTime()) / 60000);
  if (m < 60) return `${Math.max(1, m)}m`;
  if (m < 1440) return `${Math.round(m / 60)}h`;
  return `${Math.round(m / 1440)}d`;
}

type Unlock = { handle: string; label: string; at: Date };

/** The green CRT feed of recent solves, with badge unlocks mixed in. */
export function Ticker({ items, unlocks = [], limit = 10 }: { items: Item[]; unlocks?: Unlock[]; limit?: number }) {
  const merged = [
    ...items.map((s) => ({ kind: "solve" as const, at: s.solvedAt, s })),
    ...unlocks.map((u) => ({ kind: "unlock" as const, at: u.at, u })),
  ]
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, limit);
  return (
    <div className="crt px-4 py-3 text-lg leading-snug sm:text-xl">
      {merged.length === 0 ? (
        <p>&gt; waiting for the first solve…<span className="blink">_</span></p>
      ) : (
        <ul className="space-y-0.5">
          {merged.map((m) =>
            m.kind === "unlock" ? (
              <li key={`u-${m.u.handle}-${m.u.label}`} className="truncate">
                &gt; <Link href={`/u/${m.u.handle}`} className="hover:underline">{m.u.handle}</Link> unlocked{" "}
                <span className="bg-amber px-1 text-ink">{m.u.label}</span> <span className="opacity-60">{ago(m.u.at)}</span>
              </li>
            ) : (
              <SolveLine key={`${m.s.handle}-${m.s.problemKey}`} s={m.s} />
            ),
          )}
        </ul>
      )}
    </div>
  );
}

function SolveLine({ s }: { s: Item }) {
  return (
    <li className="truncate">
      &gt; <Link href={`/u/${s.handle}`} className="hover:underline">{s.handle}</Link> solved{" "}
      <a href={problemUrl(s.problemKey)} target="_blank" rel="noreferrer" className="hover:underline">
        {s.problemKey.replace("-", "")}
      </a>{" "}
      {s.problemRating ? `[${s.problemRating}]` : ""} <span className="text-amber">+{s.points}</span>{" "}
      <span className="opacity-60">{ago(s.solvedAt)}</span>
    </li>
  );
}
