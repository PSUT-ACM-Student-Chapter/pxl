"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireMember } from "@/lib/auth";
import { guardFeatureWrite } from "@/lib/policy";
import { isCatId } from "@/lib/cats";
import { trackServer } from "@/lib/posthog-server";
import { assignCatOutfit, buy, buyCatUnlock, equip, feedCat, openPackage, pinShopItem } from "@/lib/shop";
import type { Slot } from "@/lib/shop-catalog";

export type ShopResult = { ok: true; message: string } | { ok: false; error: string };

const SLOTS = ["frame", "skin", "name", "effect", "icon", "title", "banner", "backdrop", "badge", "celebration"] as const;

function refresh(handle: string | null) {
  revalidatePath("/shop");
  revalidatePath("/");
  if (handle) revalidatePath(`/u/${handle}`);
  revalidatePath("/leaderboard");
}

/** The shop's on/off and read-only switch (admin → feature policies), checked by every action that changes something. */
async function shopWritable(): Promise<{ ok: false; error: string } | null> {
  const gate = await guardFeatureWrite("shop");
  return gate.ok ? null : { ok: false, error: gate.error };
}

export async function buyItem(itemId: string): Promise<ShopResult> {
  const me = await requireMember();
  const closed = await shopWritable();
  if (closed) return closed;
  const id = z.string().min(1).max(60).safeParse(itemId);
  if (!id.success) return { ok: false, error: "That item doesn't exist." };
  const res = await buy(me.id, id.data);
  if (res.ok) {
    trackServer(
      me.id,
      "shop_item_purchased",
      {
        item_kind: "cosmetic",
        item_id: id.data,
        ...(res.meta
          ? {
              rarity: res.meta.rarity,
              price: res.meta.price,
              was_featured: res.meta.wasFeatured,
              balance_after: res.meta.balanceAfter,
            }
          : {}),
      },
      { isTestAccount: Boolean(me.testExpiresAt) },
    );
    refresh(me.cfHandle);
    return { ok: true, message: res.message };
  }
  trackServer(
    me.id,
    "shop_purchase_blocked",
    {
      item_kind: "cosmetic",
      item_id: id.data,
      reason: res.code === "insufficient_gp" ? "not_enough_gp" : (res.code ?? "blocked"),
      ...(res.gpShortfall != null ? { gp_shortfall: res.gpShortfall } : {}),
    },
    { isTestAccount: Boolean(me.testExpiresAt) },
  );
  return { ok: false, error: res.error };
}

export type PackageResult =
  | { ok: true; message: string; itemId: string; pityTriggered: boolean; nextPity: number }
  | { ok: false; error: string };

export async function openPackageAction(): Promise<PackageResult> {
  const me = await requireMember();
  const closed = await shopWritable();
  if (closed) return closed;
  const res = await openPackage(me.id);
  if (res.ok) {
    trackServer(
      me.id,
      "shop_item_purchased",
      { item_kind: "mystery_package", item_id: res.itemId, pity_triggered: res.pityTriggered },
      { isTestAccount: Boolean(me.testExpiresAt) },
    );
    refresh(me.cfHandle);
  } else {
    trackServer(me.id, "shop_purchase_blocked", { item_kind: "mystery_package", reason: res.code ?? "blocked" }, { isTestAccount: Boolean(me.testExpiresAt) });
  }
  return res;
}

export async function equipItem(slot: Slot, itemId: string | null): Promise<ShopResult> {
  const me = await requireMember();
  const closed = await shopWritable();
  if (closed) return closed;
  const s = z.enum(SLOTS).safeParse(slot);
  if (!s.success) return { ok: false, error: "That doesn't go there." };
  const parsedId = z.string().min(1).max(60).nullable().safeParse(itemId);
  if (!parsedId.success) return { ok: false, error: "That item doesn't exist." };
  const res = await equip(me.id, s.data, parsedId.data);
  if (res.ok) {
    trackServer(
      me.id,
      "shop_item_equipped",
      { slot: s.data, item_id: parsedId.data, action: parsedId.data ? "equip" : "unequip" },
      { isTestAccount: Boolean(me.testExpiresAt) },
    );
    refresh(me.cfHandle);
  }
  return res;
}

export async function pinShopItemAction(itemId: string | null): Promise<ShopResult> {
  const me = await requireMember();
  const closed = await shopWritable();
  if (closed) return closed;
  const parsed = z.string().min(1).max(60).nullable().safeParse(itemId);
  if (!parsed.success) return { ok: false, error: "Invalid item." };
  const res = await pinShopItem(me.id, parsed.data);
  if (res.ok) {
    revalidatePath("/shop");
    revalidatePath("/");
  }
  return res;
}

export async function buyCatUnlockAction(itemId: string): Promise<ShopResult> {
  const me = await requireMember();
  const closed = await shopWritable();
  if (closed) return closed;
  const id = z.string().min(1).max(60).safeParse(itemId);
  if (!id.success) return { ok: false, error: "That cat item doesn't exist." };
  const res = await buyCatUnlock(me.id, id.data);
  if (res.ok) {
    trackServer(me.id, "shop_item_purchased", { item_kind: "cat_unlock", item_id: id.data }, { isTestAccount: Boolean(me.testExpiresAt) });
    refresh(me.cfHandle);
  } else {
    trackServer(me.id, "shop_purchase_blocked", { item_kind: "cat_unlock", item_id: id.data, reason: res.code ?? "blocked" }, { isTestAccount: Boolean(me.testExpiresAt) });
  }
  return res;
}

export async function feedCatAction(catId: string, treatId: string): Promise<ShopResult> {
  const me = await requireMember();
  const closed = await shopWritable();
  if (closed) return closed;
  if (!isCatId(catId)) return { ok: false, error: "Unknown kitty." };
  const t = z.string().min(1).max(60).safeParse(treatId);
  if (!t.success) return { ok: false, error: "That treat isn't on the menu." };
  const res = await feedCat(me.id, catId, t.data);
  if (res.ok) {
    trackServer(me.id, "shop_item_purchased", { item_kind: "cat_treat", item_id: t.data }, { isTestAccount: Boolean(me.testExpiresAt) });
    refresh(me.cfHandle);
  }
  return res;
}

export async function assignCatOutfitAction(catId: string, choice: string): Promise<ShopResult> {
  const me = await requireMember();
  const closed = await shopWritable();
  if (closed) return closed;
  if (!isCatId(catId)) return { ok: false, error: "Unknown kitty." };
  const c = z.string().min(1).max(40).safeParse(choice);
  if (!c.success) return { ok: false, error: "Invalid outfit choice." };
  const res = await assignCatOutfit(me.id, catId, c.data);
  if (res.ok) refresh(me.cfHandle);
  return res;
}
