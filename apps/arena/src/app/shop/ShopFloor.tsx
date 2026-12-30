"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Avatar } from "@/components/Avatar";
import { Backdrop } from "@/components/Backdrop";
import { Handle, TitleChip } from "@/components/Handle";
import { captureArenaEvent } from "@/components/PostHogAnalytics";
import { Pxl } from "@pxl/ui/pxl";
import { triggerSolveCelebration } from "@/components/SolveCelebration";
import { Window } from "@pxl/ui/window";
import type { CatalogItem, WalletSummary } from "@/lib/shop";
import {
  type Equipped,
  equippedItem,
  eventLabel,
  FEATURED_OFF,
  GOALS,
  type GoalKind,
  GP_BONUS_RATES,
  MYSTERY_PITY_THRESHOLD,
  nameStyle,
  PACKAGE_PRICE,
  packageOdds,
  packagePool,
  RARITY,
  type Rarity,
  type ShopItem,
  type Slot,
  SLOTS,
} from "@/lib/shop-catalog";
import { buyItem, equipItem, openPackageAction, pinShopItemAction, type PackageResult, type ShopResult } from "./actions";

// The shop floor: multi-source GP wallet + live Player Card & Leaderboard Row
// previews on top, Weekly Drop banner, Mystery Package with fair Rare+ pity,
// and categorized items with PSUT ownership rarity & 1-item dream goal pinning.

type Tab = "featured" | Slot | "owned";

const FOCUS_RING = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber";

function formatDropCountdown(msLeft: number) {
  const totalMinutes = Math.max(0, Math.floor(msLeft / 60_000));
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  if (days > 0) return `${days}d ${hours}h left`;
  if (hours > 0) return `${hours}h ${totalMinutes % 60}m left`;
  return `${Math.max(1, totalMinutes)}m left`;
}

function formatOwnershipStat(pct: number | undefined): string {
  if (!pct || pct <= 0) return "Be the first at PSUT";
  if (pct < 1) return "Owned by <1% of PSUT";
  return `Owned by ${pct >= 10 ? Math.round(pct) : pct.toFixed(1)}% of PSUT`;
}

function pluralSolves(n: number) {
  return `${n} solve${n === 1 ? "" : "s"}`;
}

