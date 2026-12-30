import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, userCfHandleAliases, users } from "@/db";
import { collectAliasesToRecord } from "./cf-handles-rules";

type DbOrTx = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

export type HandleAliasTarget = {
  id: string;
  cfHandle: string;
  hidden: boolean;
  banned: boolean;
  testExpiresAt: Date | null;
};

/** Detect Postgres unique_violation (`23505`) across direct postgres.js errors and Drizzle-wrapped causes. */
export function isPgUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const direct = (err as { code?: unknown }).code;
  if (direct === "23505") return true;
  const cause = (err as { cause?: unknown }).cause;
  return Boolean(cause && typeof cause === "object" && (cause as { code?: unknown }).code === "23505");
}

/**
 * Look up a member by a previous Codeforces handle alias.
 * Intended to be called ONLY after a primary `users.cfHandleLower` lookup misses,
 * keeping zero DB overhead on normal requests.
 */
export async function findMemberByHandleAlias(rawHandle: string): Promise<HandleAliasTarget | null> {
  const lower = rawHandle.trim().toLowerCase();
  if (!lower) return null;
  const [row] = await db
    .select({
      id: users.id,
      cfHandle: users.cfHandle,
      hidden: users.hidden,
      banned: users.banned,
      testExpiresAt: users.testExpiresAt,
    })
    .from(userCfHandleAliases)
    .innerJoin(users, eq(users.id, userCfHandleAliases.userId))
    .where(eq(userCfHandleAliases.handleLower, lower))
    .limit(1);
  // Guard against infinite self-redirect if a stale alias ever matched the user's active handle.
  if (!row?.cfHandle || row.cfHandle.toLowerCase() === lower) return null;
  return {
    id: row.id,
    cfHandle: row.cfHandle,
    hidden: row.hidden,
    banned: row.banned,
    testExpiresAt: row.testExpiresAt,
  };
}

/**
 * Persist historical handle aliases for `userId` and remove any stale alias
 * matching the newly active `newHandleLower` (e.g. if a member reverted a handle
 * or claimed a previously aliased handle). Skips any candidate alias currently
 * owned by an active `users.cf_handle_lower` row.
 */
export async function syncAliasesOnHandleChange(
  tx: DbOrTx,
  userId: string,
  oldHandle: string | null | undefined,
  oldHandleLower: string | null | undefined,
  newHandle: string,
) {
  const newLower = newHandle.toLowerCase();
  await tx.delete(userCfHandleAliases).where(eq(userCfHandleAliases.handleLower, newLower));

  const candidates = collectAliasesToRecord(oldHandle, oldHandleLower, newHandle);
  if (candidates.length === 0) return;

  const activeOwners = await tx
    .select({ lower: users.cfHandleLower })
    .from(users)
    .where(inArray(users.cfHandleLower, candidates.map((a) => a.handleLower)));
  const activeSet = new Set(activeOwners.map((r) => r.lower).filter((x): x is string => Boolean(x)));
  const aliases = candidates.filter((a) => !activeSet.has(a.handleLower));
  if (aliases.length === 0) return;

  const now = new Date();
  await tx
    .insert(userCfHandleAliases)
    .values(aliases.map((a) => ({ handleLower: a.handleLower, userId, handle: a.handle, renamedAt: now })))
    .onConflictDoUpdate({
      target: userCfHandleAliases.handleLower,
      set: { userId, handle: sql`excluded.handle`, renamedAt: now },
    });
}

/**
 * Atomically apply a Codeforces handle capitalization change or rename to `users`
 * (`cfHandle` + `cfHandleLower`) and record the previous handle(s) in `user_cf_handle_aliases`.
 * Guards against concurrent unlinks/relinks (`WHERE id = member.id AND cf_handle = member.cfHandle`)
 * and unique-constraint (`23505`) races so sync never throws or overwrites concurrent changes.
 */
export async function applyResolvedHandle(
  member: { id: string; cfHandle: string; cfHandleLower: string | null },
  newHandle: string,
): Promise<{ handle: string; handleLower: string; renamed: boolean; conflict: boolean }> {
  const newLower = newHandle.toLowerCase();
  if (member.cfHandle === newHandle && member.cfHandleLower === newLower) {
    return { handle: member.cfHandle, handleLower: newLower, renamed: false, conflict: false };
  }

  try {
    return await db.transaction(async (tx) => {
      const [owner] = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.cfHandleLower, newLower), sql`${users.id} <> ${member.id}`))
        .limit(1);

      if (owner) {
        console.warn(
          `[cf-handles] Handle conflict: user ${member.id} resolved to a handle already linked to another account; skipping handle update.`,
        );
        return {
          handle: member.cfHandle,
          handleLower: member.cfHandleLower ?? member.cfHandle.toLowerCase(),
          renamed: false,
          conflict: true,
        };
      }

      const updated = await tx
        .update(users)
        .set({ cfHandle: newHandle, cfHandleLower: newLower })
        .where(and(eq(users.id, member.id), eq(users.cfHandle, member.cfHandle)))
        .returning({ id: users.id });

      // Concurrent unlink or relink occurred while CF HTTP call was in flight; skip without touching aliases.
      if (updated.length === 0) {
        return {
          handle: member.cfHandle,
          handleLower: member.cfHandleLower ?? member.cfHandle.toLowerCase(),
          renamed: false,
          conflict: true,
        };
      }

      const renamed =
        member.cfHandle.toLowerCase() !== newLower ||
        (Boolean(member.cfHandleLower) && member.cfHandleLower !== newLower);

      await syncAliasesOnHandleChange(tx, member.id, member.cfHandle, member.cfHandleLower, newHandle);

      return { handle: newHandle, handleLower: newLower, renamed, conflict: false };
    });
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      console.warn(`[cf-handles] Concurrent handle collision for user ${member.id}; skipping handle update.`);
      return {
        handle: member.cfHandle,
        handleLower: member.cfHandleLower ?? member.cfHandle.toLowerCase(),
        renamed: false,
        conflict: true,
      };
    }
    throw err;
  }
}
