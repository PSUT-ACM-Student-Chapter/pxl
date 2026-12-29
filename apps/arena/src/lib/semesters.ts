import "server-only";
import { cache } from "react";
import { and, asc, desc, eq } from "drizzle-orm";
import { db, kv, semesterHeads, semesters, trackTrainers, users } from "@/db";
import type { User } from "./auth";
import { bustTag, cached } from "./cache";
import { semesterSlug } from "./track-input";

// Semesters: training runs once per semester, and each one stays in the
// archive. Exactly one is current; starting the next one (from /admin →
// TRAINING) closes it, optionally carries the trainers and the head of
// training over, and restarts the season the scoreboards count from.

export type Semester = typeof semesters.$inferSelect;

type SerializedSemester = Omit<Semester, "startsAt" | "endsAt" | "createdAt"> & {
  startsAt: string | Date;
  endsAt: string | Date | null;
  createdAt: string | Date;
};

function hydrateSemester(s: SerializedSemester): Semester {
  return {
    ...s,
    startsAt: new Date(s.startsAt),
    endsAt: s.endsAt ? new Date(s.endsAt) : null,
    createdAt: new Date(s.createdAt),
  };
}

const loadCurrentSemester = cached(
  async () => {
    const [s] = await db.select().from(semesters).where(eq(semesters.isCurrent, true));
    if (!s) throw new Error("No current semester (migration 0018 creates one).");
    return s;
  },
  ["arena:current-semester"],
  { revalidate: 600, tags: ["semesters"] },
);

export async function currentSemester(): Promise<Semester> {
  return hydrateSemester(await loadCurrentSemester());
}

const loadAllSemesters = cached(
  async () => db.select().from(semesters).orderBy(desc(semesters.startsAt)),
  ["arena:all-semesters"],
  { revalidate: 600, tags: ["semesters"] },
);

/** Every semester, newest first. */
export async function allSemesters(): Promise<Semester[]> {
  return (await loadAllSemesters()).map(hydrateSemester);
}

/** The semester a page asks for (?semester=<slug>), else the current one. */
export const semesterFor = cache(async (slug: unknown) => {
  if (typeof slug === "string" && /^[a-z0-9-]{1,40}$/.test(slug)) {
    const match = (await allSemesters()).find((s) => s.slug === slug);
    if (match) return match;
  }
  return currentSemester();
});

export async function getSemester(id: string) {
  const [s] = await db.select().from(semesters).where(eq(semesters.id, id));
  return s ?? null;
}

/** "?semester=<slug>" for links to an archived semester ("" for the current one). */
export function semesterQuery(s: Pick<Semester, "slug" | "isCurrent">, prefix: "?" | "&" = "?") {
  return s.isCurrent ? "" : `${prefix}semester=${s.slug}`;
}

/** The head(s) of training of a semester. */
export async function headsOf(semesterId: string) {
  return db
    .select({ userId: users.id, handle: users.cfHandle, name: users.name, rating: users.cfRating, email: users.email })
    .from(semesterHeads)
    .innerJoin(users, eq(users.id, semesterHeads.userId))
    .where(eq(semesterHeads.semesterId, semesterId))
    .orderBy(asc(users.cfHandleLower));
}

/** Is this member a head of training this semester? */
export async function isCurrentHead(userId: string) {
  const s = await currentSemester();
  const [row] = await db
    .select({ u: semesterHeads.userId })
    .from(semesterHeads)
    .where(and(eq(semesterHeads.semesterId, s.id), eq(semesterHeads.userId, userId)));
  return Boolean(row);
}

/** Admins, and this semester's head(s) of training, may post the site-wide announcement. */
export async function canAnnounce(user: Pick<User, "id" | "isAdmin">) {
  return user.isAdmin || (await isCurrentHead(user.id));
}

/**
 * Start the next semester: the current one ends now (and stays in the
 * archive), the new one becomes current. Trainers and heads are copied over
 * when asked; students never are (each semester has its own). The season
 * start override is cleared so the boards' season follows the semester.
 */
export async function startSemester(input: { name: string; startsAt: Date; copyTrainers: boolean; copyHeads: boolean }) {
  const slug = semesterSlug(input.name);
  if (!slug) return { ok: false as const, error: "Give the semester a name, like Spring 2027." };
  const [taken] = await db.select({ id: semesters.id }).from(semesters).where(eq(semesters.slug, slug));
  if (taken) return { ok: false as const, error: `There's already a semester called ${input.name}.` };
  const old = await currentSemester();
  const created = await db.transaction(async (tx) => {
    await tx.update(semesters).set({ isCurrent: false, endsAt: new Date() }).where(eq(semesters.id, old.id));
    const [s] = await tx.insert(semesters).values({ slug, name: input.name, startsAt: input.startsAt, isCurrent: true }).returning();
    if (input.copyTrainers) {
      const rows = await tx.select({ trackSlug: trackTrainers.trackSlug, userId: trackTrainers.userId }).from(trackTrainers).where(eq(trackTrainers.semesterId, old.id));
      if (rows.length) await tx.insert(trackTrainers).values(rows.map((r) => ({ ...r, semesterId: s.id })));
    }
    if (input.copyHeads) {
      const rows = await tx.select({ userId: semesterHeads.userId }).from(semesterHeads).where(eq(semesterHeads.semesterId, old.id));
      if (rows.length) await tx.insert(semesterHeads).values(rows.map((r) => ({ ...r, semesterId: s.id })));
    }
    await tx.delete(kv).where(eq(kv.key, "season:start"));
    return s;
  });
  bustTag("semesters");
  bustTag("boards");
  const refreshClosedSemesterBadges = async () => {
    try {
      const [
        { bustBadgeContext, syncArenaRatingBadges },
        { computeSemesterPodiumCounts },
        { arenaSemesterRatings },
        { notHidden },
        { gt },
      ] = await Promise.all([
        import("./badges"),
        import("./arena-rating-rules"),
        import("@/db"),
        import("./filters"),
        import("drizzle-orm"),
      ]);
      bustBadgeContext();
      const rows = await db
        .select({
          semesterId: arenaSemesterRatings.semesterId,
          userId: arenaSemesterRatings.userId,
          rating: arenaSemesterRatings.rating,
          maxRating: arenaSemesterRatings.maxRating,
          ratedCount: arenaSemesterRatings.ratedCount,
        })
        .from(arenaSemesterRatings)
        .innerJoin(users, eq(users.id, arenaSemesterRatings.userId))
        .where(and(eq(arenaSemesterRatings.semesterId, old.id), gt(arenaSemesterRatings.ratedCount, 0), notHidden));
      const podiumIds = [...computeSemesterPodiumCounts(rows).keys()];
      if (podiumIds.length > 0) {
        await syncArenaRatingBadges(podiumIds, { includeSemesterPodium: true });
      }
    } catch (err) {
      console.error("[semesters] semester podium badge refresh failed", err);
    }
  };
  try {
    const { after } = await import("next/server");
    after(refreshClosedSemesterBadges);
  } catch {
    await refreshClosedSemesterBadges();
  }
  return { ok: true as const, semester: created, previous: old };
}
