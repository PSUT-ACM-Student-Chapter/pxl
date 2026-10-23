import { type Equipped, equippedItem } from "@/lib/store-catalog";

// Small pieces that show a member's store cosmetics next to their name.

/** The CSS class of the member's name glow ("" if none). */
export function effectClass(equipped: Equipped | null | undefined) {
  return equippedItem(equipped, "effect")?.className ?? "";
}

/** The member's equipped title as a small chip, or nothing. */
export function TitleChip({ equipped, className = "" }: { equipped: Equipped | null | undefined; className?: string }) {
  const title = equippedItem(equipped, "title");
  if (!title) return null;
  return <span className={`border border-ink/40 bg-amber/40 px-1.5 font-term text-base leading-tight text-ink ${className}`}>« {title.title} »</span>;
}
