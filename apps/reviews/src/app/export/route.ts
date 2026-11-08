import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, lectures, trainers } from "@/db";
import { asActor, audit, type Actor } from "@/lib/audit";
import { currentAdmin, currentTrainer } from "@/lib/auth";
import { csvResponse } from "@/lib/csv";
import { reviewsCsv } from "@/lib/export";
import { semesters } from "@/db";

// GET /export?portal=admin|trainer[&trainer=<id>][&lecture=<id>][&semester=<slug>]
//   admin:   everything, one trainer, or one lecture
//   trainer: only their own lectures (the `trainer` param is ignored)
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const portal = params.get("portal") === "admin" ? "admin" : "trainer";
  const uuid = (v: string | null) => (v && z.uuid().safeParse(v).success ? v : null);
  const lectureId = uuid(params.get("lecture"));
  const today = new Date().toISOString().slice(0, 10);
  const deny = () => new Response("Not found", { status: 404 });

  let trainerId: string | undefined;
  let label = "all-trainers";
  let actor: Actor;

  if (portal === "admin") {
    const admin = await currentAdmin();
    if (!admin) return new Response("Unauthorized", { status: 401 });
    actor = asActor("admin", admin);
    trainerId = uuid(params.get("trainer")) ?? undefined;
  } else {
    const me = await currentTrainer();
    if (!me) return new Response("Unauthorized", { status: 401 });
    actor = asActor("trainer", me);
    trainerId = me.id;
  }

  if (trainerId) {
    const [t] = await db.select({ name: trainers.name }).from(trainers).where(eq(trainers.id, trainerId));
    if (!t) return deny();
    label = t.name;
  }

  if (lectureId) {
    const [l] = await db
      .select({ title: lectures.title, trainerId: lectures.trainerId })
      .from(lectures)
      .where(eq(lectures.id, lectureId));
    // A trainer asking for someone else's lecture gets the same answer as a missing one.
    if (!l || (trainerId && l.trainerId !== trainerId)) return deny();
    label = l.title;
  }

  const slug = params.get("semester");
  let semesterId: string | undefined;
  if (slug && /^[a-z0-9-]{1,40}$/.test(slug)) {
    const [s] = await db.select({ id: semesters.id, name: semesters.name }).from(semesters).where(eq(semesters.slug, slug));
    if (!s) return deny();
    semesterId = s.id;
    if (!lectureId) label = `${label}-${slug}`;
  }

  await audit(actor, "export.csv", { type: lectureId ? "lecture" : trainerId ? "trainer" : "all", id: lectureId ?? trainerId, label, trainerId });
  const body = await reviewsCsv({ trainerId, lectureId: lectureId ?? undefined, semesterId, includeHidden: portal === "admin" });
  return csvResponse(body, `acm-reviews-${label}-${today}.csv`);
}
