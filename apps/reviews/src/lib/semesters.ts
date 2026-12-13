import "server-only";
import { cache } from "react";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { db, lectures, semesters, trainers } from "@/db";
import { bustTag, cached } from "./cache";
import { semesterSlug } from "./semester-slug";

// Semesters: the site is an archive. Exactly one is current; new lectures go
// to it. Pages take ?semester=<slug> to show an older one (read-only for new
// lectures), so trainers can change each semester without losing anything.

export type { Semester } from "@/db";
type SemesterRow = typeof semesters.$inferSelect;
type SerializedSemester = Omit<SemesterRow, "startsAt" | "endsAt"> & {
  startsAt: string | Date;
  endsAt: string | Date | null;
};

function hydrateSemester(s: SerializedSemester): SemesterRow {
  return {
    ...s,
    startsAt: new Date(s.startsAt),
    endsAt: s.endsAt ? new Date(s.endsAt) : null,
  };
}

const loadCurrentSemester = cached(
  async () => {
    const [s] = await db.select().from(semesters).where(eq(semesters.isCurrent, true));
    if (!s) throw new Error("No current semester (migration 0012 creates one).");
    return s;
  },
  ["reviews:current-semester"],
  { revalidate: 600, tags: ["semesters"] },
);

export async function currentSemester(): Promise<SemesterRow> {
  return hydrateSemester(await loadCurrentSemester());
}

const loadAllSemesters = cached(
  async () => db.select().from(semesters).orderBy(desc(semesters.startsAt)),
  ["reviews:all-semesters"],
  { revalidate: 600, tags: ["semesters"] },
);

