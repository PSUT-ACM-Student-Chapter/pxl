import { CATS, type CatId, type CatOutfit, type CatPose, type CatToyKind } from "@/lib/cats";

// Polished chibi pixel-art sprites for PXL's three cat best friends: Luna
// (orange), Whiskers (white), and Socks (black with white paws).
// - Full-body sprites use a crisp 20×16 grid with clean silhouettes, whiskers,
//   expressive 1×2 eyes, rosy blush cheeks, and optional pixel outfits.
// - CatFace renders a close-up 18×14 kitty face for compact tip bubbles.

const SIT_GRID = [
  "....................",
  "...KKK......KKK.....",
  "..KIIFK....KFIIK....",
  "..KIFFKKKKKKFFIK....",
  "..KFFFFSFFSFFFFK....",
  "..KFFFEFFFFEFFFK....",
  "KKKFFFKFIIFKFFFKKK..",
  "..KFFRFFFFFFRFFK....",
  "KKKFFSFFFFFFSFFKKK..",
  "...KKFFFFFFFFKK..KK.",
  "....KFFBBBBFFK..KFFK",
  "....KFFBBBBFFK.KFSK.",
  "....KFFBBBBFFKKFFK..",
  "....KFFBBBBFFFFK....",
  "....KPPFPPFPPKK.....",
  ".....KKKKKKKKK......",
] as const;

const HAPPY_GRID = [
  "....................",
  "...KKK......KKK.....",
  "..KIIFK....KFIIK....",
  "..KIFFKKKKKKFFIK....",
  "..KFFFFSFFSFFFFK....",
  "..KFFFKFFFFKFFFK....",
  "KKKFFKFKIIKFKFFKKK..",
  "..KFRRFFFFFFRRFK....",
  "KKKFFSFFFFFFSFFKKK..",
  "...KKFFFFFFFFKK..KK.",
  "....KFFBBBBFFK..KFFK",
  "....KFFBBBBFFK.KFSK.",
  "....KFFBBBBFFKKFFK..",
  "....KFFBBBBFFFFK....",
  "....KPPFPPFPPKK.....",
  ".....KKKKKKKKK......",
] as const;

const PLAY_GRID = [
  "....................",
  "...KKK......KKK.....",
  "..KIIFK....KFIIK....",
  "..KIFFKKKKKKFFIK....",
  "..KFFFFSFFSFFFFK....",
  "..KFFFEFFFFEFFFK....",
  "KKKFFFKFIIFKFFFKKK..",
  "..KFFRFFFFFFRFFK....",
  "KKKFFSFFFFFFSFFKKK..",
  "...KKFFFFFFFFKK.KK..",
  "....KFFBBBBFFK.KFFK.",
  "..KKKFFBBBBFFK.KFSK.",
  ".KPPKFFBBBBFFKKFFK..",
  "..KKKFFBBBBFFFFK....",
  ".....KPPFPPFPPKK....",
  "......KKKKKKKK......",
] as const;

const WALK1_GRID = [
  "....................",
  "..........KK...KK...",
  ".........KFIK.KIFK..",
  "..KK.....KFFKKKFFK..",
  ".KFFK...KFFFSFSFFFK.",
  ".KFSK...KFFFEFFFEFK.",
  "..KFK...KFFFKFFKIIKK",
  "..KKK..KFFFRFFFFRFK.",
  "..KKKKKKFFFFSFFSFFKK",
  "..KFFFFFFSFFSFFFFK..",
  "..KFFFFFFBBBBBBFFK..",
  "..KFFK...KKKK..KFK..",
  ".KFFK..........KFK..",
  ".KPPK..........KPPK.",
  "..KK............KK..",
  "....................",
] as const;

const WALK2_GRID = [
  "....................",
  ".KK.......KK...KK...",
  "KFFK.....KFIK.KIFK..",
  "KFSK.....KFFKKKFFK..",
  ".KFK....KFFFSFSFFFK.",
  "..KK....KFFFEFFFEFK.",
  "..KK....KFFFKFFKIIKK",
  "..KKK..KFFFRFFFFRFK.",
  "..KKKKKKFFFFSFFSFFKK",
  "..KFFFFFFSFFSFFFFK..",
  "..KFFFFFFBBBBBBFFK..",
  "...KFFK....KFFK.....",
  "....KFK....KFK......",
  "....KPPK..KPPK......",
  ".....KK....KK.......",
  "....................",
] as const;

