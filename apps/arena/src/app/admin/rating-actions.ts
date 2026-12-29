"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db, tournaments } from "@/db";
import {
  previewGlobalRecompute,
  previewSourceRatingEvent,
  publishSourceRatingEvent,
  recomputeAllRatingsWithCurrentConfig,
  saveArenaRatingConfig,
  voidSourceRatingEvent,
  type RatingEventPreview,
} from "@/lib/arena-rating";
import { requireUser } from "@/lib/auth";
import { hasIcpcPermission } from "@/lib/icpc";
import { guardFeatureWrite, policyForUser, requireCapability } from "@/lib/policy";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_REVALIDATE_HREF_RE = /^\/(?:icpc\/[a-z0-9-]+(?:\/admin)?|tournaments\/[0-9a-f-]{36})$/i;

function isValidSourceType(v: unknown): v is "icpc" | "tournament" {
  return v === "icpc" || v === "tournament";
}

function isValidUuid(v: unknown): v is string {
  return typeof v === "string" && UUID_RE.test(v);
}

function revalidateRatingPaths(extraHref?: string) {
  revalidatePath("/admin");
  revalidatePath("/leaderboard");
  revalidatePath("/icpc");
  revalidatePath("/tournaments");
  if (typeof extraHref === "string" && SAFE_REVALIDATE_HREF_RE.test(extraHref)) {
    revalidatePath(extraHref);
    if (extraHref.startsWith("/icpc/") && !extraHref.endsWith("/admin")) {
      revalidatePath(`${extraHref}/admin`);
    }
  }
}

export async function saveArenaRatingConfigAction(rawConfig: unknown) {
  const { user: actor } = await requireCapability("ratings.manage");
  const write = await guardFeatureWrite("arena_ratings");
  if (!write.ok) return { ok: false as const, error: write.error };
  const res = await saveArenaRatingConfig(actor, rawConfig);
  if (res.ok) revalidateRatingPaths();
  return res;
}

export async function previewGlobalRecomputeAction() {
  await requireCapability("ratings.manage");
  try {
    const data = await previewGlobalRecompute();
    return { ok: true as const, ...data };
  } catch (err) {
    return { ok: false as const, error: err instanceof Error ? err.message : "Could not preview recompute." };
  }
}

export async function recomputeAllRatingsAction() {
  const { user: actor } = await requireCapability("ratings.manage");
  const write = await guardFeatureWrite("arena_ratings");
  if (!write.ok) return { ok: false as const, error: write.error };
  const res = await recomputeAllRatingsWithCurrentConfig(actor);
  if (res.ok) revalidateRatingPaths();
  return res;
}

export async function previewSourceRatingAction(
  sourceType: "icpc" | "tournament",
  sourceId: string,
): Promise<{ ok: true; preview: RatingEventPreview } | { ok: false; error: string }> {
  if (!isValidSourceType(sourceType) || !isValidUuid(sourceId)) {
    return { ok: false, error: "Invalid rating source reference." };
  }
  const user = await requireUser();
  const policy = await policyForUser(user);
  let allowed = policy.can("ratings.manage");
  if (!allowed && sourceType === "icpc") {
    allowed = await hasIcpcPermission(user, "icpc.manage", sourceId);
  } else if (!allowed && sourceType === "tournament") {
    if (policy.can("tournaments.manage")) {
      allowed = true;
    } else {
      const [row] = await db
        .select({ createdBy: tournaments.createdBy })
        .from(tournaments)
        .where(eq(tournaments.id, sourceId))
        .limit(1);
      allowed = Boolean(row && row.createdBy === user.id);
    }
  }
  if (!allowed) {
    return { ok: false, error: "You do not have permission to preview ratings for this event." };
  }
  const res = await previewSourceRatingEvent(sourceType, sourceId);
  if (!res.ok) return res;
  return { ok: true, preview: res.preview };
}

export async function publishSourceRatingAction(
  sourceType: "icpc" | "tournament",
  sourceId: string,
  revalidateHref?: string,
  announceDiscord = true,
): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  if (!isValidSourceType(sourceType) || !isValidUuid(sourceId)) {
    return { ok: false, error: "Invalid rating source reference." };
  }
  const { user: actor } = await requireCapability("ratings.manage");
  const write = await guardFeatureWrite("arena_ratings");
  if (!write.ok) return { ok: false, error: write.error };
  const safePublicPath =
    typeof revalidateHref === "string" && SAFE_REVALIDATE_HREF_RE.test(revalidateHref)
      ? revalidateHref.replace(/\/admin$/i, "")
      : undefined;
  const res = await publishSourceRatingEvent(actor, sourceType, sourceId, {
    announceDiscord,
    path: safePublicPath,
  });
  if (!res.ok) return res;
  revalidateRatingPaths(revalidateHref);
  return {
    ok: true,
    message: `Published Arena Ratings for ${res.ratedCount} participant${res.ratedCount === 1 ? "" : "s"} (replayed ${res.totalEvents} total event${res.totalEvents === 1 ? "" : "s"})${res.announced ? " and posted highlights to Discord." : "."}`,
  };
}

export async function voidSourceRatingAction(
  sourceType: "icpc" | "tournament",
  sourceId: string,
  revalidateHref?: string,
): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  if (!isValidSourceType(sourceType) || !isValidUuid(sourceId)) {
    return { ok: false, error: "Invalid rating source reference." };
  }
  const { user: actor } = await requireCapability("ratings.manage");
  const write = await guardFeatureWrite("arena_ratings");
  if (!write.ok) return { ok: false, error: write.error };
  const res = await voidSourceRatingEvent(actor, sourceType, sourceId);
  if (!res.ok) return res;
  revalidateRatingPaths(revalidateHref);
  return {
    ok: true,
    message: `Voided ratings for this event and replayed ${res.totalEvents} remaining event${res.totalEvents === 1 ? "" : "s"}.`,
  };
}
