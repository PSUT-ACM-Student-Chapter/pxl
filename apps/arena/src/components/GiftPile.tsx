"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Gift } from "@/lib/gifts";
import { CAT_IDS, CATS, pickRandomOutfit, type CatId, type CatOutfit, type CatPose, type CatToyKind } from "@/lib/cats";
import { useCatsPreference } from "./CatCompanions";
import { CatSprite, CatToy } from "@pxl/ui/pets";

// December's gift pile, on its own page (/gifts): every problem the member
// solves this month is a gift box with its code on it. They sit in a heap at
// the bottom of the box; new ones fall in from the top. The browser remembers
// which ones were seen (localStorage), so only new solves fall. While the page
// is open it asks for a Codeforces refresh every 5 minutes.
// When cats are enabled, Luna, Whiskers & Socks leap across the pile, do
// zoomies, chase each other, play with toys, randomly swap outfits, and bat
// gifts so boxes wiggle & scoot.

const REFRESH_MS = 5 * 60_000;

// Ribbon colors, picked per gift: [ribbon, its shade].
const RIBBONS: [string, string][] = [
  ["#b01020", "#7f0d18"],
  ["#1f8a4c", "#14603a"],
  ["#1f6fd1", "#154b8f"],
  ["#e2a514", "#a2730a"],
  ["#7a4bc4", "#55338a"],
  ["#e0457b", "#a52f58"],
  ["#139c9c", "#0c6b6b"],
];

const PILE_CAT_OUTFITS: Record<CatId, CatOutfit> = {
  luna: "scarf",
  whiskers: "beanie",
  socks: "bowtie",
  mocha: "crown",
  nova: "halo",
};

const PILE_TOYS: Record<CatId, CatToyKind> = {
  luna: "yarn",
  whiskers: "laser",
  socks: "fish",
  mocha: "mouse",
  nova: "yarn",
};

interface GiftNudge {
  dx: number;
  dy: number;
  rot: number;
}

interface PileCat {
  id: CatId;
  outfit?: CatOutfit;
  x: number;
  y: number;
  startX: number;
  startY: number;
  targetIdx: number;
  targetX: number;
  targetY: number;
  /** 0..1 progress for parabolic jump arc between gift boxes. */
  hopProgress: number;
  dir: 1 | -1;
  mode: "walk" | "zoomies" | "play" | "toy" | "nap";
  toy: CatToyKind;
  walkFrame: 0 | 1;
  /** Timestamp (ms) when current phase ends. */
  until: number;
  /** Timestamp (ms) for next paw bat while playing. */
  nextBatAt: number;
  pettedUntil: number;
  bubbleUntil: number;
  bubble: string | null;
}

function hash(s: string) {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0;
  return Math.abs(h);
}

/**
 * Where each gift sits: rows from the bottom, the middle filling first. Every
 * other row is shifted half a box (like bricks) and holds one gift fewer, so
 * nothing sticks out on the right.
 */
function layout(n: number, width: number) {
  const w = width >= 900 ? 150 : width >= 520 ? 120 : 96;
  const h = Math.round(w * 0.625);
  const cols = Math.max(1, Math.floor((width - 16) / (w + 6)));
  const left = (width - cols * (w + 6)) / 2;
  const rowH = Math.round(h * 0.86);
  const centerOut = (k: number) => Array.from({ length: k }, (_, i) => i).sort((a, b) => Math.abs(a - (k - 1) / 2) - Math.abs(b - (k - 1) / 2));
  const spots: { x: number; y: number }[] = [];
  for (let row = 0; spots.length < n; row++) {
    const shifted = row % 2 === 1 && cols > 1;
    const order = centerOut(shifted ? cols - 1 : cols);
    for (const col of order) {
      if (spots.length === n) break;
      spots.push({ x: left + col * (w + 6) + (shifted ? (w + 6) / 2 : 0), y: row * rowH });
    }
  }
  const rows = spots.length ? Math.round(spots[spots.length - 1].y / rowH) + 1 : 0;
  return { w, h, height: rows * rowH + h * 0.3, spots };
}

function catPerchFor(spot: { x: number; y: number }, w: number, h: number, catSize: number, spreadOffset = 0) {
  return {
    x: spot.x + (w - catSize) / 2 + spreadOffset,
    y: spot.y + h - 14,
  };
}

