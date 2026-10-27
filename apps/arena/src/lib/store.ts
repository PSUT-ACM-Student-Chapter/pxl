import "server-only";
import { and, desc, eq, sql } from "drizzle-orm";
import { db, purchases, quests, users } from "@/db";
import { api, discordConfigured, getDiscordConfig, saveDiscordConfig } from "./discord";
import { holidaysOn } from "./looks";
import { getKv, setKv } from "./sync";
import { type Equipped, type PerkItem, type Slot, STORE_ITEMS, type StoreItem, storeItem } from "./store-catalog";

// The GIT GUD store (catalog: store-catalog.ts). Your wallet is every GIT GUD
// point you've earned minus what you've spent; the leaderboards keep counting
// earned points, so buying never lowers anyone's rank.

type Settings = Record<string, { price?: number; hidden?: boolean }>;
const SETTINGS_KEY = "store:settings";

async function settings(): Promise<Settings> {
  try {
    return JSON.parse((await getKv(SETTINGS_KEY)) ?? "{}") as Settings;
  } catch {
    return {};
  }
}

/**
 * Every item with its current price and whether it's for sale (admins can change
 * both). Event items are only for sale on their holidays (`limited` while they are).
 */
export async function storeCatalog(now = Date.now()) {
  const s = await settings();
  const today = holidaysOn(now);
  return STORE_ITEMS.map((i) => {
    const inSeason = !i.event || i.event.some((h) => today.includes(h));
    const adminHidden = Boolean(s[i.id]?.hidden);
    return { ...i, price: s[i.id]?.price ?? i.price, adminHidden, hidden: adminHidden || !inSeason, limited: Boolean(i.event) && inSeason };
  });
}
export type CatalogItem = Awaited<ReturnType<typeof storeCatalog>>[number];

export async function saveItemSettings(itemId: string, patch: { price?: number; hidden?: boolean }) {
  const s = await settings();
  s[itemId] = { ...s[itemId], ...patch };
  await setKv(SETTINGS_KEY, JSON.stringify(s));
}

/** Earned (all-time GIT GUD points), spent, and what's left. */
export async function wallet(userId: string) {
  const [[earned], [spent]] = await Promise.all([
    db.select({ n: sql<number>`coalesce(sum(${quests.gp}), 0)::int` }).from(quests).where(and(eq(quests.userId, userId), eq(quests.status, "solved"))),
    db.select({ n: sql<number>`coalesce(sum(${purchases.price}), 0)::int` }).from(purchases).where(eq(purchases.userId, userId)),
  ]);
  return { earned: earned.n, spent: spent.n, balance: earned.n - spent.n };
}

export async function ownedItems(userId: string) {
  const rows = await db.select({ itemId: purchases.itemId }).from(purchases).where(eq(purchases.userId, userId));
  return new Set(rows.map((r) => r.itemId));
}

/** How many badges a member can pin (3, or 4 with the extra slot). */
export async function showcaseLimit(userId: string) {
  return (await ownedItems(userId)).has("perk-badge-slot") ? 4 : 3;
}

type Result = { ok: true; message: string } | { ok: false; error: string };

/**
 * Buy an item: one of each per member, paid from the wallet. A per-member
 * lock makes double clicks and two tabs safe. Cosmetics are put on right away.
 */
