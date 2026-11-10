import "server-only";
import { and, count, desc, eq, gt, gte, isNotNull } from "drizzle-orm";
import { db, feedback, users } from "@/db";

// Help: members suggest add-ons or report bugs from /help; admins read them
// in /admin → FEEDBACK, set a status and can reply (the sender sees both).

export const FEEDBACK_KINDS = { idea: "💡 Add-on idea", bug: "🐞 Bug" } as const;
export const FEEDBACK_STATUSES = { new: "NEW", planned: "PLANNED", done: "DONE", declined: "WON'T DO" } as const;
export type FeedbackKind = keyof typeof FEEDBACK_KINDS;
export type FeedbackStatus = keyof typeof FEEDBACK_STATUSES;
export const isFeedbackStatus = (v: unknown): v is FeedbackStatus => typeof v === "string" && v in FEEDBACK_STATUSES;

export const FEEDBACK_LIMITS = { title: 120, body: 3000, reply: 1000, perDay: 5 };

/** Save a report. Returns false when the member already sent their daily share. */
export async function submitFeedback(userId: string, input: { kind: FeedbackKind; title: string; body: string; page: string | null }) {
  const [{ n }] = await db
    .select({ n: count() })
    .from(feedback)
    .where(and(eq(feedback.userId, userId), gte(feedback.createdAt, new Date(Date.now() - 86400_000))));
  if (n >= FEEDBACK_LIMITS.perDay) return false;
  await db.insert(feedback).values({ userId, ...input });
  return true;
}

export async function myFeedback(userId: string) {
  return db.select().from(feedback).where(eq(feedback.userId, userId)).orderBy(desc(feedback.createdAt)).limit(50);
}

/** The inbox for admins, newest first, optionally one status or kind only. */
export async function feedbackInbox(filter: { status?: FeedbackStatus; kind?: FeedbackKind }) {
  return db
    .select({ f: feedback, handle: users.cfHandle, email: users.email })
    .from(feedback)
    .innerJoin(users, eq(users.id, feedback.userId))
    .where(and(filter.status ? eq(feedback.status, filter.status) : undefined, filter.kind ? eq(feedback.kind, filter.kind) : undefined))
    .orderBy(desc(feedback.createdAt))
    .limit(200);
}

export async function newFeedbackCount() {
  const [{ n }] = await db.select({ n: count() }).from(feedback).where(eq(feedback.status, "new"));
  return n;
}

export async function updateFeedback(id: string, status: FeedbackStatus, reply: string | null) {
  const [row] = await db.update(feedback).set({ status, reply, updatedAt: new Date() }).where(eq(feedback.id, id)).returning({ title: feedback.title });
  return row ?? null;
}

/** Replies the member hasn't seen yet (for the dot on "help"). */
export async function unseenReplies(userId: string, seenAt: Date | null) {
  const [{ n }] = await db
    .select({ n: count() })
    .from(feedback)
    .where(and(eq(feedback.userId, userId), isNotNull(feedback.reply), seenAt ? gt(feedback.updatedAt, seenAt) : undefined));
  return n;
}

/** Opening /help marks every reply as seen. */
export async function markHelpSeen(userId: string) {
  await db.update(users).set({ helpSeenAt: new Date() }).where(eq(users.id, userId));
}
