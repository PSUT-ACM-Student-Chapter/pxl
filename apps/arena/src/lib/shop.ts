import "server-only";
import { randomInt } from "node:crypto";
import { and, count, eq, sql } from "drizzle-orm";
import { catFeedings, dailySolves, db, purchases, quests, solves, users } from "@/db";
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
import { levelFor } from "./level";
import { holidaysOn, seasonOf } from "./look-fx";
import { dayKey, longestStreak, TIME_ZONE, weekStart } from "./scoring";
import { type Equipped, FEATURED_OFF, featuredIds, type GoalKind, PACKAGE_PRICE, packagePool, pickFromPackage, SHOP_ITEMS, type Slot, shopItem } from "./shop-catalog";

// The PXL shop (catalog: shop-catalog.ts). Your wallet is every GIT GUD point
// you've earned minus what you've spent; the scoreboards keep counting earned
// points, so buying never lowers anyone's rank.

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

/** Earned (all-time GP), spent (shop items + cat treats), and what's left to spend. */
export async function wallet(userId: string) {
  const [[earned], [spentItems], [spentTreats]] = await Promise.all([
    db.select({ n: sql<number>`coalesce(sum(${quests.gp}), 0)::int` }).from(quests).where(and(eq(quests.userId, userId), eq(quests.status, "solved"))),
    db.select({ n: sql<number>`coalesce(sum(${purchases.price}), 0)::int` }).from(purchases).where(eq(purchases.userId, userId)),
    db.select({ n: sql<number>`coalesce(sum(${catFeedings.price}), 0)::int` }).from(catFeedings).where(eq(catFeedings.userId, userId)),
  ]);
  const spent = spentItems.n + spentTreats.n;
  return { earned: earned.n, spent, balance: earned.n - spent };
}

export async function ownedItems(userId: string) {
  const rows = await db.select({ itemId: purchases.itemId }).from(purchases).where(eq(purchases.userId, userId));
  return new Set(rows.map((r) => r.itemId));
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
  const [[gitguds], [solved], [daily], days, [me], earned] = await Promise.all([
    db.select({ n: count() }).from(quests).where(and(eq(quests.userId, userId), eq(quests.status, "solved"))),
    db.select({ n: count() }).from(solves).where(eq(solves.userId, userId)),
    db.select({ n: count() }).from(dailySolves).where(eq(dailySolves.userId, userId)),
    db
      .selectDistinct({ day: sql<string>`to_char(${solves.solvedAt} at time zone ${TIME_ZONE}, 'YYYY-MM-DD')` })
      .from(solves)
      .where(eq(solves.userId, userId)),
    db.select({ rating: users.cfMaxRating, duels: users.duelWins }).from(users).where(eq(users.id, userId)),
    wallet(userId),
  ]);
  return {
    gitguds: gitguds.n,
    solved: solved.n,
    daily: daily.n,
    streak: longestStreak(days.map((d) => d.day)),
    rating: me?.rating ?? 0,
    level: levelFor(earned.earned).level,
    duels: me?.duels ?? 0,
  };
}

/** Average GP per gitgud (for "≈ N gitguds away"); a typical value until someone has solved a few. */
export async function gpPerGitgud(userId: string) {
  const [r] = await db
    .select({ avg: sql<number | null>`avg(${quests.gp})::float`, n: count() })
    .from(quests)
    .where(and(eq(quests.userId, userId), eq(quests.status, "solved")));
  return r.n >= 3 && r.avg ? Math.max(5, Math.round(r.avg)) : 25;
}

type Result = { ok: true; message: string } | { ok: false; error: string };
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Spendable GP inside a shop transaction (after its per-member lock), so two tabs can't spend the same points. */
async function lockedBalance(tx: Tx, userId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`shop:${userId}`}))`);
  const [[earned], [spentItems], [spentTreats]] = await Promise.all([
    tx.select({ n: sql<number>`coalesce(sum(${quests.gp}), 0)::int` }).from(quests).where(and(eq(quests.userId, userId), eq(quests.status, "solved"))),
    tx.select({ n: sql<number>`coalesce(sum(${purchases.price}), 0)::int` }).from(purchases).where(eq(purchases.userId, userId)),
    tx.select({ n: sql<number>`coalesce(sum(${catFeedings.price}), 0)::int` }).from(catFeedings).where(eq(catFeedings.userId, userId)),
  ]);
  return earned.n - spentItems.n - spentTreats.n;
}

/**
 * Buy an item: one of each per member, paid from the wallet, if its goal is
 * reached. A per-member lock makes double clicks and two tabs safe. It's put
 * on right away.
 */
export async function buy(userId: string, itemId: string): Promise<Result> {
  const item = shopCatalog().find((i) => i.id === itemId);
  if (!item) return { ok: false, error: "That item doesn't exist." };
  if (!item.onSale) return { ok: false, error: "That one is only sold on its holiday. Come back then!" };
  if (item.goal) {
    const progress = await goalProgress(userId);
    if (progress[item.goal.kind] < item.goal.n) return { ok: false, error: "Reach its goal first: it's a trophy as much as a purchase." };
  }
  return db.transaction(async (tx) => {
    const balance = await lockedBalance(tx, userId);
    const [owned] = await tx.select({ id: purchases.id }).from(purchases).where(and(eq(purchases.userId, userId), eq(purchases.itemId, itemId)));
    if (owned) return { ok: false as const, error: "You already have it." };
    if (balance < item.cost) return { ok: false as const, error: `You need ${item.cost - balance} more GP. Solve a few more gitguds!` };
    await tx.insert(purchases).values({ userId, itemId, price: item.cost });
    await tx.update(users).set({ equipped: sql`${users.equipped} || ${JSON.stringify({ [item.slot]: item.id })}::jsonb` }).where(eq(users.id, userId));
    return { ok: true as const, message: `${item.name} is yours, and it's on!` };
  });
}