const SLEEP_GRID = [
  "....................",
  "....................",
  "....................",
  "....................",
  "....................",
  "....................",
  "...........KK...KK..",
  "....KKKKKKKFIK.KIFK.",
  "..KKFFFSFFFKKKKKFFK.",
  ".KFFFFSFFSFFFFFFFFK.",
  ".KFFFSFFFFFKKFFKKFK.",
  ".KFFFFFFFFRFFBBIIFK.",
  ".KFFKKKKKKBBBBBBFFK.",
  "..KKPPPPPPPPPPPPKK..",
  "....KKKKKKKKKKKK....",
  "....................",
] as const;

// Adorable close-up chibi kitty face (18×14) for face-only tip bubbles!
const FACE_GRID = [
  "...KKK......KKK...",
  "..KFFIK....KIFFK..",
  "..KFIIKKKKKKIIFK..",
  ".KFFFFFSFFSFFFFFK.",
  ".KFFFFFFFFFFFFFFK.",
  ".KFFFWEFFFFEWFFFK.",
  ".KFFFEEFFFFEEFFFK.",
  "KKFFRFFFKKFFFRFFKK",
  ".KFFRRFFIIFFRRFFK.",
  "KKFFFFFFKKFFFFFFKK",
  "..KFFFFFFFFFFFFK..",
  "...KKFFFFFFFFKK...",
  ".....KKKKKKKK.....",
  "..................",
] as const;

const FACE_HAPPY_GRID = [
  "...KKK......KKK...",
  "..KFFIK....KIFFK..",
  "..KFIIKKKKKKIIFK..",
  ".KFFFFFSFFSFFFFFK.",
  ".KFFFFFFFFFFFFFFK.",
  ".KFFFFKFFFFKFFFFK.",
  ".KFFFKFKFFKFKFFFK.",
  "KKFFRFFFKKFFFRFFKK",
  ".KFFRRFFIIFFRRFFK.",
  "KKFFFFFFKKFFFFFFKK",
  "..KFFFFFFFFFFFFK..",
  "...KKFFFFFFFFKK...",
  ".....KKKKKKKK.....",
  "..................",
] as const;

const GRIDS: Record<CatPose, readonly string[]> = {
  sit: SIT_GRID,
  happy: HAPPY_GRID,
  play: PLAY_GRID,
  walk1: WALK1_GRID,
  walk2: WALK2_GRID,
  sleep: SLEEP_GRID,
};

type ColorKey = "K" | "F" | "S" | "B" | "P" | "I" | "R" | "E" | "W";

function buildPaths(grid: readonly string[], palette: (typeof CATS)[CatId]["palette"]) {
  const map: Record<ColorKey, string> = {
    K: palette.outline,
    F: palette.fur,
    S: palette.shade,
    B: palette.belly,
    P: palette.paws,
    I: palette.inner,
    R: palette.blush,
    E: palette.eyes,
    W: palette.shine,
  };
  const byFill = new Map<string, string[]>();
  grid.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const ch = row[x] as ColorKey | ".";
      if (ch === ".") continue;
      const fill = map[ch];
      if (!fill) continue;
      const cmds = byFill.get(fill) ?? [];
      cmds.push(`M${x} ${y}h1v1h-1z`);
      byFill.set(fill, cmds);
    }
  });
  return [...byFill.entries()].map(([fill, cmds]) => ({ fill, d: cmds.join("") }));
}

function buildCatSet(id: CatId): Record<CatPose, { fill: string; d: string }[]> {
  const p = CATS[id].palette;
  return {
    sit: buildPaths(GRIDS.sit, p),
    happy: buildPaths(GRIDS.happy, p),
    play: buildPaths(GRIDS.play, p),
    walk1: buildPaths(GRIDS.walk1, p),
    walk2: buildPaths(GRIDS.walk2, p),
    sleep: buildPaths(GRIDS.sleep, p),
  };
}

const PREBUILT: Record<CatId, Record<CatPose, { fill: string; d: string }[]>> = {
  luna: buildCatSet("luna"),
  whiskers: buildCatSet("whiskers"),
  socks: buildCatSet("socks"),
  mocha: buildCatSet("mocha"),
  nova: buildCatSet("nova"),
};

