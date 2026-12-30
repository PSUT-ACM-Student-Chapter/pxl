import "server-only";
import { randomInt } from "node:crypto";
import { cache } from "react";
import { and, count, eq, isNotNull, isNull, sql } from "drizzle-orm";
import {
  catFeedings,
  dailySolves,
  db,
  icpcContests,
  icpcTeamMembers,
  icpcTeams,
  minidivPlayers,
  minidivs,
  purchases,
  quests,
  solves,
  users,
} from "@/db";
import { CATS, type CatId } from "./cats";
import {
  catTreatById,
  catUnlockById,
  formatOutfitChoiceLabel,
  isCatId,
  isValidWardrobeChoice,
  unlockedCatsFromOwned,
  unlockedOutfitsFromOwned,
} from "./cat-shop";
import { serverNow } from "./clock";
import { cachedHiitStatsForUser, hiitStatsForUser, loadNonDraftHiitCatalog, type HiitCatalogDay } from "./hiit";
import { levelFor } from "./level";
import { holidaysOn, seasonOf } from "@pxl/ui/look-fx";
import { dayKey, longestStreak, TIME_ZONE, weekStart } from "./scoring";
import {
  computeBonusGp,
  type Equipped,
  FEATURED_OFF,
  featuredIds,
  type GoalKind,
  type GpBonusBreakdown,
  MYSTERY_PITY_THRESHOLD,
  PACKAGE_PRICE,
  packagePool,
  pickFromPackageWithPity,
  SHOP_ITEMS,
  type ShopPrefs,
  type Slot,
  shopItem,
} from "./shop-catalog";

// The PXL shop (catalog: shop-catalog.ts). Spendable GP combines Gitgud GP with
// balanced bonuses from Daily Gud, verified CF HIIT solves, Duel wins, and real
// PSUT contests minus what you've spent. Scoreboards still count Gitgud GP only,
// so buying or earning spendable bonuses never alters leaderboard ranks.

export type WalletSummary = {
  /** Total spendable GP ever earned (Gitgud GP + multi-source bonuses). */
  earned: number;
  /** Gitgud-only GP (matches leaderboard GP). */
  gitgudEarned: number;
  /** Multi-source spendable bonus GP (Daily, HIIT, Duel wins, Contests). */
  bonusEarned: number;
  breakdown: GpBonusBreakdown;
  spent: number;
  balance: number;
};

export type ShopErrorCode =
  | "not_found"
  | "not_on_sale"
  | "goal_locked"
  | "already_owned"
  | "insufficient_gp"
  | "pool_empty"
  | "invalid";

type BuyMeta = {
  rarity: string;
  price: number;
  wasFeatured: boolean;
  balanceAfter: number;
};

type Result =
  | { ok: true; message: string; meta?: BuyMeta }
  | { ok: false; error: string; code?: ShopErrorCode; gpShortfall?: number };

/** Every item with today's price, and whether it's on sale (holiday and season items only on their holidays and seasons). */
export function shopCatalog(now = new Date()) {
  const today: string[] = [...holidaysOn(now.getTime()), seasonOf(now.getTime())];
  const featured = new Set(featuredIds(dayKey(weekStart(now))));
  return SHOP_ITEMS.map((i) => {
    const onSale = !i.event || i.event.some((h) => today.includes(h));
    const isFeatured = featured.has(i.id);
    return { ...i, onSale, featured: isFeatured, cost: isFeatured ? Math.round(i.price * (1 - FEATURED_OFF)) : i.price };
  });
}
export type CatalogItem = ReturnType<typeof shopCatalog>[number];

type WalletRow = {
  gitgud_gp: number;
  daily_count: number;
  duel_wins: number;
  contest_count: number;
  spent_items: number;
  spent_treats: number;
};

type DbOrTx = Pick<typeof db, "execute" | "select">;

