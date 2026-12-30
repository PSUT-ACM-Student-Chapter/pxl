import assert from "node:assert/strict";
import { test } from "node:test";
import { LOOK_FX } from "@pxl/ui/look-fx";
import {
  buildPostSolveShopNudge,
  computeBonusGp,
  GP_BONUS_RATES,
  MYSTERY_PITY_THRESHOLD,
  packageOdds,
  packagePool,
  pickFromPackage,
  pickFromPackageWithPity,
  SHOP_ITEMS,
} from "./shop-catalog";

const item = (id: string, price: number, extra = {}) => ({ ...SHOP_ITEMS[0], id, price, onSale: true, ...extra });

test("every shop item has a unique id and a holiday or season that exists", () => {
  assert.equal(new Set(SHOP_ITEMS.map((i) => i.id)).size, SHOP_ITEMS.length);
  for (const i of SHOP_ITEMS) for (const e of i.event ?? []) assert.ok(LOOK_FX[e], `${i.id}: unknown event ${e}`);
});

test("catalog includes Day-1 starter items (40-75 GP) and solve celebration effects", () => {
  const starters = SHOP_ITEMS.filter((i) => !i.event && !i.goal && i.price >= 40 && i.price <= 75);
  assert.ok(starters.length >= 4, "at least 4 Day-1 starter items exist in 40-75 GP range");
  const celebrations = SHOP_ITEMS.filter((i) => i.slot === "celebration");
  assert.ok(celebrations.length >= 4, "at least 4 solve celebration effects exist");
});

test("package odds go by 1 / price and add up to 1", () => {
  const odds = packageOdds([item("a", 100), item("b", 200), item("c", 400)]);
  assert.deepEqual(odds.map((o) => o.chance.toFixed(4)), ["0.5714", "0.2857", "0.1429"]); // 4 : 2 : 1
  assert.ok(Math.abs(odds.reduce((s, o) => s + o.chance, 0) - 1) < 1e-9);
});

test("a roll lands on the right item, edges included", () => {
  const pool = [item("a", 100), item("b", 100)];
  assert.equal(pickFromPackage(pool, 0)?.id, "a");
  assert.equal(pickFromPackage(pool, 0.49)?.id, "a");
  assert.equal(pickFromPackage(pool, 0.5)?.id, "b");
  assert.equal(pickFromPackage(pool, 0.999999999)?.id, "b");
  assert.equal(pickFromPackage([], 0.3), null);
});

test("packages skip goal items, items not on sale and items you own", () => {
  const pool = packagePool(
    [item("ok", 100), item("goal", 100, { goal: { kind: "streak", n: 3 } }), item("off", 100, { onSale: false }), item("mine", 100)],
    new Set(["mine"]),
  );
  assert.deepEqual(pool.map((i) => i.id), ["ok"]);
});

test("pickFromPackageWithPity guarantees Rare+ on the 4th consecutive box and resets pity", () => {
  const pool = [
    item("common-1", 100, { rarity: "common" }),
    item("rare-1", 300, { rarity: "rare" }),
  ];
  // Below threshold, roll=0 picks common and increments pity.
  const r1 = pickFromPackageWithPity(pool, 0, 0);
  assert.equal(r1.item?.id, "common-1");
  assert.equal(r1.pityTriggered, false);
  assert.equal(r1.nextPity, 1);

  // Natural rare roll resets pity to 0.
  const rRare = pickFromPackageWithPity(pool, 0.99, 2);
  assert.equal(rRare.item?.id, "rare-1");
  assert.equal(rRare.pityTriggered, false);
  assert.equal(rRare.nextPity, 0);

  // At pity threshold - 1, even roll=0 guarantees Rare+ and resets pity to 0.
  const rPity = pickFromPackageWithPity(pool, 0, MYSTERY_PITY_THRESHOLD - 1);
  assert.equal(rPity.item?.id, "rare-1");
  assert.equal(rPity.pityTriggered, true);
  assert.equal(rPity.nextPity, 0);

  // If only common items remain, gracefully falls back to common without crashing.
  const rCommonOnly = pickFromPackageWithPity([pool[0]], 0, MYSTERY_PITY_THRESHOLD - 1);
  assert.equal(rCommonOnly.item?.id, "common-1");
  assert.equal(rCommonOnly.pityTriggered, false);
});