export async function buy(userId: string, itemId: string): Promise<Result> {
  const item = (await storeCatalog()).find((i) => i.id === itemId);
  if (!item || item.hidden) return { ok: false, error: item?.event ? "That one is only sold on its holiday. Come back then!" : "That item isn't for sale." };
  const outcome = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`store:${userId}`}))`);
    const [owned] = await tx.select({ id: purchases.id }).from(purchases).where(and(eq(purchases.userId, userId), eq(purchases.itemId, itemId)));
    if (owned) return { ok: false as const, error: "You already have it." };
    const [[earned], [spent]] = await Promise.all([
      tx.select({ n: sql<number>`coalesce(sum(${quests.gp}), 0)::int` }).from(quests).where(and(eq(quests.userId, userId), eq(quests.status, "solved"))),
      tx.select({ n: sql<number>`coalesce(sum(${purchases.price}), 0)::int` }).from(purchases).where(eq(purchases.userId, userId)),
    ]);
    const balance = earned.n - spent.n;
    if (balance < item.price) return { ok: false as const, error: `You need ${item.price - balance} more GP. Solve a few more gitguds!` };
    await tx.insert(purchases).values({ userId, itemId, price: item.price });
    if (item.kind !== "perk") {
      await tx.update(users).set({ equipped: sql`${users.equipped} || ${JSON.stringify({ [item.kind]: item.id })}::jsonb` }).where(eq(users.id, userId));
    }
    return { ok: true as const, message: `${item.name} is yours${item.kind !== "perk" ? " and it's on" : ""}!` };
  });
  if (outcome.ok && item.kind === "perk" && item.perk === "discord-role") await syncStoreRoles(userId).catch(() => {});
  return outcome;
}

/** Put on (or take off, with itemId null) a cosmetic you own. */
export async function equip(userId: string, slot: Slot, itemId: string | null): Promise<Result> {
  if (itemId) {
    const item = storeItem(itemId);
    if (!item || item.kind !== slot) return { ok: false, error: "That doesn't go there." };
    if (!(await ownedItems(userId)).has(itemId)) return { ok: false, error: "Buy it first." };
    await db.update(users).set({ equipped: sql`${users.equipped} || ${JSON.stringify({ [slot]: itemId })}::jsonb` }).where(eq(users.id, userId));
    return { ok: true, message: `${item.name} is on.` };
  }
  await db.update(users).set({ equipped: sql`${users.equipped} - ${slot}` }).where(eq(users.id, userId));
  return { ok: true, message: "Taken off." };
}

/** Admins: undo a purchase (the points go back to the wallet, the item comes off). */
export async function refund(purchaseId: string) {
  const [p] = await db.delete(purchases).where(eq(purchases.id, purchaseId)).returning();
  if (!p) return null;
  const item = storeItem(p.itemId);
  if (item && item.kind !== "perk") {
    await db.update(users).set({ equipped: sql`case when ${users.equipped} ->> ${item.kind} = ${item.id} then ${users.equipped} - ${item.kind} else ${users.equipped} end` }).where(eq(users.id, p.userId));
  }
  if (item?.kind === "perk" && item.perk === "badge-slot") {
    await db.update(users).set({ showcase: sql`${users.showcase}[1:3]` }).where(eq(users.id, p.userId));
  }
  if (item?.kind === "perk" && item.perk === "discord-role") await syncStoreRoles(p.userId).catch(() => {});
  return p;
}

export async function recentPurchases(limit = 50) {
  return db
    .select({ id: purchases.id, itemId: purchases.itemId, price: purchases.price, at: purchases.at, handle: users.cfHandle, email: users.email })
    .from(purchases)
    .innerJoin(users, eq(users.id, purchases.userId))
    .orderBy(desc(purchases.at))
    .limit(limit);
}

export async function salesByItem() {
  const rows = await db.select({ itemId: purchases.itemId, n: sql<number>`count(*)::int` }).from(purchases).groupBy(purchases.itemId);
  return new Map(rows.map((r) => [r.itemId, r.n]));
}

// ---------------------------------------------------------------------------
// Discord roles sold in the store
// ---------------------------------------------------------------------------

/** The Discord role for a store perk, created the first time it's needed. */
async function storeRole(item: PerkItem) {
  const config = await getDiscordConfig();
  if (!config.guildId || !item.role) return null;
  const known = config.storeRoles[item.id];
  const roles = await api<{ id: string; name: string }[]>(`/guilds/${config.guildId}/roles`);
  const found = roles.find((r) => r.id === known) ?? roles.find((r) => r.name === item.role!.name);
  const role = found ?? (await api<{ id: string }>(`/guilds/${config.guildId}/roles`, { method: "POST", body: { name: item.role.name, color: item.role.color, hoist: false, mentionable: false, permissions: "0" } }));
  if (role.id !== known) await saveDiscordConfig({ storeRoles: { ...config.storeRoles, [item.id]: role.id } });
  return { guildId: config.guildId, roleId: role.id };
}

/** Give a member the Discord roles they bought (and take away refunded ones). Needs their Discord linked. */
export async function syncStoreRoles(userId: string) {
  if (!discordConfigured()) return;
  const [m] = await db.select({ discordId: users.discordId }).from(users).where(eq(users.id, userId));
  if (!m?.discordId) return;
  const owned = await ownedItems(userId);
  for (const item of STORE_ITEMS) {
    if (item.kind !== "perk" || item.perk !== "discord-role") continue;
    const r = await storeRole(item);
    if (!r) continue;
    await api(`/guilds/${r.guildId}/members/${m.discordId}/roles/${r.roleId}`, { method: owned.has(item.id) ? "PUT" : "DELETE" }).catch(() => {});
  }
}

export type { Equipped, StoreItem };
