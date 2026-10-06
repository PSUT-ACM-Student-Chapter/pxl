import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, lectures, trainers } from "@/db";
import { currentTrainer, isAdmin } from "@/lib/auth";
import { csvResponse } from "@/lib/csv";
import { reviewsCsv } from "@/lib/export";

// GET /export?portal=admin|trainer[&trainer=<id>][&lecture=<id>]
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

  if (portal === "admin") {
    if (!(await isAdmin())) return new Response("Unauthorized", { status: 401 });
    trainerId = uuid(params.get("trainer")) ?? undefined;
  } else {
    const me = await currentTrainer();
    if (!me) return new Response("Unauthorized", { status: 401 });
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

  const body = await reviewsCsv({ trainerId, lectureId: lectureId ?? undefined, includeHidden: portal === "admin" });
  return csvResponse(body, `acm-reviews-${label}-${today}.csv`);
}