test("computeBonusGp sums Daily, HIIT (base + on-time + milestones), Duel wins, and Contest participation cleanly", () => {
  const res = computeBonusGp({ daily: 2, hiit: 3, duels: 1, contests: 2 });
  assert.equal(res.breakdown.daily, 2 * GP_BONUS_RATES.daily);
  assert.equal(res.breakdown.hiit, 3 * GP_BONUS_RATES.hiit);
  assert.equal(res.breakdown.duels, 1 * GP_BONUS_RATES.duelWin);
  assert.equal(res.breakdown.contests, 2 * GP_BONUS_RATES.contest);
  assert.equal(res.total, res.breakdown.daily + res.breakdown.hiit + res.breakdown.duels + res.breakdown.contests);

  const hiitBoosted = computeBonusGp({
    daily: 0,
    hiit: 7,
    hiitOnTime: 6,
    hiitStreak7: 1,
    hiitFinished: 1,
    duels: 0,
    contests: 0,
  });
  assert.equal(
    hiitBoosted.breakdown.hiit,
    7 * GP_BONUS_RATES.hiit + 6 * GP_BONUS_RATES.hiitOnTime + GP_BONUS_RATES.hiitStreak7 + GP_BONUS_RATES.hiitFinisher,
  );
  // On-time solves clamp to total HIIT solves and negative inputs clamp to 0.
  assert.equal(computeBonusGp({ daily: 0, hiit: 2, hiitOnTime: 99, duels: 0, contests: 0 }).breakdown.hiit, 2 * (GP_BONUS_RATES.hiit + GP_BONUS_RATES.hiitOnTime));
  assert.equal(computeBonusGp({ daily: -5, hiit: 0, hiitOnTime: 5, hiitStreak7: -2, duels: -1, contests: 0 }).total, 0);

  const hiitItems = SHOP_ITEMS.filter((i) => i.goal?.kind === "hiit" || i.goal?.kind === "hiit_streak");
  assert.ok(hiitItems.length >= 5, "at least 5 exclusive HIIT milestone cosmetics exist");
});

test("buildPostSolveShopNudge prioritizes pinned item, then Mystery Package, then affordable starter", () => {
  const catalog = [
    { id: "starter", name: "First Spark", cost: 45, onSale: true },
    { id: "dream", name: "Neon glow", cost: 250, onSale: true },
  ];
  const pinnedShort = buildPostSolveShopNudge({ balance: 180, ownedIds: new Set(), pinnedItemId: "dream", catalog });
  assert.equal(pinnedShort?.text, "70 GP away from Neon glow");

  const pinnedReady = buildPostSolveShopNudge({ balance: 250, ownedIds: new Set(), pinnedItemId: "dream", catalog });
  assert.equal(pinnedReady?.text, "Enough for Neon glow");
  assert.equal(pinnedReady?.cta, "Try it on →");

  const pkgReady = buildPostSolveShopNudge({ balance: 210, ownedIds: new Set(), pinnedItemId: null, catalog });
  assert.equal(pkgReady?.text, "Enough for a Mystery Package");

  const starterReady = buildPostSolveShopNudge({ balance: 50, ownedIds: new Set(), pinnedItemId: null, catalog });
  assert.equal(starterReady?.text, "Enough for First Spark");

  // Empty Mystery Package pool (collector owns all buyable items): returns null instead of broken "Unzip one" CTA.
  const collectorNudge = buildPostSolveShopNudge({
    balance: 500,
    ownedIds: new Set(["starter", "dream"]),
    pinnedItemId: null,
    catalog,
  });
  assert.equal(collectorNudge, null);

  // Off-sale pinned items are skipped instead of producing a misleading nudge.
  const offSaleCatalog = [...catalog, { id: "xmas", name: "Candy", cost: 100, onSale: false }];
  const offSaleNudge = buildPostSolveShopNudge({ balance: 120, ownedIds: new Set(), pinnedItemId: "xmas", catalog: offSaleCatalog });
  assert.equal(offSaleNudge?.text, "Enough for First Spark");
});