/**
 * Open a mystery package: pay PACKAGE_PRICE for a random item you don't own
 * (odds in shop-catalog.ts). The roll happens here on the server. Unlike BUY,
 * the item isn't put on: the reveal offers PUT ON.
 */
export async function openPackage(userId: string): Promise<{ ok: true; message: string; itemId: string } | { ok: false; error: string }> {
  const catalog = shopCatalog();
  return db.transaction(async (tx) => {
    const balance = await lockedBalance(tx, userId);
    const owned = await tx.select({ itemId: purchases.itemId }).from(purchases).where(eq(purchases.userId, userId));
    const item = pickFromPackage(packagePool(catalog, new Set(owned.map((o) => o.itemId))), randomInt(2 ** 32) / 2 ** 32);
    if (!item) return { ok: false as const, error: "You already own everything a package can give. What a collection!" };
    if (balance < PACKAGE_PRICE) return { ok: false as const, error: `You need ${PACKAGE_PRICE - balance} more GP. Solve a few more gitguds!` };
    await tx.insert(purchases).values({ userId, itemId: item.id, price: PACKAGE_PRICE });
    return { ok: true as const, message: `${item.name}! It's yours.`, itemId: item.id };
  });
}

/** Buy a one-time Cat Shop unlock (premium outfit, special toy, or ultra-rare 4th/5th cat). */
export async function buyCatUnlock(userId: string, itemId: string): Promise<Result> {
  const item = catUnlockById(itemId);
  if (!item) return { ok: false, error: "That cat item doesn't exist." };
  return db.transaction(async (tx) => {
    const balance = await lockedBalance(tx, userId);
    const [owned] = await tx.select({ id: purchases.id }).from(purchases).where(and(eq(purchases.userId, userId), eq(purchases.itemId, itemId)));
    if (owned) return { ok: false as const, error: "You already unlocked that!" };
    if (balance < item.price) return { ok: false as const, error: `You need ${item.price - balance} more GP. Keep solving gitguds!` };
    await tx.insert(purchases).values({ userId, itemId: item.id, price: item.price });
    return {
      ok: true as const,
      message: item.kind === "cat" ? `${item.name} joined your cat crew!` : `${item.name} unlocked for your cats!`,
    };
  });
}

/** Buy a treat with GP and feed it to an unlocked cat (repeatable). */
export async function feedCat(userId: string, catId: string, treatId: string): Promise<Result> {
  if (!isCatId(catId)) return { ok: false, error: "Unknown kitty." };
  const treat = catTreatById(treatId);
  if (!treat) return { ok: false, error: "That treat isn't on the menu." };
  return db.transaction(async (tx) => {
    const balance = await lockedBalance(tx, userId);
    const owned = await tx.select({ itemId: purchases.itemId }).from(purchases).where(eq(purchases.userId, userId));
    const unlocked = unlockedCatsFromOwned(owned.map((o) => o.itemId));
    if (!unlocked.includes(catId)) return { ok: false as const, error: `Unlock ${CATS[catId].name} in the Cat Shop first!` };
    if (balance < treat.price) return { ok: false as const, error: `You need ${treat.price - balance} more GP for ${treat.name}.` };
    await tx.insert(catFeedings).values({ userId, catId, treatId: treat.id, price: treat.price });
    return { ok: true as const, message: treat.reaction(CATS[catId].name) };
  });
}

/** Assign a personal outfit (or "random" / "none") to a specific cat in the member's wardrobe. */
export async function assignCatOutfit(userId: string, catId: CatId, choice: string): Promise<Result> {
  if (!isCatId(catId)) return { ok: false, error: "Unknown kitty." };
  const owned = await ownedItems(userId);
  const unlockedCats = unlockedCatsFromOwned(owned);
  if (!unlockedCats.includes(catId)) return { ok: false, error: `Unlock ${CATS[catId].name} first!` };
  const unlockedOutfits = unlockedOutfitsFromOwned(owned);
  if (!isValidWardrobeChoice(choice, unlockedOutfits)) return { ok: false, error: "Unlock that outfit in the Cat Shop first." };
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
    if (!item || item.slot !== slot) return { ok: false, error: "That doesn't go there." };
    if (!(await ownedItems(userId)).has(itemId)) return { ok: false, error: "Buy it first." };
    await db.update(users).set({ equipped: sql`${users.equipped} || ${JSON.stringify({ [slot]: itemId })}::jsonb` }).where(eq(users.id, userId));
    return { ok: true, message: `${item.name} is on.` };
  }
  await db.update(users).set({ equipped: sql`${users.equipped} - ${slot}` }).where(eq(users.id, userId));
  return { ok: true, message: "Taken off." };
}

export type { Equipped };
