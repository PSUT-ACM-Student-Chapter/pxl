"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireMember } from "@/lib/auth";
import { buy, equip } from "@/lib/store";

export type StoreResult = { ok: true; message: string } | { ok: false; error: string } | null;

const refresh = () => {
  // Cosmetics show up on boards, profiles and the top bar.
  revalidatePath("/", "layout");
};

export async function buyItem(_prev: StoreResult, form: FormData): Promise<StoreResult> {
  const me = await requireMember();
  const r = await buy(me.id, z.string().min(1).max(60).parse(form.get("item")));
  refresh();
  return r;
}

export async function equipItem(_prev: StoreResult, form: FormData): Promise<StoreResult> {
  const me = await requireMember();
  const slot = z.enum(["frame", "skin", "effect", "title"]).parse(form.get("slot"));
  const item = String(form.get("item") ?? "") || null;
  const r = await equip(me.id, slot, item);
  refresh();
  return r;
}
