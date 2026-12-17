"use server";

import { and, eq, inArray, isNull, or } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db, icpcPrintJobs } from "@/db";
import { requireUser } from "@/lib/auth";
import { getIcpcContestBySlug, hasAnyIcpcPermission, UUID_RE } from "@/lib/icpc";
import { invalidateBalloonQueueCache } from "@/lib/icpc-balloons";

type PrintActionResult<T = undefined> =
  | (T extends undefined ? { ok: true; message: string } : { ok: true; message: string; data: T })
  | { ok: false; error: string };

async function authorizeRunner(slug: string) {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false as const, error: "Contest not found." };
  const allowed = await hasAnyIcpcPermission(
    user,
    ["icpc.balloons.run", "icpc.balloons.manage", "icpc.judge", "icpc.manage"],
    contest.id,
  );
  if (!allowed) return { ok: false as const, error: "Permission denied." };
  const canOverride = await hasAnyIcpcPermission(
    user,
    ["icpc.balloons.manage", "icpc.manage"],
    contest.id,
  );
  return { ok: true as const, user, contest, canOverride };
}

export async function claimPrintJobAction(
  slug: string,
  jobId: string,
): Promise<PrintActionResult<{ code: string }>> {
  if (!UUID_RE.test(jobId)) return { ok: false, error: "Invalid print job ID." };
  const auth = await authorizeRunner(slug);
  if (!auth.ok) return { ok: false, error: auth.error };

  const [updated] = await db
    .update(icpcPrintJobs)
    .set({
      status: "printing",
      claimedBy: auth.user.id,
      claimedAt: new Date(),
    })
    .where(
      and(
        eq(icpcPrintJobs.id, jobId),
        eq(icpcPrintJobs.contestId, auth.contest.id),
        eq(icpcPrintJobs.status, "queued"),
      ),
    )
    .returning({ id: icpcPrintJobs.id, code: icpcPrintJobs.code });

  if (!updated) {
    return { ok: false, error: "This print job was already claimed or completed." };
  }
  invalidateBalloonQueueCache(auth.contest.id);
  revalidatePath(`/icpc/${slug}/print-queue`);
  return { ok: true, message: "Print job claimed.", data: { code: updated.code } };
}

export async function deliverPrintJobAction(slug: string, jobId: string): Promise<PrintActionResult> {
  if (!UUID_RE.test(jobId)) return { ok: false, error: "Invalid print job ID." };
  const auth = await authorizeRunner(slug);
  if (!auth.ok) return { ok: false, error: auth.error };

  const ownerGuard = auth.canOverride
    ? inArray(icpcPrintJobs.status, ["queued", "printing"])
    : or(
        eq(icpcPrintJobs.status, "queued"),
        and(
          eq(icpcPrintJobs.status, "printing"),
          or(eq(icpcPrintJobs.claimedBy, auth.user.id), isNull(icpcPrintJobs.claimedBy)),
        ),
      );

  const updated = await db
    .update(icpcPrintJobs)
    .set({
      status: "delivered",
      deliveredBy: auth.user.id,
      deliveredAt: new Date(),
    })
    .where(and(eq(icpcPrintJobs.id, jobId), eq(icpcPrintJobs.contestId, auth.contest.id), ownerGuard))
    .returning({ id: icpcPrintJobs.id });

  if (updated.length === 0) {
    return { ok: false, error: "Cannot mark delivered (claimed by another runner or already finalized)." };
  }
  invalidateBalloonQueueCache(auth.contest.id);
  revalidatePath(`/icpc/${slug}/print-queue`);
  return { ok: true, message: "Marked as delivered." };
}

export async function releasePrintJobAction(slug: string, jobId: string): Promise<PrintActionResult> {
  if (!UUID_RE.test(jobId)) return { ok: false, error: "Invalid print job ID." };
  const auth = await authorizeRunner(slug);
  if (!auth.ok) return { ok: false, error: auth.error };

  const predicates = [
    eq(icpcPrintJobs.id, jobId),
    eq(icpcPrintJobs.contestId, auth.contest.id),
    eq(icpcPrintJobs.status, "printing"),
  ];
  if (!auth.canOverride) {
    predicates.push(or(eq(icpcPrintJobs.claimedBy, auth.user.id), isNull(icpcPrintJobs.claimedBy))!);
  }

  const updated = await db
    .update(icpcPrintJobs)
    .set({ status: "queued", claimedBy: null, claimedAt: null })
    .where(and(...predicates))
    .returning({ id: icpcPrintJobs.id });

  if (updated.length === 0) {
    return { ok: false, error: "Cannot release (already delivered, cancelled, or owned by another runner)." };
  }
  invalidateBalloonQueueCache(auth.contest.id);
  revalidatePath(`/icpc/${slug}/print-queue`);
  return { ok: true, message: "Returned to queue." };
}

export async function cancelPrintJobAction(slug: string, jobId: string): Promise<PrintActionResult> {
  if (!UUID_RE.test(jobId)) return { ok: false, error: "Invalid print job ID." };
  const auth = await authorizeRunner(slug);
  if (!auth.ok) return { ok: false, error: auth.error };

  const ownerGuard = auth.canOverride
    ? inArray(icpcPrintJobs.status, ["queued", "printing"])
    : or(
        eq(icpcPrintJobs.status, "queued"),
        and(
          eq(icpcPrintJobs.status, "printing"),
          or(eq(icpcPrintJobs.claimedBy, auth.user.id), isNull(icpcPrintJobs.claimedBy)),
        ),
      );

  const updated = await db
    .update(icpcPrintJobs)
    .set({ status: "cancelled" })
    .where(and(eq(icpcPrintJobs.id, jobId), eq(icpcPrintJobs.contestId, auth.contest.id), ownerGuard))
    .returning({ id: icpcPrintJobs.id });

  if (updated.length === 0) {
    return { ok: false, error: "Cannot cancel (claimed by another runner or already finalized)." };
  }
  invalidateBalloonQueueCache(auth.contest.id);
  revalidatePath(`/icpc/${slug}/print-queue`);
  return { ok: true, message: "Print job cancelled." };
}
