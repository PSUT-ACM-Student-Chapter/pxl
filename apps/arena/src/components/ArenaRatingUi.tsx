import {
  CONTEST_CLASSES,
  tierDisplayName,
  tierForRating,
  type ContestClassId,
  type RankLadderPresetId,
} from "@pxl/rating";
import { Badge } from "@/components/ui";
import { formatRatingDelta } from "@/lib/arena-rating-rules";
import { CatFace } from "./CatSprite";
import { PandaFace } from "./PandaSprite";

/** Mini chibi mascot sprite for a Solo ICPC Contest Class (Bo / Socks / Whiskers / Luna). */
export function MascotClassIcon({ contestClass, size = 20 }: { contestClass: ContestClassId; size?: number }) {
  if (contestClass === "bo") {
    return <PandaFace size={size} decorative />;
  }
  return <CatFace cat={contestClass} size={size} decorative />;
}

/** Compact Calm Retro badge pairing a contest class mascot sprite, codename, and optional Rated tag. */
export function ContestClassBadge({
  contestClass,
  rated = false,
  size = "sm",
  showTagline = false,
}: {
  contestClass: ContestClassId;
  rated?: boolean;
  size?: "sm" | "md";
  showTagline?: boolean;
}) {
  const def = CONTEST_CLASSES[contestClass];
  const iconSize = size === "md" ? 24 : 18;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span
        className="inline-flex items-center gap-1.5 rounded-[2px] border border-line-soft bg-surface px-2 py-0.5 font-mono text-xs font-semibold text-ink"
        title={def.tagline}
      >
        <MascotClassIcon contestClass={contestClass} size={iconSize} />
        <span>{def.name}</span>
        {showTagline ? <span className="font-normal text-ink/60">· {def.tagline}</span> : null}
      </span>
      {rated ? <Badge tone="info">ARENA RATED</Badge> : null}
    </span>
  );
}

/** Colored Arena Rating tier badge honoring the active rank ladder (Bit -> Peta or Codeforces preset). */
export function ArenaTierBadge({
  rating,
  rankLadder = "pxl",
  provisional = false,
  showRating = false,
}: {
  rating: number | null | undefined;
  rankLadder?: RankLadderPresetId;
  provisional?: boolean;
  showRating?: boolean;
}) {
  const tier = tierForRating(rating, rankLadder);
  const label = tierDisplayName(tier, rankLadder);
  const colorVar = tier ? `var(${tier.cssVar})` : "var(--color-ink)";

  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span
        className="inline-flex items-center gap-1.5 rounded-[2px] border px-2 py-0.5 font-mono text-xs font-semibold"
        style={{
          color: colorVar,
          borderColor: `color-mix(in srgb, ${colorVar} 45%, var(--color-line-soft))`,
          backgroundColor: `color-mix(in srgb, ${colorVar} 10%, var(--color-surface))`,
        }}
      >
        <span className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: colorVar }} aria-hidden="true" />
        <span>{label}</span>
        {showRating && rating != null ? <span className="tabular-nums">{rating}</span> : null}
      </span>
      {provisional ? (
        <span title="Still calibrating across the first few rated events">
          <Badge tone="neutral">PROVISIONAL</Badge>
        </span>
      ) : null}
    </span>
  );
}

/** Semantic +/-/NEW rating delta label with accessible light/dark contrast. */
export function ArenaDeltaText({ delta, oldRating }: { delta: number; oldRating: number | null }) {
  const text = formatRatingDelta(delta, oldRating);
  const cls =
    oldRating == null
      ? "text-acm"
      : delta > 0
        ? "text-[var(--arena-tier-byte)]"
        : delta < 0
          ? "text-signal"
          : "text-ink/60";
  return <span className={`font-mono font-semibold tabular-nums ${cls}`}>{text}</span>;
}