/** Shared SQL expression that clears `shop_prefs.pinnedItemId` if it matches `itemId`. */
function clearPinnedIfMatches(itemId: string) {
  return sql`CASE WHEN ${users.shopPrefs}->>'pinnedItemId' = ${itemId} THEN coalesce(${users.shopPrefs}, '{}'::jsonb) - 'pinnedItemId' ELSE ${users.shopPrefs} END`;
}

/** Compute multi-source wallet stats (sequential on tx with preloaded HIIT catalog to avoid pool deadlocks). */
async function queryWallet(
  executor: DbOrTx,
  userId: string,
  preloadedHiitCatalog?: readonly HiitCatalogDay[],
): Promise<WalletSummary> {
  const runBaseQuery = () =>
    executor.execute<WalletRow>(sql`
      SELECT
        coalesce((SELECT sum(${quests.gp})::int FROM ${quests} WHERE ${quests.userId} = ${userId} AND ${quests.status} = 'solved'), 0)::int AS gitgud_gp,
        (SELECT count(*)::int FROM ${dailySolves} WHERE ${dailySolves.userId} = ${userId}) AS daily_count,
        coalesce((SELECT ${users.duelWins} FROM ${users} WHERE ${users.id} = ${userId}), 0)::int AS duel_wins,
        (
          (
            SELECT count(*)::int
            FROM ${minidivPlayers}
            INNER JOIN ${minidivs} ON ${minidivs.id} = ${minidivPlayers.minidivId}
            WHERE ${minidivPlayers.userId} = ${userId} AND ${minidivs.status} = 'finished'
          )
          + (
            SELECT count(DISTINCT ${icpcTeamMembers.teamId})::int
            FROM ${icpcTeamMembers}
            INNER JOIN ${icpcTeams} ON ${icpcTeams.id} = ${icpcTeamMembers.teamId}
            INNER JOIN ${icpcContests} ON ${icpcContests.id} = ${icpcTeams.contestId}
            WHERE ${icpcTeamMembers.userId} = ${userId}
              AND ${icpcTeams.isDisqualified} = false
              AND ${icpcContests.status} IN ('running', 'ended', 'archived')
              AND ${icpcContests.startsAt} <= now()
          )
        )::int AS contest_count,
        coalesce((SELECT sum(${purchases.price})::int FROM ${purchases} WHERE ${purchases.userId} = ${userId}), 0)::int AS spent_items,
        coalesce((SELECT sum(${catFeedings.price})::int FROM ${catFeedings} WHERE ${catFeedings.userId} = ${userId}), 0)::int AS spent_treats
    `);

  let row: WalletRow | undefined;
  let hiitStats: Awaited<ReturnType<typeof hiitStatsForUser>>;
  if (preloadedHiitCatalog) {
    [row] = await runBaseQuery();
    hiitStats = await hiitStatsForUser(userId, { executor, catalog: preloadedHiitCatalog });
  } else {
    const [rows, stats] = await Promise.all([runBaseQuery(), cachedHiitStatsForUser(userId)]);
    row = rows[0];
    hiitStats = stats;
  }
  const gitgudEarned = Number(row?.gitgud_gp ?? 0);
  const bonus = computeBonusGp({
    daily: Number(row?.daily_count ?? 0),
    hiit: hiitStats.totalSolved,
    hiitOnTime: hiitStats.onTimeSolved,
    hiitStreak7: hiitStats.streak7Milestones,
    hiitFinished: hiitStats.editionsFinished,
    duels: Number(row?.duel_wins ?? 0),
    contests: Number(row?.contest_count ?? 0),
  });
  const earned = gitgudEarned + bonus.total;
  const spent = Number(row?.spent_items ?? 0) + Number(row?.spent_treats ?? 0);
  return {
    earned,
    gitgudEarned,
    bonusEarned: bonus.total,
    breakdown: bonus.breakdown,
    spent,
    balance: Math.max(0, earned - spent),
  };
}

/** Per-request cached wallet summary so RootLayout + Home/Shop never duplicate the query. */
export const wallet = cache(async (userId: string): Promise<WalletSummary> => queryWallet(db, userId));

