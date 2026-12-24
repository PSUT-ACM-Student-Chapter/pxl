import { BO_PROFILE, type PandaPose } from "@/lib/panda";

// Bo — PXL's secret ICPC 2018 World Finals Beijing panda plush.
// Renders native light-mode and dark-mode pixel-art PNGs from /pets/{light,dark}/
// swapped via CSS ([data-theme="dark"]) for zero flicker and crisp 60 FPS GPU animation.

export type BoPropKind = "balloon_1st" | "balloon_ac" | "bamboo_stalk" | "rubber_duck";

const HEART_PATH = "M7 -3h1v1h-1zM10 -3h1v1h-1zM6 -2h5v1h-5zM7 -1h3v1h-3zM8 0h1v1h-1z";

/** Renders light & dark pixel-art PNG pair swapped purely by CSS theme rules. */
export function ThemedPetImg({
  file,
  width,
  height,
  alt = "",
  decorative = true,
  className = "",
}: {
  file: string;
  width: number;
  height: number;
  alt?: string;
  decorative?: boolean;
  className?: string;
}) {
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={`/pets/light/${file}`}
        width={width}
        height={height}
        alt={decorative ? "" : alt}
        aria-hidden={decorative || undefined}
        loading="eager"
        decoding="sync"
        draggable={false}
        className={`pet-img pet-img-light select-none ${className}`}
        style={{ width, height }}
      />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={`/pets/dark/${file}`}
        width={width}
        height={height}
        alt={decorative ? "" : alt}
        aria-hidden={decorative || undefined}
        loading="eager"
        decoding="sync"
        draggable={false}
        className={`pet-img pet-img-dark select-none ${className}`}
        style={{ width, height }}
      />
    </>
  );
}

export function PandaSprite({
  pose = "sit",
  size = 54,
  flip = false,
  animate = true,
  className = "",
  decorative = false,
}: {
  pose?: PandaPose;
  size?: number;
  flip?: boolean;
  animate?: boolean;
  className?: string;
  decorative?: boolean;
}) {
  const showHeart = pose === "happy" || pose === "celebrate" || pose === "gold_medal";
  const showZzz = pose === "sleep";

  return (
    <span
      className={`relative inline-block shrink-0 select-none ${animate && pose === "sit" && !flip ? "pxl-bob" : ""} ${className}`}
      style={{
        width: size,
        height: size,
        transform: flip ? "scaleX(-1)" : undefined,
      }}
    >
      <ThemedPetImg
        file={`bo_${pose}.png`}
        width={size}
        height={size}
        alt={`${BO_PROFILE.name}, ${BO_PROFILE.tagline}`}
        decorative={decorative}
      />
      {(showHeart || showZzz) && (
        <svg
          viewBox="0 0 20 20"
          width={size}
          height={size}
          shapeRendering="crispEdges"
          overflow="visible"
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
        >
          {showHeart && <path d={HEART_PATH} fill="#e84565" className="cat-heart" />}
          {showZzz && (
            <g className="zzz" fill="#5b4b9a">
              <path d="M14 7h2v1h-1v1h1v1h-2v-1h1v-1h-1z" />
              <path d="M16 4h2v1h-1v1h1v1h-2v-1h1v-1h-1z" opacity="0.7" />
            </g>
          )}
        </svg>
      )}
    </span>
  );
}

/** Close-up chibi panda face with Bo's round glasses (and optional gold laurel wreath). */
export function PandaFace({
  happy = false,
  gold = false,
  size = 44,
  className = "",
  decorative = false,
}: {
  happy?: boolean;
  gold?: boolean;
  size?: number;
  className?: string;
  decorative?: boolean;
}) {
  const height = Math.round((size * 32) / 36);
  const file = gold ? "bo_face_gold.png" : happy ? "bo_face_happy.png" : "bo_face.png";

  return (
    <span
      className={`relative inline-block shrink-0 select-none ${className}`}
      style={{ width: size, height }}
    >
      <ThemedPetImg
        file={file}
        width={size}
        height={height}
        alt={`${BO_PROFILE.name}'s face`}
        decorative={decorative}
      />
      {happy && (
        <svg
          viewBox="0 0 18 16"
          width={size}
          height={height}
          shapeRendering="crispEdges"
          overflow="visible"
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
        >
          <path d={HEART_PATH} fill="#e84565" className="cat-heart" />
        </svg>
      )}
    </span>
  );
}

/** Crisp pixel-art ICPC balloons & Bo's treats (native light & dark PNGs). */
export function BoPropSprite({
  kind,
  size = 24,
  className = "",
}: {
  kind: BoPropKind;
  size?: number;
  className?: string;
}) {
  return (
    <span className={`inline-block shrink-0 select-none ${className}`} style={{ width: size, height: size }}>
      <ThemedPetImg file={`prop_${kind}.png`} width={size} height={size} decorative />
    </span>
  );
}
