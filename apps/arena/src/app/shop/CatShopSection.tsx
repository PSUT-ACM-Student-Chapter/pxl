"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CatSprite } from "@/components/CatSprite";
import { Window } from "@/components/Window";
import {
  ALL_CAT_IDS,
  CATS,
  CATS_WARDROBE_EVENT,
  CATS_WARDROBE_KEY,
  type CatId,
  type CatOutfit,
} from "@/lib/cats";
import {
  CAT_TREATS,
  CAT_UNLOCKS,
  formatOutfitChoiceLabel,
  resolveWardrobeOutfit,
  unlockedCatsFromOwned,
  unlockedOutfitsFromOwned,
  type WardrobeChoice,
} from "@/lib/cat-shop";
import { RARITY } from "@/lib/shop-catalog";
import { assignCatOutfitAction, buyCatUnlockAction, feedCatAction } from "./actions";

const DEFAULT_PREVIEW_OUTFIT: Record<CatId, CatOutfit> = {
  luna: "shades",
  whiskers: "beanie",
  socks: "bowtie",
  mocha: "crown",
  nova: "halo",
};

function syncWardrobeToBrowser(wardrobe: Record<string, string>, unlockedCats: CatId[]) {
  try {
    localStorage.setItem(CATS_WARDROBE_KEY, JSON.stringify({ wardrobe, unlockedCats }));
    window.dispatchEvent(new Event(CATS_WARDROBE_EVENT));
  } catch {
    // Ignore storage errors in private mode.
  }
}

