"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireMember } from "@/lib/auth";
import { guardFeatureWrite } from "@/lib/policy";
import { buy, equip, openPackage } from "@/lib/shop";
import type { Slot } from "@/lib/shop-catalog";

export type ShopResult = { ok: true; message: string } | { ok: false; error: string };

const SLOTS = ["frame", "skin", "name", "effect", "icon", "title", "banner", "backdrop", "badge"] as const;

function refresh(handle: string | null) {
  revalidatePath("/shop");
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
  if (res.ok) refresh(me.cfHandle);
  return res;
}

export type PackageResult = { ok: true; message: string; itemId: string } | { ok: false; error: string };

export async function openPackageAction(): Promise<PackageResult> {
  const me = await requireMember();
  const closed = await shopWritable();
  if (closed) return closed;
  const res = await openPackage(me.id);
  if (res.ok) refresh(me.cfHandle);
  return res;
}

export async function equipItem(slot: Slot, itemId: string | null): Promise<ShopResult> {
  const me = await requireMember();
  const closed = await shopWritable();
  if (closed) return closed;
  const s = z.enum(SLOTS).safeParse(slot);
  if (!s.success) return { ok: false, error: "That doesn't go there." };
  const res = await equip(me.id, s.data, itemId);
  if (res.ok) refresh(me.cfHandle);
  return res;
}