/** Per-request cached set of owned purchase IDs for `userId`. */
export const ownedItems = cache(async (userId: string) => {
  const rows = await db.select({ itemId: purchases.itemId }).from(purchases).where(eq(purchases.userId, userId));
  return new Set(rows.map((r) => r.itemId));
});

/** Cached ownership percentage per item across real verified PSUT members (5-minute TTL, coalesced cold fetches). */
const OWNERSHIP_CACHE_TTL_MS = 5 * 60_000;
type OwnershipStats = { totalMembers: number; pctByItem: Record<string, number> };
let ownershipCache: { expiresAt: number; data: OwnershipStats } | null = null;
let ownershipInFlight: Promise<OwnershipStats> | null = null;

export async function itemOwnershipStats(): Promise<OwnershipStats> {
  const now = Date.now();
  if (ownershipCache && ownershipCache.expiresAt > now) {
    return ownershipCache.data;
  }
  if (ownershipInFlight) return ownershipInFlight;
  ownershipInFlight = (async () => {
    try {
      const realMemberFilter = and(isNotNull(users.cfHandle), eq(users.banned, false), isNull(users.testExpiresAt));
      const [[memberRow], grouped] = await Promise.all([
        db.select({ n: count() }).from(users).where(realMemberFilter),
        db
          .select({ itemId: purchases.itemId, n: count() })
          .from(purchases)
          .innerJoin(users, eq(users.id, purchases.userId))
          .where(realMemberFilter)
          .groupBy(purchases.itemId),
      ]);
      const totalMembers = Math.max(1, memberRow?.n ?? 0);
      const pctByItem: Record<string, number> = {};
      for (const row of grouped) {
        pctByItem[row.itemId] = Math.min(100, Math.round((row.n / totalMembers) * 1000) / 10);
      }
      const data: OwnershipStats = { totalMembers, pctByItem };
      ownershipCache = { expiresAt: Date.now() + OWNERSHIP_CACHE_TTL_MS, data };
      return data;
    } finally {
      ownershipInFlight = null;
    }
  })();
  return ownershipInFlight;
}

/** Per-cat feeding count and most recent feeding timestamp for the Cat Shop UI. */
export async function catFeedingStats(userId: string): Promise<Record<string, { count: number; lastFedAt: string | null }>> {
  const rows = await db
    .select({
      catId: catFeedings.catId,
      n: count(),
      lastFedAt: sql<string | null>`max(${catFeedings.fedAt})::text`,
    })
    .from(catFeedings)
    .where(eq(catFeedings.userId, userId))
    .groupBy(catFeedings.catId);
  const out: Record<string, { count: number; lastFedAt: string | null }> = {};
  for (const r of rows) {
    out[r.catId] = { count: r.n, lastFedAt: r.lastFedAt };
  }
  return out;
}

/** Where a member stands on every kind of goal (for locked items and their progress bars). */
export async function goalProgress(userId: string): Promise<Record<GoalKind, number>> {
  const [[gitgudStats], [solved], [daily], days, [me], hiitStats] = await Promise.all([
    db
      .select({ n: count(), gp: sql<number>`coalesce(sum(${quests.gp}), 0)::int` })
      .from(quests)
      .where(and(eq(quests.userId, userId), eq(quests.status, "solved"))),
    db.select({ n: count() }).from(solves).where(eq(solves.userId, userId)),
    db.select({ n: count() }).from(dailySolves).where(eq(dailySolves.userId, userId)),
    db
      .selectDistinct({ day: sql<string>`to_char(${solves.solvedAt} at time zone ${TIME_ZONE}, 'YYYY-MM-DD')` })
      .from(solves)
      .where(eq(solves.userId, userId)),
    db.select({ rating: users.cfMaxRating, duels: users.duelWins }).from(users).where(eq(users.id, userId)),
    cachedHiitStatsForUser(userId),
  ]);
  return {
    gitguds: gitgudStats.n,
    solved: solved.n,
    daily: daily.n,
    streak: longestStreak(days.map((d) => d.day)),
    rating: me?.rating ?? 0,
    // Keep Level tied to Gitgud GP (same as Today / Profile), never inflated by shop bonuses.
    level: levelFor(gitgudStats.gp).level,
    duels: me?.duels ?? 0,
    hiit: hiitStats.totalSolved,
    hiit_streak: hiitStats.bestStreak,
  };
}