export function GiftPile({ initial, month, handle, preview }: { initial: Gift[]; month: string; handle: string; preview: boolean }) {
  const [gifts, setGifts] = useState(initial);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const [width, setWidth] = useState(0);
  const [pileCats, setPileCats] = useState<PileCat[]>([]);
  const [nudges, setNudges] = useState<Record<string, GiftNudge>>({});
  const box = useRef<HTMLDivElement>(null);
  const catsRef = useRef<PileCat[]>([]);
  const nudgeTimersRef = useRef<Map<string, number>>(new Map());
  const reducedTimersRef = useRef<Map<CatId, number>>(new Map());
  const { hydrated, enabled: catsEnabled } = useCatsPreference();

  // Which gifts are new since this browser last looked: those fall.
  const remember = useCallback(
    (list: Gift[]) => {
      const key = `pxl-gifts-seen:${month}`;
      let seen: string[] | null = null;
      try {
        seen = JSON.parse(localStorage.getItem(key) ?? "[]");
        localStorage.setItem(key, JSON.stringify(list.map((g) => g.key)));
      } catch {
        // No storage: nothing falls (it would replay every visit).
      }
      const known = new Set(seen ?? list.map((g) => g.key));
      setFresh(new Set(list.filter((g) => !known.has(g.key)).map((g) => g.key)));
    },
    [month],
  );

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    ro.observe(el);
    const first = window.setTimeout(() => remember(initial), 0);
    const tick = async () => {
      if (document.visibilityState !== "visible") return;
      await fetch(`/api/refresh/${encodeURIComponent(handle)}`, { method: "POST" }).catch(() => {});
      try {
        const data = (await (await fetch(`/api/gifts${preview ? "?preview=1" : ""}`, { cache: "no-store" })).json()) as { active: boolean; gifts: Gift[] };
        if (data.active) {
          setGifts(data.gifts);
          remember(data.gifts);
        }
      } catch {
        // Offline: try again next time.
      }
    };
    const timer = window.setInterval(tick, REFRESH_MS);
    return () => {
      ro.disconnect();
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [initial, handle, preview, remember]);

  const pile = useMemo(() => (width ? layout(gifts.length, width) : null), [gifts.length, width]);
  const reduced = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  // New gifts fall one after another, 0.7 s apart (faster when there are many: at most ~8 s in all).
  const queue = gifts.filter((g) => fresh.has(g.key)).map((g) => g.key);
  const step = Math.min(0.7, 8 / Math.max(1, queue.length));
  const height = Math.max(380, (pile?.height ?? 0) + 185);
  const catSize = width >= 768 ? 74 : width >= 520 ? 64 : 50;

  /** Physically bat/wiggle a gift box so it scoots, hops, and tilts! */
  const batGift = useCallback((giftKey: string, dir: 1 | -1, big = false) => {
    const mag = big ? 1.45 : 1;
    const dx = Math.round(dir * (9 + Math.random() * 8) * mag);
    const dy = Math.round((5 + Math.random() * 6) * mag);
    const rot = Math.round(dir * (6 + Math.random() * 7) * mag);

    setNudges((prev) => ({ ...prev, [giftKey]: { dx, dy, rot } }));

    const prevTimer = nudgeTimersRef.current.get(giftKey);
    if (prevTimer) window.clearTimeout(prevTimer);

    const t = window.setTimeout(() => {
      setNudges((prev) => {
        const cur = prev[giftKey];
        if (!cur) return prev;
        return { ...prev, [giftKey]: { dx: Math.round(dx * 0.35), dy: 0, rot: Math.round(rot * 0.25) } };
      });
      const t2 = window.setTimeout(() => {
        setNudges((prev) => {
          if (!prev[giftKey]) return prev;
          const next = { ...prev };
          delete next[giftKey];
          return next;
        });
        nudgeTimersRef.current.delete(giftKey);
      }, 1400);
      nudgeTimersRef.current.set(giftKey, t2);
    }, 340);
    nudgeTimersRef.current.set(giftKey, t);
  }, []);

  useEffect(() => {
    const timers = nudgeTimersRef.current;
    const reducedTimers = reducedTimersRef.current;
    return () => {
      for (const t of timers.values()) window.clearTimeout(t);
      timers.clear();
      for (const t of reducedTimers.values()) window.clearTimeout(t);
      reducedTimers.clear();
    };
  }, []);

  /** Under reduced-motion, expire petted/bubble state via a cleaned-up timer since rAF is paused. */
  const scheduleReducedClear = useCallback((catId: CatId, delayMs: number) => {
    const prev = reducedTimersRef.current.get(catId);
    if (prev) window.clearTimeout(prev);
    const t = window.setTimeout(() => {
      reducedTimersRef.current.delete(catId);
      const next = catsRef.current.map((c) => (c.id === catId ? { ...c, pettedUntil: 0, bubbleUntil: 0, bubble: null } : c));
      catsRef.current = next;
      setPileCats(next);
    }, delayMs);
    reducedTimersRef.current.set(catId, t);
  }, []);

  // Animate Luna, Whiskers & Socks leaping, doing zoomies, chasing each other, and playing with toys & gifts!
  useEffect(() => {
    if (!hydrated || !catsEnabled || !pile || gifts.length === 0) {
      catsRef.current = [];
      const t = window.setTimeout(() => setPileCats([]), 0);
      return () => window.clearTimeout(t);
    }

    const now0 = performance.now();
    const initialCats: PileCat[] = CAT_IDS.map((id, idx) => {
      const targetIdx = idx % gifts.length;
      const spread = gifts.length < CAT_IDS.length ? (idx - 1) * Math.round(catSize * 0.45) : 0;
      const perch = catPerchFor(pile.spots[targetIdx], pile.w, pile.h, catSize, spread);
      return {
        id,
        outfit: PILE_CAT_OUTFITS[id],
        x: perch.x,
        y: perch.y,
        startX: perch.x,
        startY: perch.y,
        targetIdx,
        targetX: perch.x,
        targetY: perch.y,
        hopProgress: 1,
        dir: idx % 2 === 0 ? 1 : -1,
        mode: reduced ? "nap" : idx === 0 ? "toy" : "play",
        toy: PILE_TOYS[id],
        walkFrame: 0,
        until: now0 + 2200 + idx * 1300,
        nextBatAt: now0 + 600 + idx * 700,
        pettedUntil: 0,
        bubbleUntil: 0,
        bubble: null,
      };
    });

    catsRef.current = initialCats;
    const initTimer = window.setTimeout(() => setPileCats(initialCats), 0);

    if (reduced) {
      return () => window.clearTimeout(initTimer);
    }

    let raf = 0;
    let prev = performance.now();
    let strideAcc = 0;

    const pickNextGift = (excludeIdx: number) => {
      if (gifts.length <= 1) return 0;
      let idx = Math.floor(Math.random() * gifts.length);
      if (idx === excludeIdx) idx = (idx + 1) % gifts.length;
      return idx;
    };

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - prev) / 1000);
      prev = now;
      strideAcc += dt;
      const flipStride = strideAcc >= 0.16;
      if (flipStride) strideAcc = 0;

      const snapshot = catsRef.current;
      let dirty = false;

      const updated = snapshot.map((c, idx) => {
        let next = c;
        const ensureClone = () => {
          if (next === c) {
            next = { ...c };
            dirty = true;
          }
          return next;
        };

        if (c.pettedUntil && now > c.pettedUntil) {
          ensureClone().pettedUntil = 0;
        }
        if (c.bubbleUntil && now > c.bubbleUntil) {
          const n = ensureClone();
          n.bubbleUntil = 0;
          n.bubble = null;
        }

        if (next.mode === "walk" || next.mode === "zoomies") {
          const n = ensureClone();
          const speed = n.mode === "zoomies" ? 210 : 108;
          const totalDist = Math.max(1, Math.hypot(n.targetX - n.startX, n.targetY - n.startY));
          const stepDist = speed * dt;
          n.hopProgress = Math.min(1, n.hopProgress + stepDist / totalDist);
          const dx = n.targetX - n.startX;
          if (Math.abs(dx) > 2) n.dir = dx >= 0 ? 1 : -1;
          if (flipStride) n.walkFrame = n.walkFrame === 0 ? 1 : 0;

          if (n.hopProgress >= 1) {
            n.x = n.targetX;
            n.y = n.targetY;
            const g = gifts[n.targetIdx];
            if (g) batGift(g.key, n.dir, n.mode === "zoomies");

            const roll = Math.random();
            if (roll < 0.14) {
              n.mode = "nap";
              n.until = now + 2800 + Math.random() * 1800;
            } else if (roll < 0.56) {
              n.mode = "toy";
              n.until = now + 2600 + Math.random() * 2000;
              n.nextBatAt = now + 350;
            } else {
              n.mode = "play";
              n.until = now + 2500 + Math.random() * 2000;
              n.nextBatAt = now + 260;
            }
          } else {
            // Smooth parabolic jump arc between gift boxes!
            const arcHeight = Math.min(44, Math.max(16, totalDist * 0.18));
            const arc = Math.sin(n.hopProgress * Math.PI) * arcHeight;
            n.x = n.startX + (n.targetX - n.startX) * n.hopProgress;
            n.y = n.startY + (n.targetY - n.startY) * n.hopProgress + arc;
          }
          return n;
        }

        // Play / toy mode: bat the gift box periodically so it visibly moves!
        if ((next.mode === "play" || next.mode === "toy") && now >= next.nextBatAt) {
          const n = ensureClone();
          const g = gifts[n.targetIdx];
          if (g) {
            const batDir: 1 | -1 = Math.random() < 0.5 ? 1 : -1;
            n.dir = batDir;
            batGift(g.key, batDir);
          }
          n.nextBatAt = now + 1000 + Math.random() * 700;
        }

        // Time to leap to a new gift, burst into zoomies, or chase a friend!
        if (now >= next.until) {
          const n = ensureClone();
          const roll = Math.random();
          let nextIdx = pickNextGift(n.targetIdx);
          let zoomies = false;
          let bubble: string | null = null;

          if (roll < 0.28 && snapshot.length > 1) {
            // Playfully chase another cat!
            const other = snapshot.find((o) => o.id !== n.id && o.targetIdx !== n.targetIdx);
            if (other) {
              nextIdx = other.targetIdx;
              zoomies = true;
              bubble = `${CATS[n.id].name} chases ${CATS[other.id].name}!`;
              n.bubbleUntil = now + 1700;
            }
          } else if (roll < 0.55) {
            // Sudden zoomies across the pile!
            zoomies = true;
            bubble = `💨 ${CATS[n.id].name} zoomies!`;
            n.bubbleUntil = now + 1500;
          }

          const spread = gifts.length < CAT_IDS.length ? (idx - 1) * Math.round(catSize * 0.45) : 0;
          const perch = catPerchFor(pile.spots[nextIdx], pile.w, pile.h, catSize, spread);
          n.startX = n.x;
          n.startY = n.y;
          n.targetIdx = nextIdx;
          n.targetX = perch.x;
          n.targetY = perch.y;
          n.hopProgress = 0;
          n.mode = zoomies ? "zoomies" : "walk";
          n.bubble = bubble;
          if (Math.random() < 0.38) n.outfit = pickRandomOutfit(0.8);
          return n;
        }

        return next;
      });

      if (dirty) {
        catsRef.current = updated;
        setPileCats(updated);
      }
      raf = window.requestAnimationFrame(tick);
    };

    raf = window.requestAnimationFrame(tick);
    return () => {
      window.clearTimeout(initTimer);
      window.cancelAnimationFrame(raf);
    };
  }, [batGift, catSize, catsEnabled, gifts, hydrated, pile, reduced]);

  /** Clicking a cat pets them & makes them give their gift an excited pounce! */
  const handlePetPileCat = useCallback(
    (catId: CatId) => {
      const now = performance.now();
      const updated = catsRef.current.map((c) => {
        if (c.id !== catId) return c;
        const g = gifts[c.targetIdx];
        if (g) batGift(g.key, c.dir, true);
        const code = g ? g.key.replace("-", "") : "this gift";
        return {
          ...c,
          mode: (reduced ? "nap" : "play") as PileCat["mode"],
          pettedUntil: now + 2200,
          bubbleUntil: now + 2200,
          until: Math.max(c.until, now + 3200),
          bubble: `♥ ${CATS[catId].name} batted ${code}!`,
        };
      });
      catsRef.current = updated;
      setPileCats(updated);
      if (reduced) scheduleReducedClear(catId, 2200);
    },
    [batGift, gifts, reduced, scheduleReducedClear],
  );

  /** Clicking any gift calls the nearest cat over to play with it! */
  const handlePokeGift = useCallback(
    (idx: number) => {
      if (!pile || !catsEnabled || catsRef.current.length === 0) return;
      const g = gifts[idx];
      if (!g) return;
      const dir: 1 | -1 = idx % 2 === 0 ? 1 : -1;
      batGift(g.key, dir, true);
      const perch = catPerchFor(pile.spots[idx], pile.w, pile.h, catSize);

      let bestIdx = 0;
      let bestDist = Infinity;
      catsRef.current.forEach((c, i) => {
        const d = Math.hypot(c.x - perch.x, c.y - perch.y);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      });

      const now = performance.now();
      const chosenId = catsRef.current[bestIdx]?.id;
      const updated = catsRef.current.map((c, i) =>
        i === bestIdx
          ? {
              ...c,
              x: reduced ? perch.x : c.x,
              y: reduced ? perch.y : c.y,
              startX: reduced ? perch.x : c.x,
              startY: reduced ? perch.y : c.y,
              targetIdx: idx,
              targetX: perch.x,
              targetY: perch.y,
              hopProgress: reduced ? 1 : 0,
              mode: (reduced ? "nap" : "zoomies") as PileCat["mode"],
              until: now + 4000,
              bubble: `💨 ${CATS[c.id].name} leaps over!`,
              bubbleUntil: now + 1800,
            }
          : c,
      );
      catsRef.current = updated;
      setPileCats(updated);
      if (reduced && chosenId) scheduleReducedClear(chosenId, 1800);
    },
    [batGift, catSize, catsEnabled, gifts, pile, reduced, scheduleReducedClear],
  );

  return (
    <div ref={box} className="gift-pile relative w-full overflow-hidden" style={{ height }} aria-label={`${gifts.length} gifts`} role="region">
      <style>{`
.gift-pile .gift{position:absolute;bottom:0}
.gift-pile .gift-body{width:100%;height:100%;transition:transform 320ms cubic-bezier(.22,1.4,.36,1);will-change:transform}
.gift-pile svg{display:block;overflow:visible}
@keyframes gift-drop{0%{transform:translate(0,calc(var(--fall) * -1)) rotate(var(--r))}80%{transform:translate(0,4px) rotate(calc(var(--r) * -1))}90%{transform:translate(0,-6px) rotate(var(--r))}100%{transform:translate(0,0) rotate(var(--r))}}
@media (prefers-reduced-motion:reduce){.gift-pile .gift-body{transition:none}}
`}</style>
      {pile &&
        gifts.map((g, i) => {
          const spot = pile.spots[i];
          const tilt = (hash(g.name) % 7) - 3;
          const falls = fresh.has(g.key) && !reduced;
          const nudge = nudges[g.key];
          const style = {
            left: spot.x,
            bottom: spot.y + 8,
            width: pile.w,
            height: pile.h,
            "--r": `${tilt}deg`,
            "--fall": `${height}px`,
            transform: `rotate(${tilt}deg)`,
            animation: falls ? `gift-drop 1.6s cubic-bezier(.3,.6,.4,1) ${(queue.indexOf(g.key) * step).toFixed(2)}s both` : undefined,
          } as React.CSSProperties;
          const bodyStyle: React.CSSProperties | undefined = nudge
            ? { transform: `translate(${nudge.dx}px, ${-nudge.dy}px) rotate(${nudge.rot}deg)` }
            : undefined;
          return (
            <div
              key={g.key}
              className={`gift ${catsEnabled ? "cursor-pointer" : ""}`}
              style={style}
              title={catsEnabled ? `${g.key.replace("-", "")} · ${g.name} (click to call a kitty!)` : `${g.key.replace("-", "")} · ${g.name}`}
              onClick={catsEnabled ? () => handlePokeGift(i) : undefined}
            >
              <div className="gift-body" style={bodyStyle}>
                <GiftBox code={g.key.replace("-", "")} ribbon={RIBBONS[hash(g.key) % RIBBONS.length]} flip={hash(g.key) % 2 === 1} />
              </div>
            </div>
          );
        })}

      {/* Luna, Whiskers & Socks leaping, chasing, playing with toys & batting gifts across the pile! */}
      {pile &&
        catsEnabled &&
        pileCats.map((c) => {
          const isPetted = c.pettedUntil > 0;
          const isMoving = c.mode === "walk" || c.mode === "zoomies";
          const pose: CatPose = isPetted
            ? "happy"
            : isMoving
              ? c.walkFrame === 0
                ? "walk1"
                : "walk2"
              : c.mode === "nap"
                ? "sleep"
                : "play";
          const nearLeft = c.x < 60;
          const nearRight = width > 0 && c.x + catSize > width - 60;
          const bubbleAlign = nearLeft ? "left-0" : nearRight ? "right-0" : "left-1/2 -translate-x-1/2";
          return (
            <div
              key={c.id}
              style={{
                left: 0,
                bottom: 0,
                width: catSize,
                transform: `translate3d(${Math.round(c.x)}px, ${-Math.round(c.y)}px, 0)`,
              }}
              className="pointer-events-none absolute z-10 flex flex-col items-center will-change-transform"
            >
              {c.bubble && (
                <span
                  className={`pointer-events-none absolute bottom-full mb-1 whitespace-nowrap border-2 border-line bg-panel px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink shadow-[2px_2px_0_0_var(--color-shadow)] ${bubbleAlign}`}
                >
                  {c.bubble}
                </span>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handlePetPileCat(c.id);
                }}
                className={`pointer-events-auto inline-flex cursor-pointer items-end gap-0.5 focus-visible:outline-2 focus-visible:outline-amber ${
                  pose === "play" ? "cat-play-hop" : ""
                }`}
                aria-label={`Pet ${CATS[c.id].name} playing in the gift pile`}
                title={`Click to pet ${CATS[c.id].name}!`}
              >
                <CatSprite
                  cat={c.id}
                  pose={pose}
                  outfit={c.outfit}
                  size={catSize}
                  flip={c.dir === -1}
                  decorative
                />
                {c.mode === "toy" && (
                  <span className="mb-0.5">
                    <CatToy toy={c.toy} size={24} />
                  </span>
                )}
              </button>
            </div>
          );
        })}
    </div>
  );
}

