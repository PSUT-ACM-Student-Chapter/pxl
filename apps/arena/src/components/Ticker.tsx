import Link from "next/link";
import { problemUrl } from "@/lib/cf";

type Item = { handle: string; problemKey: string; problemName: string; problemRating: number | null; points: number; solvedAt: Date };

function ago(d: Date) {
  const m = Math.round((Date.now() - d.getTime()) / 60000);
  if (m < 60) return `${Math.max(1, m)}m`;
  if (m < 1440) return `${Math.round(m / 60)}h`;
  return `${Math.round(m / 1440)}d`;
}

/** The green CRT feed of recent solves. */
export function Ticker({ items }: { items: Item[] }) {
  return (
    <div className="crt px-4 py-3 text-lg leading-snug sm:text-xl">
      {items.length === 0 ? (
        <p>&gt; waiting for the first solve…<span className="blink">_</span></p>
      ) : (
        <ul className="space-y-0.5">
          {items.map((s) => (
            <li key={`${s.handle}-${s.problemKey}`} className="truncate">
              &gt; <Link href={`/u/${s.handle}`} className="hover:underline">{s.handle}</Link> solved{" "}
              <a href={problemUrl(s.problemKey)} target="_blank" rel="noreferrer" className="hover:underline">
                {s.problemKey.replace("-", "")}
              </a>{" "}
              {s.problemRating ? `[${s.problemRating}]` : ""} <span className="text-amber">+{s.points}</span>{" "}
              <span className="opacity-60">{ago(s.solvedAt)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