const PREBUILT_FACES: Record<CatId, { idle: { fill: string; d: string }[]; happy: { fill: string; d: string }[] }> = {
  luna: {
    idle: buildPaths(FACE_GRID, CATS.luna.palette),
    happy: buildPaths(FACE_HAPPY_GRID, CATS.luna.palette),
  },
  whiskers: {
    idle: buildPaths(FACE_GRID, CATS.whiskers.palette),
    happy: buildPaths(FACE_HAPPY_GRID, CATS.whiskers.palette),
  },
  socks: {
    idle: buildPaths(FACE_GRID, CATS.socks.palette),
    happy: buildPaths(FACE_HAPPY_GRID, CATS.socks.palette),
  },
  mocha: {
    idle: buildPaths(FACE_GRID, CATS.mocha.palette),
    happy: buildPaths(FACE_HAPPY_GRID, CATS.mocha.palette),
  },
  nova: {
    idle: buildPaths(FACE_GRID, CATS.nova.palette),
    happy: buildPaths(FACE_HAPPY_GRID, CATS.nova.palette),
  },
};

const HEART_PATH = "M7 -3h1v1h-1zM10 -3h1v1h-1zM6 -2h5v1h-5zM7 -1h3v1h-3zM8 0h1v1h-1z";

function CatOutfitLayer({ outfit, walking }: { outfit: CatOutfit; walking: boolean }) {
  if (outfit === "shades") {
    return walking ? (
      <g aria-hidden="true">
        <path d="M11 5h8v1h-8zM12 6h2v1h-2zM16 6h2v1h-2z" fill="#13162b" />
        <path d="M12 5h1v1h-1zM16 5h1v1h-1z" fill="#ffffff" />
      </g>
    ) : (
      <g aria-hidden="true">
        <path d="M4 5h10v1h-10zM5 6h3v1h-3zM10 6h3v1h-3z" fill="#13162b" />
        <path d="M5 5h1v1h-1zM10 5h1v1h-1z" fill="#ffffff" />
      </g>
    );
  }
  if (outfit === "crown") {
    const dx = walking ? 5 : 0;
    return (
      <g transform={dx ? `translate(${dx}, 0)` : undefined} aria-hidden="true">
        <path d="M6 2h6v1h-6zM6 1h1v1h-1zM8 1h2v1h-2zM11 1h1v1h-1z" fill="#ffd24d" />
        <path d="M8 2h2v1h-2z" fill="#ff5c7c" />
      </g>
    );
  }
  if (outfit === "beanie") {
    const dx = walking ? 5 : 0;
    return (
      <g transform={dx ? `translate(${dx}, 0)` : undefined} aria-hidden="true">
        <path d="M8 0h2v1h-2z" fill="#ffffff" />
        <path d="M6 1h6v2h-6z" fill="#e85d75" />
        <path d="M6 2h6v1h-6z" fill="#fff1e6" />
      </g>
    );
  }
  if (outfit === "bowtie") {
    const dx = walking ? 4 : 0;
    return (
      <g transform={dx ? `translate(${dx}, 0)` : undefined} aria-hidden="true">
        <path d="M6 9h2v2h-2zM10 9h2v2h-2zM8 9h2v1h-2z" fill="#d7263d" />
        <path d="M8 10h2v1h-2z" fill="#ff6b8b" />
      </g>
    );
  }
  if (outfit === "halo") {
    const dx = walking ? 5 : 0;
    return (
      <g transform={dx ? `translate(${dx}, 0)` : undefined} aria-hidden="true">
        <path d="M6 -1h6v1h-6zM5 0h1v1h-1zM12 0h1v1h-1zM6 1h6v1h-6z" fill="#ffd24d" />
        <path d="M7 -1h4v1h-4z" fill="#fff7c2" />
      </g>
    );
  }
  if (outfit === "cape") {
    return walking ? (
      <g aria-hidden="true">
        <path d="M3 8h9v2h-9zM2 10h7v2h-7z" fill="#d7263d" />
        <path d="M11 8h2v2h-2z" fill="#ffd24d" />
      </g>
    ) : (
      <g aria-hidden="true">
        <path d="M4 9h10v1h-10zM3 10h2v4h-2zM13 10h2v4h-2z" fill="#d7263d" />
        <path d="M8 9h2v2h-2z" fill="#ffd24d" />
      </g>
    );
  }
  if (outfit === "headphones") {
    const dx = walking ? 5 : 0;
    return (
      <g transform={dx ? `translate(${dx}, 0)` : undefined} aria-hidden="true">
        <path d="M4 2h10v1h-10z" fill="#13162b" />
        <path d="M3 3h2v4h-2zM13 3h2v4h-2z" fill="#3ddc97" />
        <path d="M3 4h1v2h-1zM14 4h1v2h-1z" fill="#13162b" />
      </g>
    );
  }
  const dx = walking ? 4 : 0;
  return (
    <g transform={dx ? `translate(${dx}, 0)` : undefined} aria-hidden="true">
      <path d="M5 9h8v2h-8zM11 11h2v2h-2z" fill="#0085ca" />
      <path d="M7 9h1v2h-1zM10 9h1v2h-1zM11 12h2v1h-2z" fill="#cfe8f7" />
    </g>
  );
}