export function CatShopSection({
  balance,
  ownedIds,
  initialWardrobe,
  feedingStats,
  writable = true,
}: {
  balance: number;
  ownedIds: string[];
  initialWardrobe: Record<string, string>;
  feedingStats: Record<string, { count: number; lastFedAt: string | null }>;
  writable?: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [wardrobe, setWardrobe] = useState<Record<string, string>>(initialWardrobe);
  const [selectedTreat, setSelectedTreat] = useState<string>(CAT_TREATS[0].id);
  const [happyCat, setHappyCat] = useState<CatId | null>(null);
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const owned = useMemo(() => new Set(ownedIds), [ownedIds]);
  const unlockedCats = useMemo(() => unlockedCatsFromOwned(ownedIds), [ownedIds]);
  const unlockedOutfits = useMemo(() => unlockedOutfitsFromOwned(ownedIds), [ownedIds]);
  const wardrobeChoices: WardrobeChoice[] = useMemo(() => ["random", "none", ...unlockedOutfits], [unlockedOutfits]);

  useEffect(() => {
    syncWardrobeToBrowser(wardrobe, unlockedCats);
  }, [unlockedCats, wardrobe]);

  const handleAssignOutfit = (catId: CatId, choice: string) => {
    if (!writable) return;
    const prevChoice = wardrobe[catId];
    setWardrobe((prev) => ({ ...prev, [catId]: choice }));
    setNotice(null);
    startTransition(async () => {
      const res = await assignCatOutfitAction(catId, choice);
      if (res.ok) {
        setNotice({ kind: "ok", text: res.message });
        setHappyCat(catId);
        router.refresh();
      } else {
        setWardrobe((prev) => {
          const next = { ...prev };
          if (prevChoice === undefined) delete next[catId];
          else next[catId] = prevChoice;
          return next;
        });
        setNotice({ kind: "err", text: res.error });
      }
    });
  };

  const handleFeed = (catId: CatId) => {
    if (!writable) return;
    setNotice(null);
    startTransition(async () => {
      const res = await feedCatAction(catId, selectedTreat);
      if (res.ok) {
        setNotice({ kind: "ok", text: res.message });
        setHappyCat(catId);
        router.refresh();
      } else {
        setNotice({ kind: "err", text: res.error });
      }
    });
  };

  const handleBuyUnlock = (itemId: string) => {
    if (!writable) return;
    setNotice(null);
    startTransition(async () => {
      const res = await buyCatUnlockAction(itemId);
      if (res.ok) {
        setNotice({ kind: "ok", text: res.message });
        router.refresh();
      } else {
        setNotice({ kind: "err", text: res.error });
      }
    });
  };

  const activeTreat = CAT_TREATS.find((t) => t.id === selectedTreat) ?? CAT_TREATS[0];
  const outfitAndToyUnlocks = CAT_UNLOCKS.filter((u) => u.kind !== "cat");
  const rareCatUnlocks = CAT_UNLOCKS.filter((u) => u.kind === "cat");

  return (
    <Window title="PAWS & TREATS · CAT SHOP & PERSONAL WARDROBE">
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-line/15 pb-3">
          <div>
            <p className="font-term text-lg text-ink">
              Feed your cats treats, unlock rare outfits &amp; toys, assign each kitty&apos;s personal look, or adopt ultra-rare legendary cats using your <strong>GP</strong>!
            </p>
            <p className="font-mono text-xs text-ink/65">
              Spendable GP: <strong>{balance.toLocaleString()} GP</strong> · Spending GP never lowers your scoreboard rank.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="cat-treat-select" className="font-pixel text-[8px] text-ink/75">
              TREAT:
            </label>
            <select
              id="cat-treat-select"
              value={selectedTreat}
              onChange={(e) => setSelectedTreat(e.target.value)}
              className="border-2 border-line bg-surface px-2 py-1 font-mono text-xs text-ink"
            >
              {CAT_TREATS.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.icon} {t.name} ({t.price} GP)
                </option>
              ))}
            </select>
          </div>
        </div>

        {notice && (
          <p
            role="status"
            className={`border-2 border-line px-3 py-2 font-mono text-xs font-semibold ${
              notice.kind === "ok" ? "bg-phosphor/30 text-ink" : "bg-signal/15 text-signal"
            }`}
          >
            {notice.kind === "ok" ? "🐾 " : "⚠ "}
            {notice.text}
          </p>
        )}

        {/* 1. Personal Cat Crew & Wardrobe */}
        <section className="space-y-2.5">
          <h2 className="font-pixel text-[10px] tracking-wide text-title">YOUR CAT CREW &amp; WARDROBE</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {ALL_CAT_IDS.map((id) => {
              const cat = CATS[id];
              const isUnlocked = unlockedCats.includes(id);
              const resolved = resolveWardrobeOutfit(wardrobe, id);
              const currentChoice: WardrobeChoice =
                resolved.mode === "fixed" ? resolved.outfit : resolved.mode === "none" ? "none" : "random";
              const displayOutfit: CatOutfit | undefined =
                resolved.mode === "fixed"
                  ? resolved.outfit
                  : resolved.mode === "none"
                    ? undefined
                    : DEFAULT_PREVIEW_OUTFIT[id];
              const stats = feedingStats[id];
              const unlockItem = rareCatUnlocks.find((u) => u.catId === id);

              return (
                <div
                  key={id}
                  className={`flex flex-col justify-between gap-3 border-2 border-line p-3 ${
                    isUnlocked ? "bg-surface" : "border-dashed bg-panel/60"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-3">
                      <div className={isUnlocked ? "" : "opacity-80"}>
                        <CatSprite
                          cat={id}
                          pose={happyCat === id ? "happy" : isUnlocked ? "sit" : "sleep"}
                          outfit={displayOutfit}
                          size={66}
                          decorative
                        />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-pixel text-[10px]" style={{ color: cat.accent }}>
                            {cat.name.toUpperCase()}
                          </span>
                          {cat.rare && (
                            <span className="border border-line bg-amber px-1 py-0.5 font-pixel text-[7px] text-ink">
                              LEGENDARY
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 font-mono text-[11px] text-ink/70">{cat.tagline}</p>
                        {isUnlocked && (
                          <p className="mt-1 font-mono text-[10px] text-ink/60">
                            🐟 Fed {stats?.count ?? 0} {(stats?.count ?? 0) === 1 ? "time" : "times"}
                          </p>
                        )}
                      </div>
                    </div>
                  </div>

                  {isUnlocked ? (
                    <div className="space-y-2 border-t border-line/15 pt-2">
                      <div className="flex items-center gap-2">
                        <label htmlFor={`wardrobe-${id}`} className="font-mono text-[10px] font-semibold text-ink/75">
                          Outfit:
                        </label>
                        <select
                          id={`wardrobe-${id}`}
                          value={currentChoice}
                          disabled={pending || !writable}
                          title={!writable ? "Shop is read-only" : undefined}
                          onChange={(e) => handleAssignOutfit(id, e.target.value)}
                          className="min-w-0 flex-1 border border-line/50 bg-panel px-1.5 py-1 font-mono text-[11px] text-ink disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          {wardrobeChoices.map((choice) => (
                            <option key={choice} value={choice}>
                              {formatOutfitChoiceLabel(choice)}
                            </option>
                          ))}
                        </select>
                      </div>
                      <button
                        type="button"
                        disabled={pending || !writable || balance < activeTreat.price}
                        title={!writable ? "Shop is read-only" : undefined}
                        onClick={() => handleFeed(id)}
                        className={`btn btn-ghost w-full justify-center text-xs disabled:opacity-50 ${!writable ? "!cursor-not-allowed" : ""}`}
                      >
                        {activeTreat.icon} Feed {activeTreat.name} · {activeTreat.price} GP
                      </button>
                    </div>
                  ) : (
                    unlockItem && (
                      <div className="space-y-2 border-t border-line/15 pt-2">
                        <p className="font-mono text-[11px] text-ink/70">{unlockItem.description}</p>
                        <button
                          type="button"
                          disabled={pending || !writable || balance < unlockItem.price}
                          title={!writable ? "Shop is read-only" : undefined}
                          onClick={() => handleBuyUnlock(unlockItem.id)}
                          className={`btn btn-primary w-full justify-center text-xs disabled:opacity-50 ${!writable ? "!cursor-not-allowed" : ""}`}
                        >
                          {unlockItem.icon} ADOPT {cat.name.toUpperCase()} · {unlockItem.price.toLocaleString()} GP
                        </button>
                      </div>
                    )
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* 2. Unlockable Cat Outfits & Toys */}
        <section className="space-y-2.5">
          <h2 className="font-pixel text-[10px] tracking-wide text-title">CAT OUTFITS &amp; TOYS</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {outfitAndToyUnlocks.map((item) => {
              const isOwned = owned.has(item.id);
              const rarity = RARITY[item.rarity];
              return (
                <div key={item.id} className="flex flex-col justify-between gap-2.5 border-2 border-line bg-surface p-3">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-bold text-ink">
                        {item.icon} {item.name}
                      </span>
                      <span className={`border border-line px-1.5 py-0.5 font-pixel text-[7px] ${rarity.tone}`}>
                        {rarity.label}
                      </span>
                    </div>
                    <p className="font-mono text-[11px] text-ink/70">{item.description}</p>
                    {item.outfitId && (
                      <div className="pt-1">
                        <CatSprite cat="luna" pose="sit" outfit={item.outfitId} size={46} decorative />
                      </div>
                    )}
                  </div>
                  {isOwned ? (
                    <span className="inline-block border-2 border-line bg-phosphor/35 px-2 py-1 text-center font-pixel text-[8px] text-ink">
                      ✓ OWNED {item.kind === "outfit" ? "· ASSIGN ABOVE" : ""}
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={pending || !writable || balance < item.price}
                      title={!writable ? "Shop is read-only" : undefined}
                      onClick={() => handleBuyUnlock(item.id)}
                      className={`btn btn-primary w-full justify-center text-xs disabled:opacity-50 ${!writable ? "!cursor-not-allowed" : ""}`}
                    >
                      BUY · {item.price.toLocaleString()} GP
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </Window>
  );
}
