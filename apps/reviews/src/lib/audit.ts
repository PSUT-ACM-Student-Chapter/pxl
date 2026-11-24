import "server-only";
import { auditLog, db } from "@/db";

export type Actor = { type: "admin" | "trainer"; id: string; name: string };

/**
 * Record an admin or trainer action for the activity log. Never called for
 * student reviews (anonymity), and never stores IP addresses or comment text.
 * Logging must not break the action itself, so failures are swallowed.
 */
export async function audit(
  actor: Actor,
  action: string,
  target?: { type: string; id?: string | null; label?: string | null; trainerId?: string | null },
  details?: Record<string, unknown>,
) {
  try {
    await db.insert(auditLog).values({
      actorType: actor.type,
      actorId: actor.id,
      actorName: actor.name,
      action,
      targetType: target?.type ?? null,
      targetId: target?.id ?? null,
      targetLabel: target?.label ?? null,
      trainerId: target?.trainerId ?? (actor.type === "trainer" ? actor.id : null),
      details: details ?? null,
    });
  } catch (e) {
    console.error("audit log write failed", e);
  }
}

export async function auditMany(
  entries: Array<{
    actor: Actor;
    action: string;
    target?: { type: string; id?: string | null; label?: string | null; trainerId?: string | null };
    details?: Record<string, unknown>;
  }>,
) {
  if (!entries.length) return;
  try {
    await db.insert(auditLog).values(
      entries.map(({ actor, action, target, details }) => ({
        actorType: actor.type,
        actorId: actor.id,
        actorName: actor.name,
        action,
        targetType: target?.type ?? null,
        targetId: target?.id ?? null,
        targetLabel: target?.label ?? null,
        trainerId: target?.trainerId ?? (actor.type === "trainer" ? actor.id : null),
        details: details ?? null,
      })),
    );
  } catch (e) {
    console.error("audit log batch write failed", e);
  }
}

export const asActor = (type: Actor["type"], who: { id: string; name: string }): Actor => ({ type, id: who.id, name: who.name });