export function CatSprite({
  cat,
  pose = "sit",
  outfit,
  size = 54,
  flip = false,
  className = "",
  decorative = false,
}: {
  cat: CatId;
  pose?: CatPose;
  outfit?: CatOutfit;
  size?: number;
  flip?: boolean;
  className?: string;
  decorative?: boolean;
}) {
  const profile = CATS[cat];
  const paths = PREBUILT[cat][pose];
  const height = Math.round((size * 16) / 20);
  const walking = pose === "walk1" || pose === "walk2";

  return (
    <svg
      viewBox="0 0 20 16"
      width={size}
      height={height}
      shapeRendering="crispEdges"
      overflow="visible"
      role={decorative ? undefined : "img"}
      aria-hidden={decorative || undefined}
      aria-label={decorative ? undefined : `${profile.name}, ${profile.tagline}`}
      style={flip ? { transform: "scaleX(-1)" } : undefined}
      className={`select-none ${pose === "sit" ? "pxl-bob" : ""} ${className}`}
    >
      {paths.map((p) => (
        <path key={p.fill} d={p.d} fill={p.fill} />
      ))}
      {cat === "mocha" && !walking && pose !== "sleep" && (
        <g aria-hidden="true">
          <path d="M7 7h4v2h-4z" fill="#f9f7f4" />
          <path d="M8 6h2v1h-2z" fill="#3a2c22" />
        </g>
      )}
      {outfit && pose !== "sleep" && <CatOutfitLayer outfit={outfit} walking={walking} />}
      {pose === "happy" && <path d={HEART_PATH} fill="#e84565" className="cat-heart" />}
      {pose === "sleep" && (
        <g className="zzz" fill="#5b4b9a" aria-hidden="true">
          <path d="M14 3h2v1h-1v1h1v1h-2v-1h1v-1h-1z" />
          <path d="M16 0h2v1h-1v1h1v1h-2v-1h1v-1h-1z" opacity="0.7" />
        </g>
      )}
    </svg>
  );
}

/** Close-up chibi kitty face (18×14) used for compact face-only tip cards. */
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
  const paths = happy ? PREBUILT_FACES[cat].happy : PREBUILT_FACES[cat].idle;
  const height = Math.round((size * 14) / 18);

  return (
    <svg
      viewBox="0 0 18 14"
      width={size}
      height={height}
      shapeRendering="crispEdges"
      overflow="visible"
      role={decorative ? undefined : "img"}
      aria-hidden={decorative || undefined}
      aria-label={decorative ? undefined : `${profile.name}'s face`}
      className={`select-none ${className}`}
    >
      {paths.map((p) => (
        <path key={p.fill} d={p.d} fill={p.fill} />
      ))}
      {cat === "mocha" && (
        <g aria-hidden="true">
          <path d="M6 8h6v3h-6z" fill="#f9f7f4" />
          <path d="M8 7h2v1h-2z" fill="#3a2c22" />
        </g>
      )}
      {outfit === "shades" && (
        <g aria-hidden="true">
          <path d="M3 5h12v1h-12zM4 6h4v1h-4zM10 6h4v1h-4z" fill="#13162b" />
          <path d="M4 5h1v1h-1zM10 5h1v1h-1z" fill="#ffffff" />
        </g>
      )}
      {outfit === "crown" && (
        <g aria-hidden="true">
          <path d="M6 1h6v1h-6zM6 0h1v1h-1zM8 0h2v1h-2zM11 0h1v1h-1z" fill="#ffd24d" />
          <path d="M8 1h2v1h-2z" fill="#ff5c7c" />
        </g>
      )}
      {outfit === "beanie" && (
        <g aria-hidden="true">
          <path d="M8 -1h2v1h-2z" fill="#ffffff" />
          <path d="M6 0h6v2h-6z" fill="#e85d75" />
          <path d="M6 1h6v1h-6z" fill="#fff1e6" />
        </g>
      )}
      {outfit === "bowtie" && (
        <g aria-hidden="true">
          <path d="M6 12h2v2h-2zM10 12h2v2h-2z" fill="#e84565" />
          <path d="M8 12h2v2h-2z" fill="#ff9eb5" />
        </g>
      )}
      {outfit === "scarf" && (
        <g aria-hidden="true">
          <path d="M4 11h10v2h-10zM12 13h2v1h-2z" fill="#2b95d6" />
          <path d="M6 11h2v2h-2zM10 11h2v2h-2z" fill="#ffd24d" />
        </g>
      )}
      {outfit === "halo" && (
        <g aria-hidden="true">
          <path d="M6 -2h6v1h-6zM5 -1h1v1h-1zM12 -1h1v1h-1zM6 0h6v1h-6z" fill="#ffd24d" />
          <path d="M7 -2h4v1h-4z" fill="#fff7c2" />
        </g>
      )}
      {outfit === "cape" && (
        <g aria-hidden="true">
          <path d="M4 12h10v2h-10z" fill="#d7263d" />
          <path d="M8 12h2v2h-2z" fill="#ffd24d" />
        </g>
      )}
      {outfit === "headphones" && (
        <g aria-hidden="true">
          <path d="M3 1h12v1h-12z" fill="#13162b" />
          <path d="M1 3h2v5h-2zM15 3h2v5h-2z" fill="#3ddc97" />
          <path d="M1 4h1v3h-1zM16 4h1v3h-1z" fill="#13162b" />
        </g>
      )}
      {happy && <path d={HEART_PATH} fill="#e84565" className="cat-heart" />}
    </svg>
  );
}