/** Average GP per gitgud (for "≈ N solves away"); a typical value until someone has solved a few. */
export async function gpPerGitgud(userId: string) {
  const [r] = await db
    .select({ avg: sql<number | null>`avg(${quests.gp})::float`, n: count() })
    .from(quests)
    .where(and(eq(quests.userId, userId), eq(quests.status, "solved")));
  return r.n >= 3 && r.avg ? Math.max(5, Math.round(r.avg)) : 25;
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Spendable GP inside a shop transaction (after its per-member lock), so two tabs can't spend the same points. */
async function lockedBalance(tx: Tx, userId: string, hiitCatalog: readonly HiitCatalogDay[]) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`shop:${userId}`}))`);
  const summary = await queryWallet(tx, userId, hiitCatalog);
  return summary.balance;
}

/**
 * Buy an item: one of each per member, paid from the wallet, if its goal is
 * reached. A per-member lock makes double clicks and two tabs safe. It's put
 * on right away (and unpinned if it was the pinned dream item).
 */
export async function buy(userId: string, itemId: string): Promise<Result> {
  const now = new Date(await serverNow());
  const item = shopCatalog(now).find((i) => i.id === itemId);
  if (!item) return { ok: false, code: "not_found", error: "That item doesn't exist." };
  if (!item.onSale) return { ok: false, code: "not_on_sale", error: "That one is only sold on its holiday. Come back then!" };
  if (item.goal) {
    const progress = await goalProgress(userId);
    if (progress[item.goal.kind] < item.goal.n) {
      return { ok: false, code: "goal_locked", error: "Reach its goal first: it's a trophy as much as a purchase." };
    }
  }
  const hiitCatalog = await loadNonDraftHiitCatalog();
  return db.transaction(async (tx) => {
    const balance = await lockedBalance(tx, userId, hiitCatalog);
    const [owned] = await tx.select({ id: purchases.id }).from(purchases).where(and(eq(purchases.userId, userId), eq(purchases.itemId, itemId)));
    if (owned) return { ok: false as const, code: "already_owned" as const, error: "You already have it." };
    if (balance < item.cost) {
      return {
        ok: false as const,
        code: "insufficient_gp" as const,
        gpShortfall: item.cost - balance,
        error: `You need ${item.cost - balance} more GP. Solve Daily Gud, HIIT, Gitguds, or Duels to earn GP!`,
      };
    }
    await tx.insert(purchases).values({ userId, itemId, price: item.cost });
    await tx
      .update(users)
      .set({
        equipped: sql`${users.equipped} || ${JSON.stringify({ [item.slot]: item.id })}::jsonb`,
        shopPrefs: clearPinnedIfMatches(item.id),
      })
      .where(eq(users.id, userId));
    return {
      ok: true as const,
      message: `${item.name} is yours, and it's on!`,
      meta: {
        rarity: item.rarity,
        price: item.cost,
        wasFeatured: item.featured,
        balanceAfter: balance - item.cost,
      },
    };
  });
}

/**
 * Open a mystery package: pay PACKAGE_PRICE for a random item you don't own
 * (odds in shop-catalog.ts) with fair Rare+ pity guaranteed every MYSTERY_PITY_THRESHOLD boxes.
 * The roll and atomic JSONB pity update happen under the per-user advisory lock.
 */
