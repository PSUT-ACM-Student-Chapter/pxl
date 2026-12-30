import { CATS, type CatId, type CatOutfit, type CatPose, type CatToyKind } from "./cats";
import { BoPropSprite, ThemedPetImg } from "./PandaSprite";

// Polished chibi pixel-art sprites for PXL's cat best friends: Luna (orange),
// Whiskers (white), Socks (tuxedo black with white paws), Mocha (fluffy tabby),
// and Nova (cosmic galaxy). Uses native light-mode and dark-mode PNGs swapped
// via CSS ([data-theme="dark"]) for zero flicker and smooth 60 FPS animation.

export type ToySpriteId = "yarn" | "feather_wand" | "mouse" | "fish" | "bell_ball" | "box" | "cat_grass";

const HEART_PATH = "M7 -3h1v1h-1zM10 -3h1v1h-1zM6 -2h5v1h-5zM7 -1h3v1h-3zM8 0h1v1h-1z";

function CatOutfitLayer({ outfit, walking }: { outfit: CatOutfit; walking: boolean }) {
  if (outfit === "shades") {
    return walking ? (
      <g aria-hidden="true">
        <path d="M11 4h7v1h-7zM12 5h2v1h-2zM15 5h2v1h-2z" fill="#13162b" />
        <path d="M12 4h1v1h-1zM15 4h1v1h-1z" fill="#ffffff" />
      </g>
    ) : (
      <g aria-hidden="true">
        <path d="M3 5h11v1h-11zM4 6h2v1h-2zM11 6h2v1h-2z" fill="#13162b" />
        <path d="M4 5h1v1h-1zM11 5h1v1h-1z" fill="#ffffff" />
      </g>
    );
  }
  if (outfit === "crown") {
    return (
      <g transform={walking ? "translate(6, -1)" : undefined} aria-hidden="true">
        <path d="M6 2h5v1h-5zM6 1h1v1h-1zM8 1h1v1h-1zM10 1h1v1h-1z" fill="#ffd24d" />
        <path d="M8 2h1v1h-1z" fill="#ff5c7c" />
      </g>
    );
  }
  if (outfit === "beanie") {
    return (
      <g transform={walking ? "translate(6, -1)" : undefined} aria-hidden="true">
        <path d="M8 0h1v1h-1z" fill="#ffffff" />
        <path d="M6 1h5v2h-5z" fill="#e85d75" />
        <path d="M6 2h5v1h-5z" fill="#fff1e6" />
      </g>
    );
  }
  if (outfit === "bowtie") {
    return (
      <g transform={walking ? "translate(5, -1)" : undefined} aria-hidden="true">
        <path d="M6 9h2v2h-2zM9 9h2v2h-2zM8 9h1v1h-1z" fill="#d7263d" />
        <path d="M8 10h1v1h-1z" fill="#ff9eb5" />
      </g>
    );
  }
  if (outfit === "scarf") {
    return (
      <g transform={walking ? "translate(4, -1)" : undefined} aria-hidden="true">
        <path d="M4 9h9v2h-9zM11 11h2v2h-2z" fill="#2b95d6" />
        <path d="M6 9h1v2h-1zM9 9h1v2h-1z" fill="#ffd24d" />
      </g>
    );
  }
  if (outfit === "halo") {
    return (
      <g transform={walking ? "translate(6, -1)" : undefined} aria-hidden="true">
        <path d="M6 -1h5v1h-5zM5 0h1v1h-1zM11 0h1v1h-1zM6 1h5v1h-5z" fill="#ffd24d" />
        <path d="M7 -1h3v1h-3z" fill="#fff7c2" />
      </g>
    );
  }
  if (outfit === "cape") {
    return (
      <g transform={walking ? "translate(-1, 0)" : undefined} aria-hidden="true">
        <path d="M3 10h11v4h-11z" fill="#d7263d" />
        <path d="M4 10h9v1h-9zM8 10h1v2h-1z" fill="#ffd24d" />
      </g>
    );
  }
  if (outfit === "headphones") {
    return (
      <g transform={walking ? "translate(6, -1)" : undefined} aria-hidden="true">
        <path d="M4 2h9v1h-9z" fill="#13162b" />
        <path d="M1 4h2v4h-2zM14 4h2v4h-2z" fill="#3ddc97" />
        <path d="M1 5h1v2h-1zM15 5h1v2h-1z" fill="#13162b" />
      </g>
    );
  }
  return null;
}

