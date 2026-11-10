import Link from "next/link";
import { rankInk } from "@/lib/scoring";
import { type Equipped, equippedItem, nameStyle } from "@/lib/shop-catalog";

/**
 * A handle in its Codeforces rank color, linking to the Arena profile. With
 * `equipped`, the member's shop cosmetics show too: a painted name, a glow and
 * an icon (the rank color comes back if they wear no paint).
 */
export function Handle({ handle, rating, className = "", equipped }: { handle: string; rating: number | null; className?: string; equipped?: Equipped | null }) {
  const r = rating ?? 0;
  const paint = equippedItem(equipped, "name");
  const glow = equippedItem(equipped, "effect");
  const icon = equippedItem(equipped, "icon");
  const link = (
    <Link
      href={`/u/${handle}`}
      className={`font-semibold hover:underline ${paint?.anim ? "name-flow" : ""} ${glow?.className ?? ""} ${className}`}
      style={paint ? nameStyle(paint) : { color: rankInk(r) }}
    >
      {r >= 3000 && !paint ? (
        <>
          <span className="text-ink">{handle[0]}</span>
          {handle.slice(1)}
        </>
      ) : (
        handle
      )}
    </Link>
  );
  if (!icon) return link;
  // Beside the link, not inside it: a painted (clipped) name would hide the icon.
  return (
    <span className="inline-flex max-w-full items-center gap-1">
      {link}
      <span aria-hidden title={icon.name}>
        {icon.glyph}
      </span>
    </span>
  );
}

/** The member's equipped title as a small chip, or nothing. */
export function TitleChip({ equipped, className = "" }: { equipped: Equipped | null | undefined; className?: string }) {
  const title = equippedItem(equipped, "title");
  if (!title) return null;
  return <span className={`inline-block border border-ink/40 bg-amber/40 px-1.5 font-term text-base leading-tight text-ink ${className}`}>« {title.title} »</span>;
}