/** Every semester, newest first. */
export async function allSemesters(): Promise<SemesterRow[]> {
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

/** "?semester=<slug>" for links to an archived semester ("" for the current one). */
export function semesterQuery(s: { slug: string; isCurrent: boolean }, prefix: "?" | "&" = "?") {
  return s.isCurrent ? "" : `${prefix}semester=${s.slug}`;
}

/**
 * Start the next semester: the current one ends now and stays in the
 * archive. Trainers not in `keep` are deactivated (they keep their history
 * and can be reactivated any time).
 */
export async function startSemester(input: { name: string; startsAt: Date; keep: string[] }) {
  const slug = semesterSlug(input.name);
  if (!slug) return { ok: false as const, error: "Give the semester a name, like Spring 2027." };
  const [taken] = await db.select({ id: semesters.id }).from(semesters).where(eq(semesters.slug, slug));
  if (taken) return { ok: false as const, error: `There's already a semester called ${input.name}.` };
  const old = await currentSemester();
  const result = await db.transaction(async (tx) => {
    await tx.update(semesters).set({ isCurrent: false, endsAt: new Date() }).where(eq(semesters.id, old.id));
    const [s] = await tx.insert(semesters).values({ slug, name: input.name, startsAt: input.startsAt, isCurrent: true }).returning();
    const leaving = await tx
      .update(trainers)
      .set({ active: false, sessionVersion: sql`${trainers.sessionVersion} + 1` })
      .where(input.keep.length ? sql`${trainers.active} and ${trainers.id} not in (${sql.join(input.keep.map((k) => sql`${k}::uuid`), sql`, `)})` : eq(trainers.active, true))
      .returning({ id: trainers.id, name: trainers.name });
    return { semester: s, leaving };
  });
  bustTag("semesters");
  bustTag("archive");
  return { ok: true as const, ...result, previous: old };
}

/** Rename a semester (its link changes with the name). */
export async function renameSemester(id: string, name: string) {
  const slug = semesterSlug(name);
  if (!slug) return { ok: false as const, error: "Give the semester a name." };
  const [taken] = await db.select({ id: semesters.id }).from(semesters).where(eq(semesters.slug, slug));
  if (taken && taken.id !== id) return { ok: false as const, error: `There's already a semester called ${name}.` };
  await db.update(semesters).set({ name, slug }).where(eq(semesters.id, id));
  bustTag("semesters");
  bustTag("archive");
  return { ok: true as const };
}

const loadSemesterTotals = cached(
  async () => {
    const rows = await db.execute<{
      id: string;
      slug: string;
      name: string;
      is_current: boolean;
      starts_at: string;
      ends_at: string | null;
      lectures: number;
      attendance: number;
      trainers: number;
      reviews: number;
      overall: string | null;
    }>(sql`
      select
        s.id,
        s.slug,
        s.name,
        s.is_current,
        s.starts_at,
        s.ends_at,
        coalesce(ls.lectures, 0)::int as lectures,
        coalesce(ls.attendance, 0)::int as attendance,
        coalesce(ls.trainers, 0)::int as trainers,
        coalesce(rs.reviews, 0)::int as reviews,
        rs.overall
      from semesters s
      left join (
        select
          l.semester_id,
          count(*)::int as lectures,
          coalesce(sum(l.attendance), 0)::int as attendance,
          count(distinct l.trainer_id)::int as trainers
        from lectures l
        join trainers t on t.id = l.trainer_id
        where t.test_expires_at is null and l.deleted_at is null and t.deleted_at is null
        group by l.semester_id
      ) ls on ls.semester_id = s.id
      left join (
        select
          l.semester_id,
          count(*)::int as reviews,
          round(avg(r.overall), 2) as overall
        from reviews r
        join lectures l on l.id = r.lecture_id
        join trainers t on t.id = l.trainer_id
        where t.test_expires_at is null and r.deleted_at is null and l.deleted_at is null and t.deleted_at is null
        group by l.semester_id
      ) rs on rs.semester_id = s.id
      order by s.starts_at
    `);
    return [...rows].map((r) => ({
      id: r.id,
      slug: r.slug,
      name: r.name,
      isCurrent: r.is_current,
      startsAt: r.starts_at,
      endsAt: r.ends_at,
      lectures: Number(r.lectures),
      attendance: Number(r.attendance),
      trainers: Number(r.trainers),
      reviews: Number(r.reviews),
      overall: r.overall == null ? null : Number(r.overall),
    }));
  },
  ["reviews:semester-totals"],
  { revalidate: 60, tags: ["semesters", "archive"] },
);

/** One row per semester for the archive table: lectures, reviews, students counted, average overall. */
export async function semesterTotals() {
  const rows = await loadSemesterTotals();
  return rows.map((r) => ({
    ...r,
    startsAt: new Date(r.startsAt),
    endsAt: r.endsAt ? new Date(r.endsAt) : null,
  }));
}

/** The trainers a semester shows: everyone with a lecture in it, plus (for the current one) every active trainer. */
export async function semesterTrainerIds(s: { id: string; isCurrent: boolean }) {
  const [taught, active] = await Promise.all([
    db.selectDistinct({ id: lectures.trainerId }).from(lectures).where(and(eq(lectures.semesterId, s.id), isNull(lectures.deletedAt))),
    s.isCurrent ? db.select({ id: trainers.id }).from(trainers).where(and(eq(trainers.active, true), isNull(trainers.deletedAt))) : Promise.resolve([]),
  ]);
  const ids = new Set(taught.map((t) => t.id));
  for (const t of active) ids.add(t.id);
  return [...ids];
}

/** The semesters a trainer taught in, plus the current one, newest first. */
export async function trainerSemesters(trainerId: string) {
  const [rows, taughtRows] = await Promise.all([
    allSemesters(),
    db.selectDistinct({ id: lectures.semesterId }).from(lectures).where(and(eq(lectures.trainerId, trainerId), isNull(lectures.deletedAt))),
  ]);
  const taught = new Set(taughtRows.map((r) => r.id));
  return rows.filter((s) => s.isCurrent || taught.has(s.id));
}
