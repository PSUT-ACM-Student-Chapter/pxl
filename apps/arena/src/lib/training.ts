import "server-only";
import { eq, sql } from "drizzle-orm";
import { db, trainings } from "@/db";
import type { TrainingMode } from "./scoring";

// Training (an adaptive ladder against PXL) was retired from the site. Past runs
// stay in the `trainings` table, and the two training badges count them, so
// whoever earned LADDER CLIMBER or TIME LORD keeps it.

/** A member's best score per mode (for badges). */
export async function bestTraining(userId: string) {
  const rows = await db
    .select({ mode: trainings.mode, score: sql<number>`max(${trainings.score})::int` })
    .from(trainings)
    .where(eq(trainings.userId, userId))
    .groupBy(trainings.mode);
  return Object.fromEntries(rows.map((r) => [r.mode, r.score])) as Partial<Record<TrainingMode, number>>;
}