export async function openPackage(
  userId: string,
): Promise<{ ok: true; message: string; itemId: string; pityTriggered: boolean; nextPity: number } | { ok: false; error: string; code?: ShopErrorCode }> {
  const [nowMs, hiitCatalog] = await Promise.all([serverNow(), loadNonDraftHiitCatalog()]);
  const catalog = shopCatalog(new Date(nowMs));
  return db.transaction(async (tx) => {
    const balance = await lockedBalance(tx, userId, hiitCatalog);
    const [owned, [userRow]] = await Promise.all([
      tx.select({ itemId: purchases.itemId }).from(purchases).where(eq(purchases.userId, userId)),
      tx.select({ shopPrefs: users.shopPrefs }).from(users).where(eq(users.id, userId)).limit(1),
    ]);
    const currentPity = Math.max(0, Math.min(MYSTERY_PITY_THRESHOLD - 1, Number(userRow?.shopPrefs?.packagePity ?? 0) || 0));
    const pool = packagePool(catalog, new Set(owned.map((o) => o.itemId)));
    const { item, pityTriggered, nextPity } = pickFromPackageWithPity(pool, randomInt(2 ** 32) / 2 ** 32, currentPity);
    if (!item) {
      return { ok: false as const, code: "pool_empty" as const, error: "You already own everything a package can give. What a collection!" };
    }
    if (balance < PACKAGE_PRICE) {
      return {
        ok: false as const,
        code: "insufficient_gp" as const,
        error: `You need ${PACKAGE_PRICE - balance} more GP. Solve Daily Gud, HIIT, Gitguds, or Duels to earn GP!`,
      };
    }
    await tx.insert(purchases).values({ userId, itemId: item.id, price: PACKAGE_PRICE });
    await tx
      .update(users)
      .set({
        shopPrefs: sql`(${clearPinnedIfMatches(item.id)}) || ${JSON.stringify({ packagePity: nextPity })}::jsonb`,
      })
      .where(eq(users.id, userId));
    return {
      ok: true as const,
      message: pityTriggered ? `${item.name}! Rare+ pity triggered — it's yours.` : `${item.name}! It's yours.`,
      itemId: item.id,
      pityTriggered,
      nextPity,
    };
  });
}

/** Pin or clear 1 wishlist dream item (buyable on-sale Shop item) for progress tracking on Today & Shop. */
export async function pinShopItem(userId: string, itemId: string | null): Promise<Result> {
  if (itemId === null) {
    await db
      .update(users)
      .set({ shopPrefs: sql`coalesce(${users.shopPrefs}, '{}'::jsonb) - 'pinnedItemId'` })
      .where(eq(users.id, userId));
    return { ok: true, message: "Pinned goal cleared." };
  }
  const now = new Date(await serverNow());
  const item = shopCatalog(now).find((i) => i.id === itemId);
  if (!item) return { ok: false, code: "not_found", error: "That item doesn't exist." };
  if (!item.onSale) return { ok: false, code: "not_on_sale", error: "That limited item isn't on sale right now." };
  if (item.goal) {
    const progress = await goalProgress(userId);
    if (progress[item.goal.kind] < item.goal.n) {
      return { ok: false, code: "goal_locked", error: "Reach its trophy goal first before pinning it." };
    }
  }
  if ((await ownedItems(userId)).has(itemId)) {
    return { ok: false, code: "already_owned", error: "You already own that item!" };
  }
  await db
    .update(users)
    .set({ shopPrefs: sql`coalesce(${users.shopPrefs}, '{}'::jsonb) || ${JSON.stringify({ pinnedItemId: itemId })}::jsonb` })
    .where(eq(users.id, userId));
  return { ok: true, message: `Pinned ${item.name} as your Shop goal.` };
}

