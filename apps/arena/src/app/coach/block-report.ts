"use server";

import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { serverNow } from "@/lib/clock";
import { getBlockReport } from "@/lib/coaching";
import { checkFeature } from "@/lib/policy";

const uuid = z.string().uuid();

/** Read-only server action loading a single started block's during-vs-before progress report on demand. */
export async function loadBlockReportAction(pairId: string, blockId: string) {
  const decision = await checkFeature("coaching");
  if (!decision.visible) {
    return { error: decision.message || "Coaching is currently unavailable." } as const;
  }
  const me = await requireUser();
  const parsed = z.object({ pairId: uuid, blockId: uuid }).safeParse({ pairId, blockId });
  if (!parsed.success) return { error: "Invalid block." } as const;
  return getBlockReport(me, parsed.data.pairId, parsed.data.blockId, new Date(await serverNow()));
}