export function ShopFloor({
  handle,
  rating,
  equipped,
  wallet,
  owned: ownedList,
  progress,
  perGitgud,
  items,
  ownershipPct,
  pinnedItemId: initialPinnedItemId,
  packagePity: initialPity,
  nextDropMs,
  serverNowMs,
  writable = true,
}: {
  handle: string;
  rating: number | null;
  equipped: Equipped;
  wallet: WalletSummary;
  owned: string[];
  progress: Record<GoalKind, number>;
  perGitgud: number;
  items: CatalogItem[];
  ownershipPct: Record<string, number>;
  pinnedItemId: string | null;
  packagePity: number;
  nextDropMs: number;
  serverNowMs: number;
  writable?: boolean;
}) {
  const [tab, setTab] = useState<Tab>("featured");
  const [tryOn, setTryOn] = useState<ShopItem | null>(null);
  const [pinnedId, setPinnedId] = useState<string | null>(initialPinnedItemId);
  const [pity, setPity] = useState<number>(initialPity);
  const [flash, setFlash] = useState<ShopResult | null>(null);
  const [pending, start] = useTransition();
  const owned = useMemo(() => new Set(ownedList), [ownedList]);

  useEffect(() => {
    captureArenaEvent("shop_viewed", {
      balance_gp: wallet.balance,
      owned_count: ownedList.length,
      has_pinned: Boolean(initialPinnedItemId),
    });
    // Track once per Shop page load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // What the preview shows: what you wear, with the item you're trying on swapped in.
  const preview: Equipped = tryOn ? { ...equipped, [tryOn.slot]: tryOn.id } : equipped;
  const shown = items
    .filter((i) => (tab === "featured" ? i.featured : tab === "owned" ? owned.has(i.id) : i.slot === tab))
    .filter((i) => i.onSale || owned.has(i.id) || tab !== "featured")
    // Things you can get first (cheapest first), then holiday items that aren't on sale right now.
    .sort((a, b) => Number(!a.onSale && !owned.has(a.id)) - Number(!b.onSale && !owned.has(b.id)) || a.cost - b.cost);
  const limited = items.filter((i) => i.event && i.onSale);
  const pinnedItem = pinnedId && !owned.has(pinnedId) ? items.find((i) => i.id === pinnedId && i.onSale) ?? null : null;
  const dropCountdown = formatDropCountdown(nextDropMs - serverNowMs);
  const perSolve = Math.max(15, perGitgud);

  const selectTab = (next: Tab) => {
    if (next !== tab) {
      captureArenaEvent("shop_slot_selected", { slot: next });
    }
    setTab(next);
  };

  const act = (fn: () => Promise<ShopResult>) => {
    if (!writable) return;
    start(async () => {
      const res = await fn();
      setFlash(res);
      if (res.ok) setTryOn(null);
    });
  };

  const handleTryOn = (item: ShopItem) => {
    setTryOn(item);
    captureArenaEvent("shop_item_previewed", { item_id: item.id, slot: item.slot, rarity: item.rarity, price: item.price });
    if (item.slot === "celebration") {
      triggerSolveCelebration({ kind: item.effect, label: `${item.name.toUpperCase()} PREVIEW` });
    }
  };

  const handlePin = (itemId: string | null) => {
    if (!writable) return;
    start(async () => {
      const res = await pinShopItemAction(itemId);
      if (res.ok) setPinnedId(itemId);
      setFlash(res);
    });
  };

  const counts = useMemo(() => {
    const c: Partial<Record<Tab, number>> = { owned: owned.size, featured: items.filter((i) => i.featured).length };
    for (const s of SLOTS) c[s.slot] = items.filter((i) => i.slot === s.slot && (i.onSale || owned.has(i.id))).length;
    return c;
  }, [items, owned]);

  const bonusSources = [
    wallet.breakdown.daily > 0 ? `Daily +${wallet.breakdown.daily}` : null,
    wallet.breakdown.hiit > 0 ? `HIIT +${wallet.breakdown.hiit}` : null,
    wallet.breakdown.duels > 0 ? `Duels +${wallet.breakdown.duels}` : null,
    wallet.breakdown.contests > 0 ? `Contests +${wallet.breakdown.contests}` : null,
  ].filter(Boolean);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">PXL SHOP</h1>
          <p className="font-term text-xl text-acm-dark">
            &gt; spend Arena GP on cosmetics, cats &amp; AC celebrations — earned from Gitgud, Daily Gud, HIIT, Duels &amp; Contests.
          </p>
        </div>
        <Link href={`/u/${encodeURIComponent(handle)}`} className="btn btn-ghost">
          ◀ BACK TO PROFILE
        </Link>
      </div>

      {/* Weekly Drop banner */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[2px] border-2 border-line bg-amber/25 px-4 py-2.5 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className="border border-line bg-amber px-1.5 py-0.5 font-pixel text-[8px] text-console">
            ★ WEEKLY DROP · {Math.round(FEATURED_OFF * 100)}% OFF
          </span>
          <span className="font-semibold text-title">3 rotating picks every week</span>
          <span className="text-ink/75">· ends Sun ({dropCountdown})</span>
        </div>
        {tab !== "featured" && (
          <button
            type="button"
            onClick={() => selectTab("featured")}
            className={`cursor-pointer rounded-[2px] px-1.5 py-1 font-semibold text-acm-dark underline hover:text-title ${FOCUS_RING}`}
          >
            See this week&apos;s drop →
          </button>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        {/* Wallet */}
        <Window title="WALLET.DAT">
          <p className="font-pixel text-3xl text-title tabular-nums">
            {wallet.balance.toLocaleString("en")} <span className="text-lg">GP</span>
          </p>
          <p className="mt-1 font-term text-lg text-ink/75">
            earned {wallet.earned.toLocaleString("en")} · spent {wallet.spent.toLocaleString("en")} · gitguds ≈ {perGitgud} GP
          </p>
          <p className="mt-2 text-xs text-ink/80">
            {bonusSources.length > 0 ? (
              <>
                <strong className="text-title">Activity bonuses included:</strong> {bonusSources.join(" · ")} GP
              </>
            ) : (
              <>
                Earn GP everywhere: Daily Gud (+{GP_BONUS_RATES.daily}), HIIT (+{GP_BONUS_RATES.hiit}–{GP_BONUS_RATES.hiit + GP_BONUS_RATES.hiitOnTime} + streak bonuses), Duel wins (+{GP_BONUS_RATES.duelWin}), Contests (+{GP_BONUS_RATES.contest}), and Gitguds.
              </>
            )}
          </p>
          <p className="mt-2 text-xs text-ink/70">
            100% cosmetic — spending or earning activity bonuses never alters leaderboard GP rankings.
          </p>

          {pinnedItem && (
            <div className="mt-3 rounded-[2px] border-2 border-line-soft bg-subtle p-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-title">📌 Pinned goal: {pinnedItem.name}</span>
                {writable && (
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => handlePin(null)}
                    className={`cursor-pointer rounded-[2px] px-1.5 py-1 text-ink/75 underline hover:text-title ${FOCUS_RING}`}
                  >
                    Unpin
                  </button>
                )}
              </div>
              <div className="mt-1.5 h-2 overflow-hidden border border-line-soft bg-surface">
                <div
                  className={`h-full ${wallet.balance >= pinnedItem.cost ? "bg-phosphor" : "bg-acm"}`}
                  style={{ width: `${Math.min(100, Math.round((wallet.balance / Math.max(1, pinnedItem.cost)) * 100))}%` }}
                />
              </div>
              <p className="mt-1 text-ink/75 tabular-nums">
                {Math.min(wallet.balance, pinnedItem.cost).toLocaleString("en")} / {pinnedItem.cost.toLocaleString("en")} GP
                {wallet.balance >= pinnedItem.cost
                  ? " · Ready to buy!"
                  : ` · ≈ ${pluralSolves(Math.ceil((pinnedItem.cost - wallet.balance) / perSolve))} left`}
              </p>
            </div>
          )}

          <div className="mt-3 flex flex-wrap gap-2">
            <Link href="/gitgud" className="btn btn-danger">
              ▶ EARN GP: GITGUD
            </Link>
            <button type="button" onClick={() => selectTab("owned")} className="btn btn-ghost">
              MY STUFF ({owned.size})
            </button>
          </div>
        </Window>

        {/* Live preview: Player card + live Leaderboard & Live Feed row */}
        <Window title={tryOn ? `TRYING ON · ${tryOn.name.toUpperCase()}` : "YOUR LOOK · LIVE PREVIEW"}>
          <div className="space-y-3">
            <PlayerPreview handle={handle} rating={rating} equipped={preview} />
            <LeaderboardRowPreview handle={handle} rating={rating} equipped={preview} earnedGp={wallet.gitgudEarned} />
            {tryOn && (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-ink/80">Previewing {tryOn.name}.</span>
                {tryOn.slot === "celebration" && (
                  <button
                    type="button"
                    onClick={() => triggerSolveCelebration({ kind: tryOn.effect, label: `${tryOn.name.toUpperCase()} PREVIEW` })}
                    className={`chip ${FOCUS_RING}`}
                  >
                    ▶ REPLAY EFFECT
                  </button>
                )}
                <button type="button" onClick={() => setTryOn(null)} className={`chip ${FOCUS_RING}`}>
                  TAKE IT OFF
                </button>
              </div>
            )}
          </div>
        </Window>
      </div>

      <MysteryPackage
        items={items}
        owned={owned}
        balance={wallet.balance}
        perGitgud={perGitgud}
        handle={handle}
        rating={rating}
        equipped={equipped}
        pity={pity}
        writable={writable}
        onPityChange={setPity}
      />

      {limited.length > 0 && (
        <p className="border-2 border-line bg-amber/40 px-3 py-2 text-sm">
          🎉 <strong>Limited edition:</strong> {limited.map((i) => i.name).join(", ")}, only during {eventLabel([...new Set(limited.flatMap((i) => i.event!))])}. Owners keep them
          forever.
        </p>
      )}

      {/* Persistent live region so screen readers always announce confirmations/errors, sticky while browsing */}
      <div aria-live="polite" aria-atomic="true" className={flash ? "sticky top-16 z-20" : undefined}>
        {flash && (
          <p className={`border-2 border-line px-3 py-2 font-semibold shadow-[3px_3px_0_0_var(--color-shadow)] ${flash.ok ? "bg-phosphor text-console" : "bg-signal text-white"}`}>
            {flash.ok ? `✓ ${flash.message}` : `! ${flash.error}`}{" "}
            <button type="button" onClick={() => setFlash(null)} className={`ml-1 rounded-[2px] px-1 underline ${FOCUS_RING}`}>
              ok
            </button>
          </p>
        )}
      </div>

      <nav aria-label="Shop sections" className="-mx-4 overflow-x-auto px-4 pb-1">
        <ul className="flex min-w-max gap-2 md:min-w-0 md:flex-wrap">
          {([{ slot: "featured" as const, label: `★ WEEKLY DROP −${Math.round(FEATURED_OFF * 100)}%` }, ...SLOTS, { slot: "owned" as const, label: "OWNED" }] as { slot: Tab; label: string }[]).map((t) => (
            <li key={t.slot}>
              <button
                type="button"
                onClick={() => selectTab(t.slot)}
                aria-pressed={tab === t.slot}
                className={`flex min-h-10 cursor-pointer items-center gap-2 border-2 border-line px-3 py-1.5 text-sm font-semibold ${FOCUS_RING} ${tab === t.slot ? "bg-navy text-paper" : "bg-panel text-ink hover:bg-sky/60"}`}
              >
                {t.label}
                <span className="font-term text-base opacity-75">{counts[t.slot] ?? 0}</span>
              </button>
            </li>
          ))}
        </ul>
      </nav>

      <p className="text-sm text-ink/75">
        {tab === "featured"
          ? "Three rotating items, 25% off this week. Refreshes every Sunday."
          : tab === "owned"
            ? "Everything you own. Put things on and take them off as often as you like."
            : SLOTS.find((s) => s.slot === tab)?.hint}
      </p>

      {shown.length === 0 ? (
        <p className="font-term text-xl text-ink/70">&gt; {tab === "owned" ? "nothing yet — starter items begin at 45 GP!" : "nothing here right now."}</p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {shown.map((item) => {
            const have = owned.has(item.id);
            const wearing = equipped[item.slot] === item.id;
            const isPinned = !have && pinnedId === item.id;
            const goalLeft = item.goal ? Math.max(0, item.goal.n - progress[item.goal.kind]) : 0;
            const short = item.cost - wallet.balance;
            const pctOwned = ownershipPct[item.id];
            const readOnlyCls = !writable ? "!cursor-not-allowed opacity-60" : "";
            return (
              <li key={item.id} className={`flex flex-col border-[3px] border-line bg-surface shadow-[4px_4px_0_0_var(--color-shadow)] ${tryOn?.id === item.id ? "outline-3 outline-offset-2 outline-acm" : ""}`}>
                <button
                  type="button"
                  onClick={() => handleTryOn(item)}
                  className={`grid h-28 cursor-pointer place-items-center border-b-2 border-line bg-[var(--code-bg)] hover:bg-sky/40 ${FOCUS_RING}`}
                  title={item.slot === "celebration" ? "Preview celebration effect" : "Try it on"}
                >
                  <Thumb item={item} handle={handle} rating={rating} />
                </button>
                <div className="flex flex-1 flex-col gap-1.5 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-semibold leading-tight text-title">{item.name}</p>
                    <span className={`shrink-0 border border-line px-1 font-pixel text-[7px] leading-relaxed ${RARITY[item.rarity].tone}`}>{RARITY[item.rarity].label}</span>
                  </div>
                  <p className="text-xs text-ink/75">{item.description}</p>
                  <p className="text-[11px] font-medium text-ink/60">{formatOwnershipStat(pctOwned)}</p>
                  {item.goal && !have && (
                    <div className="space-y-0.5">
                      <p className="text-xs font-semibold">🔒 {GOALS[item.goal.kind](item.goal.n)}</p>
                      <div className="h-2 border border-line bg-ink/10">
                        <div className="h-full bg-phosphor" style={{ width: `${Math.min(100, (progress[item.goal.kind] / item.goal.n) * 100)}%` }} />
                      </div>
                      <p className="font-term text-sm text-ink/70">
                        {Math.min(progress[item.goal.kind], item.goal.n).toLocaleString("en")} / {item.goal.n.toLocaleString("en")}
                      </p>
                    </div>
                  )}
                  {item.event && <p className="text-xs font-semibold text-signal">{item.onSale ? "🎉 Limited: " : "Only during "}{eventLabel(item.event)}</p>}
                  <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-1.5">
                    {have ? (
                      <span className="font-pixel text-[8px] text-acm-dark">{wearing ? "✓ WEARING" : "✓ OWNED"}</span>
                    ) : (
                      <span className="font-pixel text-[11px] text-title tabular-nums">
                        {item.featured && <s className="mr-1 text-[9px] text-ink/50">{item.price}</s>}
                        {item.cost} GP
                      </span>
                    )}
                    <div className="flex items-center gap-2">
                      {!have && item.onSale && goalLeft === 0 && writable && (
                        <button
                          type="button"
                          disabled={pending}
                          onClick={() => handlePin(isPinned ? null : item.id)}
                          aria-pressed={isPinned}
                          title={isPinned ? "Unpin Shop goal" : "Pin as your Today goal"}
                          className={`min-h-9 cursor-pointer rounded-[2px] border px-2 py-1 text-[11px] font-semibold transition-colors sm:min-h-0 ${FOCUS_RING} ${
                            isPinned ? "border-line bg-amber/40 text-title" : "border-line-soft bg-subtle text-ink/80 hover:bg-surface hover:text-title"
                          }`}
                        >
                          {isPinned ? "📌 Pinned" : "📌 Pin"}
                        </button>
                      )}
                      {have ? (
                        <button
                          type="button"
                          disabled={pending || !writable}
                          aria-busy={pending}
                          title={!writable ? "Shop is read-only" : undefined}
                          onClick={() => act(() => equipItem(item.slot, wearing ? null : item.id))}
                          className={`${wearing ? "chip" : "btn !px-3 !py-1.5 !text-[10px]"} ${readOnlyCls}`}
                        >
                          {wearing ? "TAKE OFF" : "PUT ON"}
                        </button>
                      ) : !item.onSale ? (
                        <span className="text-xs text-ink/60">not on sale</span>
                      ) : goalLeft > 0 ? (
                        <span className="text-xs font-semibold text-ink/70">locked</span>
                      ) : short > 0 ? (
                        <span className="text-right text-[11px] leading-tight text-ink/75">
                          +{short} GP
                          <br />≈ {pluralSolves(Math.ceil(short / perSolve))}
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={pending || !writable}
                          aria-busy={pending}
                          title={!writable ? "Shop is read-only" : undefined}
                          onClick={() => act(() => buyItem(item.id))}
                          className={`btn btn-danger !px-3 !py-1.5 !text-[10px] ${readOnlyCls}`}
                        >
                          {pending ? "…" : "BUY"}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

const GLOW: Record<Rarity, string> = { common: "#ffffff", rare: "#0085ca", epic: "#9a8ae6", legendary: "#f2b134" };
const pct = (p: number) => `${(p * 100).toFixed(p < 0.01 ? 2 : 1)}%`;
type Phase = "idle" | "shake" | "unzip" | "open";

/**
 * The mystery package: its odds, fair Rare+ pity counter, OPEN, and a dialog where
 * the package shakes while the server rolls, unzips, and pops out what you got.
 */
function MysteryPackage({
  items,
  owned,
  balance,
  perGitgud,
  handle,
  rating,
  equipped,
  pity,
  writable,
  onPityChange,
}: {
  items: CatalogItem[];
  owned: Set<string>;
  balance: number;
  perGitgud: number;
  handle: string;
  rating: number | null;
  equipped: Equipped;
  pity: number;
  writable: boolean;
  onPityChange: (next: number) => void;
}) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [result, setResult] = useState<PackageResult | null>(null);
  const [worn, setWorn] = useState<ShopResult | null>(null);
  const [pending, start] = useTransition();
  const dialog = useRef<HTMLDialogElement>(null);
  const unzipTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (unzipTimerRef.current) clearTimeout(unzipTimerRef.current);
    };
  }, []);

  const pool = packagePool(items, owned);
  const odds = packageOdds(pool).sort((a, b) => b.chance - a.chance);
  const hasRarePlusLeft = pool.some((i) => i.rarity !== "common");
  const boxesUntilRare = Math.max(1, MYSTERY_PITY_THRESHOLD - Math.min(MYSTERY_PITY_THRESHOLD - 1, pity));
  const byRarity = (Object.keys(RARITY) as Rarity[]).map((r) => ({ r, chance: odds.filter((o) => o.item.rarity === r).reduce((s, o) => s + o.chance, 0) }));
  const won = result?.ok ? items.find((i) => i.id === result.itemId) : undefined;
  const short = PACKAGE_PRICE - balance;
  const busy = phase === "shake" || phase === "unzip";
  const perSolve = Math.max(15, perGitgud);

  const open = () => {
    if (!writable) return;
    if (unzipTimerRef.current) {
      clearTimeout(unzipTimerRef.current);
      unzipTimerRef.current = null;
    }
    const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    setResult(null);
    setWorn(null);
    setPhase("shake");
    if (!dialog.current?.open) dialog.current?.showModal();
    start(async () => {
      // Skip the artificial shake delay for users who prefer reduced motion.
      const res = calm
        ? await openPackageAction()
        : (await Promise.all([openPackageAction(), new Promise((r) => setTimeout(r, 700))]))[0];
      setResult(res);
      if (!res.ok) return setPhase("idle");
      onPityChange(res.nextPity);
      setPhase(calm ? "open" : "unzip");
      if (!calm) {
        unzipTimerRef.current = setTimeout(() => {
          unzipTimerRef.current = null;
          setPhase("open");
        }, 1150);
      }
    });
  };

  return (
    <div id="mystery-package" className="scroll-mt-20">
      <Window title="MYSTERY_PACKAGE.ZIP">
        <div className="flex flex-wrap items-center gap-6">
          <PackageArt phase="idle" className="!m-0" />
          <div className="min-w-48 flex-1 space-y-3">
            <p className="text-sm">
              Unzip it for a random item you don&apos;t have yet. Cheap items show up most; the priciest are rare finds. Goal items never come in packages: those stay
              trophies.
            </p>
            {hasRarePlusLeft && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className={`rounded-[2px] border border-line px-2 py-0.5 font-semibold ${boxesUntilRare === 1 ? "bg-amber text-console" : "bg-subtle text-title"}`}>
                  {boxesUntilRare === 1
                    ? "★ Rare+ guaranteed on your next box!"
                    : `Rare+ guaranteed in ${boxesUntilRare} boxes (every ${MYSTERY_PITY_THRESHOLD})`}
                </span>
              </div>
            )}
            <ul className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-4">
              {byRarity.map(({ r, chance }) => (
                <li key={r} className="flex items-center gap-2">
                  <span className={`border border-line px-1 font-pixel text-[7px] leading-relaxed ${RARITY[r].tone}`}>{RARITY[r].label}</span>
                  <span className="font-term text-lg">{pct(chance)}</span>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-center gap-3">
              {odds.length === 0 ? (
                <span className="text-sm font-semibold">You own everything a package can give. What a collection!</span>
              ) : short > 0 ? (
                <span className="text-sm text-ink/75">
                  {PACKAGE_PRICE} GP · need {short} more ≈ {pluralSolves(Math.ceil(short / perSolve))}
                </span>
              ) : (
                <button
                  type="button"
                  disabled={pending || !writable}
                  aria-busy={pending}
                  title={!writable ? "Shop is read-only" : undefined}
                  onClick={open}
                  className={`btn btn-danger ${!writable ? "!cursor-not-allowed opacity-60" : ""}`}
                >
                  ⇲ UNZIP ONE · {PACKAGE_PRICE} GP
                </button>
              )}
              {odds.length > 0 && (
                <details className="text-sm">
                  <summary className="cursor-pointer underline">every item&apos;s odds</summary>
                  <ul className="mt-2 max-h-60 overflow-y-auto border-2 border-line bg-surface p-2 font-term text-base">
                    {odds.map(({ item, chance }) => (
                      <li key={item.id} className="flex justify-between gap-4">
                        <span>{item.name}</span>
                        <span>{pct(chance)}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          </div>
        </div>

        <dialog
          ref={dialog}
          aria-label="Opening a mystery package"
          // No closing halfway through the unzip.
          onCancel={(e) => busy && e.preventDefault()}
          onClick={(e) => e.target === e.currentTarget && !busy && e.currentTarget.close()}
          className="m-auto w-[calc(100%-2rem)] max-w-sm overflow-visible bg-transparent p-0 backdrop:bg-ink/70"
        >
          <Window title={won && phase === "open" ? `${RARITY[won.rarity].label} · ${won.name.toUpperCase()}` : "UNZIPPING…"}>
            <PackageArt phase={phase} glow={won ? GLOW[won.rarity] : undefined}>
              {won && <Thumb item={won} handle={handle} rating={rating} />}
            </PackageArt>
            <div className="mt-6 space-y-3 text-center" aria-live="polite">
              {result && !result.ok && <p className="border-2 border-line bg-signal px-3 py-2 font-semibold text-white">! {result.error}</p>}
              {won && phase === "open" && (
                <>
                  <p className="font-semibold text-title">{won.name}</p>
                  <p className="text-sm text-ink/75">{won.description}</p>
                  {result?.ok && result.pityTriggered && (
                    <p className="inline-block border border-line bg-amber px-2 py-0.5 font-pixel text-[8px] text-console">
                      ★ RARE+ PITY GUARANTEE!
                    </p>
                  )}
                  {worn && <p className="font-pixel text-[8px] text-acm-dark">{worn.ok ? `✓ ${worn.message.toUpperCase()}` : `! ${worn.error}`}</p>}
                  <div className="flex flex-wrap justify-center gap-2">
                    {equipped[won.slot] !== won.id && (
                      <button
                        type="button"
                        disabled={pending || !writable}
                        title={!writable ? "Shop is read-only" : undefined}
                        onClick={() => {
                          if (!writable) return;
                          start(async () => setWorn(await equipItem(won.slot, won.id)));
                        }}
                        className={`btn ${!writable ? "!cursor-not-allowed opacity-60" : ""}`}
                      >
                        PUT ON
                      </button>
                    )}
                    {balance >= PACKAGE_PRICE && odds.length > 0 && (
                      <button
                        type="button"
                        disabled={pending || !writable}
                        title={!writable ? "Shop is read-only" : undefined}
                        onClick={open}
                        className={`btn btn-danger ${!writable ? "!cursor-not-allowed opacity-60" : ""}`}
                      >
                        ANOTHER · {PACKAGE_PRICE} GP
                      </button>
                    )}
                  </div>
                </>
              )}
              {!busy && (
                <button type="button" onClick={() => dialog.current?.close()} className={`chip ${FOCUS_RING}`}>
                  CLOSE
                </button>
              )}
            </div>
          </Window>
        </dialog>
      </Window>
    </div>
  );
}

/** The package itself: a cardboard box with a zipper across the lid and PXL on the front (animation in globals.css, `.pkg`). */
function PackageArt({ phase, glow, className = "", children }: { phase: Phase; glow?: string; className?: string; children?: React.ReactNode }) {
  return (
    <div className={`pkg ${className}`} data-phase={phase} aria-hidden>
      <div className="pkg-item" style={glow ? ({ "--pkg-glow": glow } as React.CSSProperties) : undefined}>
        <span className="pkg-rays" />
        <span className="relative grid h-24 min-w-24 place-items-center px-2 border-[3px] border-line bg-surface shadow-[3px_3px_0_0_var(--color-shadow)]">{children}</span>
      </div>
      <div className="pkg-box">
        <div className="pkg-lid" />
        <div className="pkg-zip">
          <span className="pkg-zip-gap" />
          <span className="pkg-pull" />
        </div>
        <span className="pkg-label">
          <Pxl size={44} animate={false} mood={phase === "open" ? "wow" : phase === "idle" ? "idle" : "think"} />
        </span>
      </div>
    </div>
  );
}

/** Your player card as others see it, with the preview's cosmetics. */
function PlayerPreview({ handle, rating, equipped }: { handle: string; rating: number | null; equipped: Equipped }) {
  const banner = equippedItem(equipped, "banner");
  const backdrop = equippedItem(equipped, "backdrop");
  const badge = equippedItem(equipped, "badge");
  return (
    <div className="overflow-hidden border-[3px] border-line bg-panel">
      <div aria-hidden className={banner ? "h-6 border-b-2 border-line" : "h-3 bg-acm"} style={banner ? { background: banner.background } : undefined} />
      <div className="relative isolate flex items-center gap-4 p-4">
        <Backdrop item={backdrop} />
        <Avatar seed={handle} size={80} equipped={equipped} />
        <div className="min-w-0 space-y-1">
          <p className="flex flex-wrap items-center gap-2 text-xl">
            <Handle handle={handle} rating={rating} equipped={equipped} />
            {badge && (
              <span className="grid h-7 w-7 place-items-center border-2 border-line text-sm" style={{ background: badge.color }} title={badge.name}>
                {badge.glyph}
              </span>
            )}
          </p>
          <TitleChip equipped={equipped} />
          <p className="font-term text-base text-ink/70">on your profile card &amp; podium</p>
        </div>
      </div>
    </div>
  );
}

/** Compact live preview of how your Leaderboard row and Live Activity feed line appear in both themes. */
function LeaderboardRowPreview({
  handle,
  rating,
  equipped,
  earnedGp,
}: {
  handle: string;
  rating: number | null;
  equipped: Equipped;
  earnedGp: number;
}) {
  return (
    <div className="space-y-1.5 rounded-[2px] border-2 border-line-soft bg-subtle p-2.5">
      <p className="font-pixel text-[8px] uppercase text-ink/70">Leaderboard &amp; Live Feed Preview</p>
      <div className="flex items-center justify-between gap-2 rounded-[2px] border border-line-soft bg-surface px-2.5 py-1.5 text-sm">
        <div className="flex min-w-0 items-center gap-2">
          <span className="rounded-[2px] border border-line bg-amber px-1 py-0.5 font-pixel text-[8px] text-console">#1</span>
          <Avatar seed={handle} size={26} equipped={equipped} />
          <span className="min-w-0 truncate">
            <Handle handle={handle} rating={rating} equipped={equipped} />
          </span>
        </div>
        <span className="shrink-0 font-mono text-xs font-semibold text-title tabular-nums">
          {Math.max(earnedGp, 120).toLocaleString("en")} GP
        </span>
      </div>
      <div className="truncate rounded-[2px] border border-line-soft bg-surface px-2.5 py-1.5 font-term text-base text-ink">
        <span className="font-semibold text-acm-dark">&gt;</span>{" "}
        <Handle handle={handle} rating={rating} equipped={equipped} />{" "}
        <span className="text-ink/75">cracked 1900C · just now</span>
      </div>
    </div>
  );
}

/** The little picture on each item card. */
function Thumb({ item, handle, rating }: { item: ShopItem; handle: string; rating: number | null }) {
  switch (item.slot) {
    case "frame":
    case "skin":
      return <Avatar seed={handle} size={56} equipped={{ [item.slot]: item.id }} />;
    case "name":
      return (
        <span className={`px-2 text-center font-pixel text-sm ${item.anim ? "name-flow" : ""}`} style={nameStyle(item)}>
          {handle}
        </span>
      );
    case "effect":
      return <span className={`px-2 text-center text-xl font-semibold ${item.className}`}>{handle}</span>;
    case "icon":
      return <span className="text-5xl">{item.glyph}</span>;
    case "title":
      return <span className="border border-ink/40 bg-amber/40 px-2 font-term text-xl text-ink">« {item.title} »</span>;
    case "banner":
      return <span className="block h-10 w-4/5 border-2 border-line" style={{ background: item.background }} />;
    case "backdrop":
      return (
        <span className="relative isolate grid h-16 w-4/5 place-items-center border-2 border-line bg-panel font-semibold">
          <Backdrop item={item} />
          {handle}
        </span>
      );
    case "badge":
      return (
        <span className="grid h-16 w-16 place-items-center border-[3px] border-line text-3xl shadow-[3px_3px_0_0_var(--color-shadow)]" style={{ background: item.color }}>
          {item.glyph}
        </span>
      );
    case "celebration":
      return (
        <span
          className="flex flex-col items-center gap-1 rounded-[2px] border-2 border-line bg-surface px-3 py-2 shadow-[3px_3px_0_0_var(--color-shadow)]"
          style={{ borderColor: item.accent }}
        >
          <span className="text-3xl leading-none">{item.glyph}</span>
          <span className="font-pixel text-[7px] text-title">▶ PREVIEW</span>
        </span>
      );
  }
  void rating;
}