/** Buy a one-time Cat Shop unlock (premium outfit, special toy, or ultra-rare 4th/5th cat). */
export async function buyCatUnlock(userId: string, itemId: string): Promise<Result> {
  const item = catUnlockById(itemId);
  if (!item) return { ok: false, code: "not_found", error: "That cat item doesn't exist." };
  const hiitCatalog = await loadNonDraftHiitCatalog();
  return db.transaction(async (tx) => {
    const balance = await lockedBalance(tx, userId, hiitCatalog);
    const [owned] = await tx.select({ id: purchases.id }).from(purchases).where(and(eq(purchases.userId, userId), eq(purchases.itemId, itemId)));
    if (owned) return { ok: false as const, code: "already_owned" as const, error: "You already unlocked that!" };
    if (balance < item.price) {
      return {
        ok: false as const,
        code: "insufficient_gp" as const,
        error: `You need ${item.price - balance} more GP. Keep solving across the Arena!`,
      };
    }
    await tx.insert(purchases).values({ userId, itemId: item.id, price: item.price });
    await tx
      .update(users)
      .set({ shopPrefs: clearPinnedIfMatches(item.id) })
      .where(eq(users.id, userId));
    return {
      ok: true as const,
      message: item.kind === "cat" ? `${item.name} joined your cat crew!` : `${item.name} unlocked for your cats!`,
    };
  });
}

/** Buy a treat with GP and feed it to an unlocked cat (repeatable). */
export async function feedCat(userId: string, catId: string, treatId: string): Promise<Result> {
  if (!isCatId(catId)) return { ok: false, code: "invalid", error: "Unknown kitty." };
  const treat = catTreatById(treatId);
  if (!treat) return { ok: false, code: "not_found", error: "That treat isn't on the menu." };
  const hiitCatalog = await loadNonDraftHiitCatalog();
  return db.transaction(async (tx) => {
    const balance = await lockedBalance(tx, userId, hiitCatalog);
    const owned = await tx.select({ itemId: purchases.itemId }).from(purchases).where(eq(purchases.userId, userId));
    const unlocked = unlockedCatsFromOwned(owned.map((o) => o.itemId));
    if (!unlocked.includes(catId)) return { ok: false as const, code: "goal_locked" as const, error: `Unlock ${CATS[catId].name} in the Cat Shop first!` };
    if (balance < treat.price) return { ok: false as const, code: "insufficient_gp" as const, error: `You need ${treat.price - balance} more GP for ${treat.name}.` };
    await tx.insert(catFeedings).values({ userId, catId, treatId: treat.id, price: treat.price });
    return { ok: true as const, message: treat.reaction(CATS[catId].name) };
  });
}

/** Assign a personal outfit (or "random" / "none") to a specific cat in the member's wardrobe. */
export async function assignCatOutfit(userId: string, catId: CatId, choice: string): Promise<Result> {
  if (!isCatId(catId)) return { ok: false, code: "invalid", error: "Unknown kitty." };
  const owned = await ownedItems(userId);
  const unlockedCats = unlockedCatsFromOwned(owned);
  if (!unlockedCats.includes(catId)) return { ok: false, code: "goal_locked", error: `Unlock ${CATS[catId].name} first!` };
  const unlockedOutfits = unlockedOutfitsFromOwned(owned);
  if (!isValidWardrobeChoice(choice, unlockedOutfits)) return { ok: false, code: "goal_locked", error: "Unlock that outfit in the Cat Shop first." };
  await db
    .update(users)
    .set({ catWardrobe: sql`${users.catWardrobe} || ${JSON.stringify({ [catId]: choice })}::jsonb` })
    .where(eq(users.id, userId));
  return { ok: true, message: `${CATS[catId].name} is now set to ${formatOutfitChoiceLabel(choice)}!` };
}

/** Put on (or take off, with itemId null) something you own. */
export async function equip(userId: string, slot: Slot, itemId: string | null): Promise<Result> {
  if (itemId) {
    const item = shopItem(itemId);
    if (!item || item.slot !== slot) return { ok: false, code: "invalid", error: "That doesn't go there." };
    if (!(await ownedItems(userId)).has(itemId)) return { ok: false, code: "goal_locked", error: "Buy it first." };
    await db.update(users).set({ equipped: sql`${users.equipped} || ${JSON.stringify({ [slot]: itemId })}::jsonb` }).where(eq(users.id, userId));
    return { ok: true, message: `${item.name} is on.` };
  }
  await db.update(users).set({ equipped: sql`${users.equipped} - ${slot}` }).where(eq(users.id, userId));
  return { ok: true, message: "Taken off." };
}

export type { Equipped, ShopPrefs };
