import "server-only";
import { and, asc, eq, gte, lt } from "drizzle-orm";
import { db, solves } from "@/db";
import { ammanMidnight, dayKey } from "./scoring";

// December's gift pile (/gifts): every problem a member solves in the month
// is a gift. Only December, except admins can preview it any month.

export type Gift = { key: string; name: string; at: number };

/** Is it December in Amman? */
export function isDecember(now = new Date()) {
  return dayKey(now).slice(5, 7) === "12";
}

/** The member's solves this month (Amman time), oldest first: the gifts on their pile. */
export async function monthGifts(userId: string, now = new Date()) {
  const month = dayKey(now).slice(0, 7);
  const [y, m] = month.split("-").map(Number);
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
  const rows = await db
    .select({ key: solves.problemKey, name: solves.problemName, at: solves.solvedAt })
    .from(solves)
    .where(and(eq(solves.userId, userId), gte(solves.solvedAt, ammanMidnight(`${month}-01`)), lt(solves.solvedAt, ammanMidnight(next))))
    .orderBy(asc(solves.solvedAt))
    .limit(500);
  return { month, gifts: rows.map((r): Gift => ({ key: r.key, name: r.name ?? r.key.replace("-", ""), at: r.at.getTime() })) };
}