export function CatSprite({
  cat,
  pose = "sit",
  outfit,
  size = 54,
  flip = false,
  animate = true,
  className = "",
  decorative = false,
}: {
  cat: CatId;
  pose?: CatPose;
  outfit?: CatOutfit;
  size?: number;
  flip?: boolean;
  animate?: boolean;
  className?: string;
  decorative?: boolean;
}) {
  const profile = CATS[cat];
  const height = Math.round((size * 16) / 20);
  const walking = pose === "walk1" || pose === "walk2";
  const hasOverlay = (Boolean(outfit) && pose !== "sleep") || pose === "happy" || pose === "sleep";

  return (
    <span
      className={`relative inline-block shrink-0 select-none ${animate && pose === "sit" && !flip ? "pxl-bob" : ""} ${className}`}
      style={{
        width: size,
        height,
        transform: flip ? "scaleX(-1)" : undefined,
      }}
    >
      <ThemedPetImg
        file={`cat_${cat}_${pose}.png`}
        width={size}
        height={height}
        alt={`${profile.name}, ${profile.tagline}`}
        decorative={decorative}
      />
      {hasOverlay && (
        <svg
          viewBox="0 0 20 16"
          width={size}
          height={height}
          shapeRendering="crispEdges"
          overflow="visible"
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
        >
          {outfit && pose !== "sleep" && <CatOutfitLayer outfit={outfit} walking={walking} />}
          {pose === "happy" && <path d={HEART_PATH} fill="#e84565" className="cat-heart" />}
          {pose === "sleep" && (
            <g className="zzz" fill="#5b4b9a">
              <path d="M14 3h2v1h-1v1h1v1h-2v-1h1v-1h-1z" />
              <path d="M16 0h2v1h-1v1h1v1h-2v-1h1v-1h-1z" opacity="0.7" />
            </g>
          )}
        </svg>
      )}
    </span>
  );
}

/** Close-up chibi kitty face used for compact face-only tip cards. */
export function CatFace({
  cat,
  happy = false,
  outfit,
  size = 44,
  className = "",
  decorative = false,
}: {
  cat: CatId;
  happy?: boolean;
  outfit?: CatOutfit;
  size?: number;
  className?: string;
  decorative?: boolean;
}) {
  const profile = CATS[cat];
  const height = Math.round((size * 14) / 18);
  const file = happy ? `cat_${cat}_face_happy.png` : `cat_${cat}_face.png`;
  const hasOverlay = Boolean(outfit) || happy;

  return (
    <span
      className={`relative inline-block shrink-0 select-none ${className}`}
      style={{ width: size, height }}
    >
      <ThemedPetImg
        file={file}
        width={size}
        height={height}
        alt={`${profile.name}'s face`}
        decorative={decorative}
      />
      {hasOverlay && (
        <svg
          viewBox="0 0 18 14"
          width={size}
          height={height}
          shapeRendering="crispEdges"
          overflow="visible"
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
        >
          {outfit === "shades" && (
            <g>
              <path d="M3 5h11v1h-11zM4 6h2v1h-2zM11 6h2v1h-2z" fill="#13162b" />
              <path d="M4 5h1v1h-1zM11 5h1v1h-1z" fill="#ffffff" />
            </g>
          )}
          {outfit === "crown" && (
            <g>
              <path d="M6 2h5v1h-5zM6 1h1v1h-1zM8 1h1v1h-1zM10 1h1v1h-1z" fill="#ffd24d" />
              <path d="M8 2h1v1h-1z" fill="#ff5c7c" />
            </g>
          )}
          {outfit === "beanie" && (
            <g>
              <path d="M8 0h1v1h-1z" fill="#ffffff" />
              <path d="M6 1h5v2h-5z" fill="#e85d75" />
              <path d="M6 2h5v1h-5z" fill="#fff1e6" />
            </g>
          )}
          {outfit === "bowtie" && (
            <g>
              <path d="M6 12h2v2h-2zM9 12h2v2h-2z" fill="#e84565" />
              <path d="M8 12h1v2h-1z" fill="#ff9eb5" />
            </g>
          )}
          {outfit === "scarf" && (
            <g>
              <path d="M4 11h9v2h-9zM11 13h2v1h-2z" fill="#2b95d6" />
              <path d="M6 11h1v2h-1zM9 11h1v2h-1z" fill="#ffd24d" />
            </g>
          )}
          {outfit === "halo" && (
            <g>
              <path d="M6 -1h5v1h-5zM5 0h1v1h-1zM11 0h1v1h-1zM6 1h5v1h-5z" fill="#ffd24d" />
              <path d="M7 -1h3v1h-3z" fill="#fff7c2" />
            </g>
          )}
          {outfit === "cape" && (
            <g>
              <path d="M4 12h9v2h-9z" fill="#d7263d" />
              <path d="M8 12h1v2h-1z" fill="#ffd24d" />
            </g>
          )}
          {outfit === "headphones" && (
            <g>
              <path d="M4 2h9v1h-9z" fill="#13162b" />
              <path d="M1 4h2v4h-2zM14 4h2v4h-2z" fill="#3ddc97" />
              <path d="M1 5h1v2h-1zM15 5h1v2h-1z" fill="#13162b" />
            </g>
          )}
          {happy && <path d={HEART_PATH} fill="#e84565" className="cat-heart" />}
        </svg>
      )}
    </span>
  );
}

