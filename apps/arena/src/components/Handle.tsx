import Link from "next/link";
import { rankInk } from "@/lib/scoring";

/** A handle in its Codeforces rank color, linking to the Arena profile. */
export function Handle({ handle, rating, className = "" }: { handle: string; rating: number | null; className?: string }) {
  const r = rating ?? 0;
  return (
    <Link href={`/u/${handle}`} className={`font-semibold hover:underline ${className}`} style={{ color: rankInk(r) }}>
      {r >= 3000 ? (
        <>
          <span style={{ color: "#000" }}>{handle[0]}</span>
          {handle.slice(1)}
        </>
      ) : (
        handle
      )}
    </Link>
  );
}
