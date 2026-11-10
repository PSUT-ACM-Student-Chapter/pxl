"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { Avatar } from "@/components/Avatar";
import { Handle, TitleChip } from "@/components/Handle";
import { Window } from "@/components/Window";
import type { CatalogItem } from "@/lib/shop";
import { type Equipped, equippedItem, eventLabel, FEATURED_OFF, GOALS, type GoalKind, RARITY, type ShopItem, type Slot, SLOTS, nameStyle } from "@/lib/shop-catalog";
import { buyItem, equipItem, type ShopResult } from "./actions";

// The shop floor: wallet and a live preview of your card on top, then the
// items by category. Clicking an item tries it on (the preview only); BUY
// pays GP and puts it on; owned items can be put on or taken off any time.

type Tab = "featured" | Slot | "owned";

export function ShopFloor({
  handle,
  rating,
  equipped,
  wallet,
  owned: ownedList,
  progress,
  perGitgud,
  items,
}: {
  handle: string;
  rating: number | null;
  equipped: Equipped;
  wallet: { earned: number; spent: number; balance: number };
  owned: string[];
  progress: Record<GoalKind, number>;
  perGitgud: number;
  items: CatalogItem[];
}) {
  const [tab, setTab] = useState<Tab>("featured");
  const [tryOn, setTryOn] = useState<ShopItem | null>(null);
  const [flash, setFlash] = useState<ShopResult | null>(null);
  const [pending, start] = useTransition();
  const owned = useMemo(() => new Set(ownedList), [ownedList]);

  // What the preview shows: what you wear, with the item you're trying on swapped in.
  const preview: Equipped = tryOn ? { ...equipped, [tryOn.slot]: tryOn.id } : equipped;
  const shown = items
    .filter((i) => (tab === "featured" ? i.featured : tab === "owned" ? owned.has(i.id) : i.slot === tab))
    .filter((i) => i.onSale || owned.has(i.id) || tab !== "featured")
    // Things you can get first (cheapest first), then holiday items that aren't on sale right now.
    .sort((a, b) => Number(!a.onSale && !owned.has(a.id)) - Number(!b.onSale && !owned.has(b.id)) || a.cost - b.cost);
  const limited = items.filter((i) => i.event && i.onSale);

  const act = (fn: () => Promise<ShopResult>) =>
    start(async () => {
      const res = await fn();
      setFlash(res);
      if (res.ok) setTryOn(null);
    });

  const counts = useMemo(() => {
    const c: Partial<Record<Tab, number>> = { owned: owned.size, featured: items.filter((i) => i.featured).length };
    for (const s of SLOTS) c[s.slot] = items.filter((i) => i.slot === s.slot && (i.onSale || owned.has(i.id))).length;
    return c;
  }, [items, owned]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">PXL SHOP</h1>
          <p className="font-term text-xl text-acm-dark">&gt; spend your GIT GUD points on looks. every gitgud you solve is money in the bank.</p>
        </div>
        <Link href={`/u/${encodeURIComponent(handle)}`} className="btn btn-ghost">
          ◀ BACK TO PROFILE
        </Link>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        {/* Wallet */}
        <Window title="WALLET.DAT">
          <p className="font-pixel text-3xl text-title">
            {wallet.balance.toLocaleString("en")} <span className="text-lg">GP</span>
          </p>
          <p className="mt-1 font-term text-lg text-ink/75">
            earned {wallet.earned.toLocaleString("en")} · spent {wallet.spent.toLocaleString("en")} · your gitguds pay ≈ {perGitgud} GP each
          </p>
          <p className="mt-3 text-sm">
            Spending never lowers your rank: the scoreboards count what you <em>earned</em>. Harder problems, fast solves, no rerolls and combos pay more, and the
            last week of each month pays double.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Link href="/gitgud" className="btn btn-danger">
              ▶ EARN GP: ROLL A GITGUD
            </Link>
            <button type="button" onClick={() => setTab("owned")} className="btn btn-ghost">
              MY STUFF ({owned.size})
            </button>
          </div>
        </Window>

        {/* Live preview */}
        <Window title={tryOn ? `TRYING ON · ${tryOn.name.toUpperCase()}` : "YOUR LOOK"}>
          <PlayerPreview handle={handle} rating={rating} equipped={preview} />
          {tryOn && (
            <p className="mt-3 flex flex-wrap items-center gap-2 text-sm">
              Only a preview.
              <button type="button" onClick={() => setTryOn(null)} className="chip">
                TAKE IT OFF
              </button>
            </p>
          )}
        </Window>
      </div>

      {limited.length > 0 && (
        <p className="border-2 border-line bg-amber/40 px-3 py-2 text-sm">
          🎉 <strong>Limited edition:</strong> {limited.map((i) => i.name).join(", ")}, only during {eventLabel(limited[0].event!)}. Owners keep them forever.
        </p>
      )}

      {flash && (
        <p role="status" className={`border-2 border-line px-3 py-2 font-semibold ${flash.ok ? "bg-phosphor" : "bg-signal text-white"}`}>
          {flash.ok ? `✓ ${flash.message}` : `! ${flash.error}`}{" "}
          <button type="button" onClick={() => setFlash(null)} className="underline">
            ok
          </button>
        </p>
      )}

      <nav aria-label="Shop sections" className="-mx-4 overflow-x-auto px-4 pb-1">
        <ul className="flex min-w-max gap-2">
          {([{ slot: "featured" as const, label: `★ FEATURED −${Math.round(FEATURED_OFF * 100)}%` }, ...SLOTS, { slot: "owned" as const, label: "OWNED" }] as { slot: Tab; label: string }[]).map((t) => (
            <li key={t.slot}>
              <button
                type="button"
                onClick={() => setTab(t.slot)}
                aria-pressed={tab === t.slot}
                className={`flex min-h-10 items-center gap-2 border-2 border-line px-3 py-1.5 text-sm font-semibold ${tab === t.slot ? "bg-navy text-paper" : "bg-panel hover:bg-sky/60"}`}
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
          ? "Three items, 25% off this week. They change every Sunday."
          : tab === "owned"
            ? "Everything you own. Put things on and take them off as often as you like."
            : SLOTS.find((s) => s.slot === tab)?.hint}
      </p>

      {shown.length === 0 ? (
        <p className="font-term text-xl text-ink/70">&gt; {tab === "owned" ? "nothing yet. your first gitgud gets you there!" : "nothing here right now."}</p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {shown.map((item) => {
            const have = owned.has(item.id);
            const wearing = equipped[item.slot] === item.id;
            const goalLeft = item.goal ? Math.max(0, item.goal.n - progress[item.goal.kind]) : 0;
            const short = item.cost - wallet.balance;
            return (
              <li key={item.id} className={`flex flex-col border-[3px] border-line bg-surface shadow-[4px_4px_0_0_var(--color-shadow)] ${tryOn?.id === item.id ? "outline-3 outline-offset-2 outline-acm" : ""}`}>
                <button type="button" onClick={() => setTryOn(item)} className="grid h-28 place-items-center border-b-2 border-line bg-[var(--code-bg)] hover:bg-sky/40" title="Try it on">
                  <Thumb item={item} handle={handle} rating={rating} />
                </button>
                <div className="flex flex-1 flex-col gap-1.5 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-semibold leading-tight">{item.name}</p>
                    <span className={`shrink-0 border border-line px-1 font-pixel text-[7px] leading-relaxed ${RARITY[item.rarity].tone}`}>{RARITY[item.rarity].label}</span>
                  </div>
                  <p className="text-xs text-ink/75">{item.description}</p>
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
                  <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-1">
                    {have ? (
                      <span className="font-pixel text-[8px] text-acm-dark">{wearing ? "✓ WEARING" : "✓ OWNED"}</span>
                    ) : (
                      <span className="font-pixel text-[11px] text-title">
                        {item.featured && <s className="mr-1 text-[9px] text-ink/50">{item.price}</s>}
                        {item.cost} GP
                      </span>
                    )}
                    {have ? (
                      <button type="button" disabled={pending} onClick={() => act(() => equipItem(item.slot, wearing ? null : item.id))} className={wearing ? "chip" : "btn !px-3 !py-1.5 !text-[10px]"}>
                        {wearing ? "TAKE OFF" : "PUT ON"}
                      </button>
                    ) : !item.onSale ? (
                      <span className="text-xs text-ink/60">not on sale now</span>
                    ) : goalLeft > 0 ? (
                      <span className="text-xs font-semibold text-ink/70">reach the goal first</span>
                    ) : short > 0 ? (
                      <span className="text-right text-xs text-ink/75">
                        need {short} more GP
                        <br />≈ {Math.ceil(short / perGitgud)} gitgud{Math.ceil(short / perGitgud) === 1 ? "" : "s"}
                      </span>
                    ) : (
                      <button type="button" disabled={pending} onClick={() => act(() => buyItem(item.id))} className="btn btn-danger !px-3 !py-1.5 !text-[10px]">
                        {pending ? "…" : "BUY"}
                      </button>
                    )}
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

/** Your player card as others see it, with the preview's cosmetics. */
function PlayerPreview({ handle, rating, equipped }: { handle: string; rating: number | null; equipped: Equipped }) {
  const banner = equippedItem(equipped, "banner");
  const badge = equippedItem(equipped, "badge");
  return (
    <div className="overflow-hidden border-[3px] border-line bg-panel">
      <div aria-hidden className={banner ? "h-6 border-b-2 border-line" : "h-3 bg-acm"} style={banner ? { background: banner.background } : undefined} />
      <div className="flex items-center gap-4 p-4">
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
          <p className="font-term text-base text-ink/70">on the scoreboards, your profile and the podium</p>
        </div>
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
    case "badge":
      return (
        <span className="grid h-16 w-16 place-items-center border-[3px] border-line text-3xl shadow-[3px_3px_0_0_var(--color-shadow)]" style={{ background: item.color }}>
          {item.glyph}
        </span>
      );
  }
  void rating;
}