/** Crisp pixel-art toy/treat sprite (native light & dark PNGs). */
export function ToySprite({
  toy,
  size = 28,
  className = "",
}: {
  toy: ToySpriteId;
  size?: number;
  className?: string;
}) {
  return (
    <span className={`inline-block shrink-0 select-none ${className}`} style={{ width: size, height: size }}>
      <ThemedPetImg file={`toy_${toy}.png`} width={size} height={size} decorative />
    </span>
  );
}

/** Crisp pixel-art ICPC balloon (gold 1st-to-solve for Beijing 2018, green AC for Accepted). */
export function IcpcBalloonSprite({
  tone = "gold",
  size = 28,
  className = "",
}: {
  tone?: "gold" | "green";
  size?: number;
  className?: string;
}) {
  return (
    <BoPropSprite
      kind={tone === "gold" ? "balloon_1st" : "balloon_ac"}
      size={size}
      className={`pet-balloon-float ${className}`}
    />
  );
}

/** Playful pixel-art toys for cat scenes across the Arena. */
export function CatToy({ toy, size = 24 }: { toy: CatToyKind; size?: number }) {
  if (toy === "laser") {
    return (
      <svg viewBox="0 0 10 10" width={size} height={size} shapeRendering="crispEdges" aria-hidden="true" className="cat-laser-dart select-none">
        <path d="M3 3h4v4h-4z" fill="#ff2e4c" opacity="0.35" />
        <path d="M4 4h2v2h-2z" fill="#ff1e3c" />
        <path d="M4 4h1v1h-1z" fill="#ffffff" />
      </svg>
    );
  }
  const anim = toy === "box" ? "pxl-bob" : "cat-toy-bounce";
  return <ToySprite toy={toy} size={size} className={anim} />;
}

/** Crisp pixel-art yellow rubber ducky — sits beside a cat or stars solo as Quackers! */
export function RubberDuckSprite({
  size = 28,
  happy = false,
  className = "",
  decorative = true,
}: {
  size?: number;
  happy?: boolean;
  className?: string;
  decorative?: boolean;
}) {
  return (
    <span
      className={`relative inline-block shrink-0 select-none ${className}`}
      style={{ width: size, height: size }}
    >
      <ThemedPetImg
        file="prop_rubber_duck.png"
        width={size}
        height={size}
        alt="Quackers the pixel rubber duck"
        decorative={decorative}
      />
      {happy && (
        <svg
          viewBox="0 0 14 14"
          width={size}
          height={size}
          shapeRendering="crispEdges"
          overflow="visible"
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
        >
          <path d="M9 -1h1v1h1v-1h1v2h-1v1h-1v-1h-1z" fill="#e84565" className="cat-heart" />
        </svg>
      )}
    </span>
  );
}