/** Tiny 10×10 pixel-art toys for playful cat scenes across the Arena. */
export function CatToy({ toy, size = 22 }: { toy: CatToyKind; size?: number }) {
  if (toy === "yarn") {
    return (
      <svg viewBox="0 0 10 10" width={size} height={size} shapeRendering="crispEdges" aria-hidden="true" className="cat-toy-bounce select-none">
        <path d="M3 1h4v1h1v1h1v4h-1v1h-1v1h-4v-1h-1v-1h-1v-4h1v-1h1z" fill="#13162b" />
        <path d="M3 2h4v1h1v4h-1v1h-4v-1h-1v-4h1z" fill="#ff6b8b" />
        <path d="M3 3h2v1h-2zM5 4h2v1h-2zM3 6h3v1h-3z" fill="#c9365b" />
        <path d="M8 7h2v1h-1v1h-1z" fill="#ff6b8b" />
      </svg>
    );
  }
  if (toy === "laser") {
    return (
      <svg viewBox="0 0 10 10" width={size} height={size} shapeRendering="crispEdges" aria-hidden="true" className="cat-laser-dart select-none">
        <path d="M3 3h4v4h-4z" fill="#ff2e4c" opacity="0.35" />
        <path d="M4 4h2v2h-2z" fill="#ff1e3c" />
        <path d="M4 4h1v1h-1z" fill="#ffffff" />
      </svg>
    );
  }
  if (toy === "mouse") {
    return (
      <svg viewBox="0 0 10 10" width={size} height={size} shapeRendering="crispEdges" aria-hidden="true" className="cat-toy-bounce select-none">
        <path d="M2 4h1v-1h1v1h3v1h1v2h-6v-1h-1v-1h1z" fill="#13162b" />
        <path d="M2 5h5v2h-5z" fill="#b7c0d0" />
        <path d="M3 4h1v1h-1z" fill="#ff9eb5" />
        <path d="M2 5h1v1h-1z" fill="#13162b" />
        <path d="M8 5h1v1h1v1h-1v-1h-1z" fill="#ff9eb5" />
      </svg>
    );
  }
  if (toy === "fish") {
    return (
      <svg viewBox="0 0 10 10" width={size} height={size} shapeRendering="crispEdges" aria-hidden="true" className="cat-toy-bounce select-none">
        <path d="M2 3h4v1h1v-1h2v4h-2v-1h-1v1h-4v-1h-1v-2h1z" fill="#13162b" />
        <path d="M2 4h4v2h-4zM7 4h1v2h-1z" fill="#5cc2f2" />
        <path d="M4 4h1v2h-1z" fill="#0085ca" />
        <path d="M3 4h1v1h-1z" fill="#ffffff" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 10 10" width={size} height={size} shapeRendering="crispEdges" aria-hidden="true" className="pxl-bob select-none">
      <path d="M1 3h8v6h-8z" fill="#13162b" />
      <path d="M2 4h6v4h-6z" fill="#d9a86c" />
      <path d="M2 4h6v1h-6z" fill="#f0c892" />
      <path d="M4 4h2v2h-2z" fill="#a8763e" />
    </svg>
  );
}
