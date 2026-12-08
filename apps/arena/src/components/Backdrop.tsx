import { BACKDROP_OPACITY, type BackdropItem } from "@/lib/shop-catalog";

/**
 * A bought backdrop (shop) behind a player card's content. Its parent needs
 * `relative isolate`. Always drawn faintly over the card's own background, so
 * the text on top keeps its contrast in light and dark mode.
 */
export function Backdrop({ item }: { item: BackdropItem | null }) {
  if (!item) return null;
  return <div aria-hidden className="pointer-events-none absolute inset-0 -z-10" style={{ background: item.pattern, opacity: BACKDROP_OPACITY }} />;
}
