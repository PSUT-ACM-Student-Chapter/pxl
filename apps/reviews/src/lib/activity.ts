import "server-only";
import { and, asc, count, desc, eq, like, type SQL } from "drizzle-orm";
import { admins, auditLog, db, trainers, type AuditEntry } from "@/db";

// Filter groups for the activity log; an action belongs to the group named
// before its dot ("lecture.close" → lecture).
export const CATEGORIES = {
  lecture: "Lectures",
  comment: "Comments & moderation",
  trainer: "Trainer accounts",
  admin: "Admin accounts",
  export: "Downloads",
} as const;
export type Category = keyof typeof CATEGORIES;

const n = (v: unknown) => (typeof v === "number" ? v : v == null ? "—" : String(v));

/** Plain-language description of a log entry ("closed reviews for Segment Trees"). */
export function describe(e: AuditEntry): string {
  const t = e.targetLabel ? `“${e.targetLabel}”` : "";
  const d = e.details ?? {};
  switch (e.action) {
    case "admin.setup": return "created the first admin account";
    case "admin.login": case "trainer.login": return "logged in";
    case "admin.logout": case "trainer.logout": return "logged out";
    case "admin.password_set": case "trainer.password_set": return "set their password (account active)";
    case "admin.invite": return `invited ${t} as an admin`;
    case "admin.reset_link": return `sent a new password link to admin ${t}`;
    case "admin.remove": return `removed admin ${t}`;
    case "trainer.create": return `added trainer ${t}`;
    case "trainer.rename": return `renamed trainer “${d.from}” → “${d.to}”`;
    case "trainer.activate": return `re-activated trainer ${t}`;
    case "trainer.deactivate": return `deactivated trainer ${t}`;
    case "trainer.delete": return `deleted trainer ${t}`;
    case "trainer.trash": return `moved trainer ${t} to Trash`;
    case "trainer.restore": return `restored trainer ${t} from Trash`;
    case "trainer.purge": return `permanently deleted trainer ${t} from Trash`;
    case "trainer.invite": return `sent an invite link to ${t}`;
    case "trainer.reset_link": return `sent a new password link to ${t}`;
    case "trainer.revoke": return `revoked ${t}'s portal access`;
    case "lecture.create": return `created lecture ${t} (attendance ${n(d.attendance)})`;
    case "lecture.close": return `closed reviews for ${t}`;
    case "lecture.reopen": return `reopened reviews for ${t} (30 min)`;
    case "lecture.attendance": return `changed attendance for ${t}: ${n(d.from)} → ${n(d.to)}`;
    case "lecture.delete": return `deleted lecture ${t}${d.reviewsDeleted ? ` and its ${d.reviewsDeleted} review(s)` : ""}`;
    case "lecture.trash": return `moved lecture ${t} to Trash`;
    case "lecture.restore": return `restored lecture ${t} from Trash`;
    case "lecture.purge": return `permanently deleted lecture ${t} from Trash`;
    case "comment.approve": return `approved a held comment on ${t}`;
    case "comment.keep_hidden": return `kept a held comment hidden on ${t}`;
    case "comment.hide": return `hid a comment on ${t}`;
    case "comment.unhide": return `un-hid a comment on ${t}`;
    case "comment.rehold": return `returned a comment to held on ${t}`;
    case "comment.report": return `reported a comment on ${t}`;
    case "review.delete": return `deleted a review on ${t}`;
    case "review.trash": return `moved a review on ${t} to Trash`;
    case "review.restore": return `restored a review on ${t} from Trash`;
    case "review.purge": return `permanently deleted a review from Trash`;
    case "role.trash": case "policy.role.trash": return `moved role ${t} to Trash`;
    case "role.restore": return `restored role ${t} from Trash`;
    case "role.purge": return `permanently deleted role ${t} from Trash`;
    case "trash.empty": return `emptied Admin Trash`;
    case "semester.start": return `started semester ${t} (closed ${d.previous}${d.deactivated ? `, deactivated ${n(d.deactivated)} trainer(s)` : ""})`;
    case "semester.rename": return `renamed a semester to ${t}`;
    case "export.csv": return `downloaded reviews as CSV (${e.targetLabel ?? "all"})`;
    default: return `${e.action} ${t}`;
  }
}

/** Actions where something important changed — highlighted in the log. */
export const IMPORTANT = new Set(["semester.start", "lecture.delete", "lecture.trash", "lecture.purge", "trainer.delete", "trainer.trash", "trainer.purge", "trainer.revoke", "admin.remove", "lecture.attendance", "comment.keep_hidden", "comment.hide", "review.delete", "review.trash", "review.purge", "trash.empty"]);

/** One page of the activity log, newest first, optionally filtered by trainer, actor or category. */
export async function activity(opts: { trainerId?: string; actorId?: string; category?: Category; page?: number; pageSize?: number }) {
  const pageSize = opts.pageSize ?? 50;
  const page = Math.max(1, opts.page ?? 1);
  const filters: (SQL | undefined)[] = [
    opts.trainerId ? eq(auditLog.trainerId, opts.trainerId) : undefined,
    opts.actorId ? eq(auditLog.actorId, opts.actorId) : undefined,
    opts.category ? like(auditLog.action, `${opts.category}.%`) : undefined,
  ];
  const where = and(...filters);
  const [rows, [{ total }]] = await Promise.all([
    db.select().from(auditLog).where(where).orderBy(desc(auditLog.at)).limit(pageSize).offset((page - 1) * pageSize),
    db.select({ total: count() }).from(auditLog).where(where),
  ]);
  return { rows, total, page, pages: Math.max(1, Math.ceil(total / pageSize)) };
}

/** Admins and trainers for the "who" filter (avoids scanning the full audit_log table). */
export async function logActors() {
  const [adminRows, trainerRows] = await Promise.all([
    db.select({ id: admins.id, name: admins.name }).from(admins).orderBy(asc(admins.name)),
    db.select({ id: trainers.id, name: trainers.name }).from(trainers).orderBy(asc(trainers.name)),
  ]);
  return [
    ...adminRows.map((a) => ({ id: a.id as string | null, name: a.name, type: "admin" as const })),
    ...trainerRows.map((t) => ({ id: t.id as string | null, name: t.name, type: "trainer" as const })),
  ];
}
