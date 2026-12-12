import "server-only";
import { and, desc, eq, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { db, lectures, reviews, roles, trainers } from "@/db";
import { invalidatePolicyCache } from "./policy";
import { reviewsTrashCutoff } from "./trash";

export type ReviewsTrashEntry =
  | {
      kind: "lecture";
      id: string;
      title: string;
      subtitle: string;
      deletedAt: Date;
      trainerId: string;
    }
  | {
      kind: "review";
      id: string;
      title: string;
      subtitle: string;
      deletedAt: Date;
      lectureId: string;
    }
  | {
      kind: "trainer";
      id: string;
      title: string;
      subtitle: string;
      deletedAt: Date;
    }
  | {
      kind: "role";
      id: string;
      title: string;
      subtitle: string;
      deletedAt: Date;
    };

/** Permanently delete trashed Reviews items older than 30 days. */
export async function purgeExpiredReviewsTrash(now = new Date()) {
  const cutoff = reviewsTrashCutoff(now);
  await Promise.all([
    db.delete(reviews).where(and(isNotNull(reviews.deletedAt), lte(reviews.deletedAt, cutoff))),
    db.delete(lectures).where(and(isNotNull(lectures.deletedAt), lte(lectures.deletedAt, cutoff))),
    db.delete(trainers).where(and(isNotNull(trainers.deletedAt), lte(trainers.deletedAt, cutoff))),
    db.delete(roles).where(and(isNotNull(roles.deletedAt), lte(roles.deletedAt, cutoff))),
  ]);
}

/** List all trashed items for the Admin Unified Trash page (newest first). */
export async function listAdminTrash({ includeRoles = true }: { includeRoles?: boolean } = {}): Promise<ReviewsTrashEntry[]> {
  const [trashedLectures, trashedReviews, trashedTrainers, trashedRoles] = await Promise.all([
    db
      .select({
        id: lectures.id,
        title: lectures.title,
        trainerId: lectures.trainerId,
        trainerName: trainers.name,
        reviewCount: lectures.reviewCount,
        deletedAt: lectures.deletedAt,
      })
      .from(lectures)
      .innerJoin(trainers, eq(trainers.id, lectures.trainerId))
      .where(isNotNull(lectures.deletedAt))
      .orderBy(desc(lectures.deletedAt))
      .limit(100),
    db
      .select({
        id: reviews.id,
        lectureId: reviews.lectureId,
        lectureTitle: lectures.title,
        overall: reviews.overall,
        deletedAt: reviews.deletedAt,
      })
      .from(reviews)
      .innerJoin(lectures, eq(lectures.id, reviews.lectureId))
      .where(isNotNull(reviews.deletedAt))
      .orderBy(desc(reviews.deletedAt))
      .limit(100),
    db
      .select({
        id: trainers.id,
        name: trainers.name,
        email: trainers.email,
        deletedAt: trainers.deletedAt,
      })
      .from(trainers)
      .where(isNotNull(trainers.deletedAt))
      .orderBy(desc(trainers.deletedAt))
      .limit(100),
    includeRoles
      ? db
          .select({
            slug: roles.slug,
            name: roles.name,
            deletedAt: roles.deletedAt,
          })
          .from(roles)
          .where(isNotNull(roles.deletedAt))
          .orderBy(desc(roles.deletedAt))
          .limit(50)
      : Promise.resolve([]),
  ]);

  const entries: ReviewsTrashEntry[] = [
    ...trashedLectures
      .filter((l): l is typeof l & { deletedAt: Date } => l.deletedAt !== null)
      .map((l) => ({
        kind: "lecture" as const,
        id: l.id,
        title: l.title,
        subtitle: `${l.trainerName} · ${l.reviewCount} review${l.reviewCount === 1 ? "" : "s"}`,
        deletedAt: l.deletedAt,
        trainerId: l.trainerId,
      })),
    ...trashedReviews
      .filter((r): r is typeof r & { deletedAt: Date } => r.deletedAt !== null)
      .map((r) => ({
        kind: "review" as const,
        id: r.id,
        title: `Review on "${r.lectureTitle}"`,
        subtitle: `Overall ${r.overall}/5`,
        deletedAt: r.deletedAt,
        lectureId: r.lectureId,
      })),
    ...trashedTrainers
      .filter((t): t is typeof t & { deletedAt: Date } => t.deletedAt !== null)
      .map((t) => ({
        kind: "trainer" as const,
        id: t.id,
        title: t.name,
        subtitle: t.email || "No login email",
        deletedAt: t.deletedAt,
      })),
    ...trashedRoles.flatMap((r) =>
      r.deletedAt
        ? [
            {
              kind: "role" as const,
              id: r.slug,
              title: r.name,
              subtitle: `slug: ${r.slug}`,
              deletedAt: r.deletedAt,
            },
          ]
        : [],
    ),
  ];

  entries.sort((a, b) => b.deletedAt.getTime() - a.deletedAt.getTime());
  return entries;
}

/** List trashed lectures belonging to a single trainer (for the Trainer portal per-feature Trash). */
export async function listTrainerTrashedLectures(trainerId: string) {
  return db
    .select({
      id: lectures.id,
      title: lectures.title,
      level: lectures.level,
      deletedAt: lectures.deletedAt,
    })
    .from(lectures)
    .where(and(eq(lectures.trainerId, trainerId), isNotNull(lectures.deletedAt)))
    .orderBy(desc(lectures.deletedAt))
    .limit(50);
}

/** Count trashed reviews for a specific lecture (for the Lecture detail per-feature Trash notice). */
export async function countLectureTrashedReviews(lectureId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)`.mapWith(Number) })
    .from(reviews)
    .where(and(eq(reviews.lectureId, lectureId), isNotNull(reviews.deletedAt)));
  return row?.n ?? 0;
}

/** Restore a single trashed item (caller must have already verified authorization!). */
export async function restoreReviewsItem(
  kind: "lecture" | "review" | "trainer" | "role",
  id: string,
): Promise<{ ok: boolean; label?: string; message?: string }> {
  if (kind === "lecture") {
    const [restored] = await db
      .update(lectures)
      .set({ deletedAt: null })
      .where(and(eq(lectures.id, id), isNotNull(lectures.deletedAt)))
      .returning({ title: lectures.title });
    return restored ? { ok: true, label: restored.title } : { ok: false };
  }
  if (kind === "review") {
    return db.transaction(async (tx) => {
      const [target] = await tx
        .select({ id: reviews.id, lectureId: reviews.lectureId })
        .from(reviews)
        .where(and(eq(reviews.id, id), isNotNull(reviews.deletedAt)));
      if (!target) return { ok: false };
      const [lecture] = await tx
        .select({ id: lectures.id, deletedAt: lectures.deletedAt, attendance: lectures.attendance, reviewCount: lectures.reviewCount })
        .from(lectures)
        .where(eq(lectures.id, target.lectureId));
      if (!lecture || lecture.deletedAt !== null) {
        return { ok: false, message: "Restore the parent lecture before restoring this review." };
      }
      if (lecture.attendance !== null && lecture.reviewCount >= lecture.attendance) {
        return { ok: false, message: "Cannot restore review: lecture has already reached its attendance cap." };
      }
      const [restored] = await tx
        .update(reviews)
        .set({ deletedAt: null })
        .where(and(eq(reviews.id, id), isNotNull(reviews.deletedAt)))
        .returning({ lectureId: reviews.lectureId });
      if (!restored) return { ok: false };
      await tx
        .update(lectures)
        .set({ reviewCount: sql`${lectures.reviewCount} + 1` })
        .where(and(eq(lectures.id, restored.lectureId), isNull(lectures.deletedAt)));
      return { ok: true, label: "review" };
    });
  }
  if (kind === "trainer") {
    const [restored] = await db
      .update(trainers)
      .set({ deletedAt: null })
      .where(and(eq(trainers.id, id), isNotNull(trainers.deletedAt)))
      .returning({ name: trainers.name });
    return restored ? { ok: true, label: restored.name } : { ok: false };
  }
  if (kind === "role") {
    const [restored] = await db
      .update(roles)
      .set({ deletedAt: null, updatedAt: new Date() })
      .where(and(eq(roles.slug, id), isNotNull(roles.deletedAt)))
      .returning({ name: roles.name });
    if (restored) invalidatePolicyCache();
    return restored ? { ok: true, label: restored.name } : { ok: false };
  }
  return { ok: false };
}

/** Permanently delete a single trashed item (caller must have already verified authorization!). */
export async function purgeReviewsItem(kind: "lecture" | "review" | "trainer" | "role", id: string): Promise<boolean> {
  if (kind === "lecture") {
    const [del] = await db
      .delete(lectures)
      .where(and(eq(lectures.id, id), isNotNull(lectures.deletedAt)))
      .returning({ id: lectures.id });
    return Boolean(del);
  }
  if (kind === "review") {
    const [del] = await db
      .delete(reviews)
      .where(and(eq(reviews.id, id), isNotNull(reviews.deletedAt)))
      .returning({ id: reviews.id });
    return Boolean(del);
  }
  if (kind === "trainer") {
    const [del] = await db
      .delete(trainers)
      .where(and(eq(trainers.id, id), isNotNull(trainers.deletedAt)))
      .returning({ id: trainers.id });
    return Boolean(del);
  }
  if (kind === "role") {
    const [del] = await db
      .delete(roles)
      .where(and(eq(roles.slug, id), isNotNull(roles.deletedAt)))
      .returning({ slug: roles.slug });
    if (del) invalidatePolicyCache();
    return Boolean(del);
  }
  return false;
}