/**
 * One gift, after the sketch: a black-outlined box, a puffy bow on top with
 * white highlights, ribbon tails draped over the corners, and the problem
 * code handwritten inside. `flip` mirrors the bow and tails for variety.
 */
const GiftBox = memo(function GiftBox({ code, ribbon: [main, shade], flip }: { code: string; ribbon: [string, string]; flip: boolean }) {
  const ribbon = { fill: main, stroke: shade, strokeWidth: 2.5, strokeLinejoin: "round" as const };
  const shine = { fill: "none", stroke: "#f2f2f2", strokeWidth: 2.2, strokeLinecap: "round" as const };
  return (
    <svg viewBox="0 0 200 125" width="100%" height="100%">
      <rect x="18" y="44" width="164" height="76" rx="2" fill="var(--color-surface)" stroke="var(--color-ink)" strokeWidth="5" />
      <text
        x="100"
        y="98"
        textAnchor="middle"
        fill="var(--color-ink)"
        fontFamily="var(--font-hand), 'Comic Sans MS', cursive"
        fontSize={code.length > 5 ? 34 : 40}
        textLength={code.length > 5 ? 128 : undefined}
        lengthAdjust="spacingAndGlyphs"
      >
        {code}
      </text>
      <g transform={flip ? "translate(200 0) scale(-1 1)" : undefined}>
        {/* The long tail over the left corner, hanging down the side. */}
        <path {...ribbon} d="M44,40 C34,38 24,40 18,48 C14,56 13,70 14,96 L16,108 L22,96 L28,104 L30,92 C29,74 28,60 31,52 C34,46 40,44 46,43 Z" />
        <path {...shine} d="M20,58 L19,68 M26,98 L29,103" />
        {/* The short flap over the right corner. */}
        <path {...ribbon} d="M168,42 C175,40 181,42 184,46 L190,58 C189,64 186,66 183,64 C177,58 172,52 168,46 Z" />
        <path {...shine} d="M178,48 L181,55" />
        {/* The bow: two puffy loops and a knot, sitting on the lid. */}
        <path {...ribbon} d="M96,44 C86,38 72,22 62,20 C52,20 46,30 48,44 C50,54 62,58 78,56 C86,55 92,50 96,44 Z" />
        <path {...ribbon} d="M104,44 C114,38 128,20 140,20 C150,22 154,32 152,44 C150,54 138,58 122,56 C114,55 108,50 104,44 Z" />
        <path d="M60,26 C66,36 78,46 90,48 C78,42 68,34 62,24 Z M140,26 C134,36 122,46 110,48 C122,42 132,34 138,24 Z" fill={shade} opacity="0.55" />
        <ellipse cx="100" cy="46" rx="9" ry="8" {...ribbon} />
        <path {...shine} d="M55,30 L53,38 M56,50 C62,54 68,54 72,52 M140,28 C136,34 132,38 126,42 M126,52 C132,52 138,50 142,46 M99,42 L98,46" />
      </g>
    </svg>
  );
});
