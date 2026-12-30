import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, userCfHandleAliases, users } from "@/db";
import { collectAliasesToRecord } from "./cf-handles-rules";

type DbOrTx = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

export type ResolvedHandleUser = {
  id: string;
  email: string;
  name: string;
  studentId: string | null;
  cfHandle: string;
  cfHandleLower: string;
  cfRating: number | null;
  cfSyncedAt: Date | null;
  discordId: string | null;
  kind: string;
  batch: number | null;
  hidden: boolean;
  banned: boolean;
  isAdmin: boolean;
  isDeveloper: boolean;
  isCommittee: boolean;
  testExpiresAt: Date | null;
};

export type HandleLookupResult = {
  user: ResolvedHandleUser;
  /** True when matched via `user_cf_handle_aliases` rather than `users.cfHandleLower`. */
  viaAlias: boolean;
};

const HANDLE_USER_COLS = {
  id: users.id,
  email: users.email,
  name: users.name,
  studentId: users.studentId,
  cfHandle: users.cfHandle,
  cfHandleLower: users.cfHandleLower,
  cfRating: users.cfRating,
  cfSyncedAt: users.cfSyncedAt,
  discordId: users.discordId,
  kind: users.kind,
  batch: users.batch,
  hidden: users.hidden,
  banned: users.banned,
  isAdmin: users.isAdmin,
  isDeveloper: users.isDeveloper,
  isCommittee: users.isCommittee,
  testExpiresAt: users.testExpiresAt,
} as const;

type RawHandleUserRow = Omit<ResolvedHandleUser, "cfHandle" | "cfHandleLower"> & {
  cfHandle: string | null;
  cfHandleLower: string | null;
};

function toResolvedUser(row: RawHandleUserRow): ResolvedHandleUser | null {
  if (!row.cfHandle) return null;
  return {
    ...row,
    cfHandle: row.cfHandle,
    cfHandleLower: row.cfHandleLower ?? row.cfHandle.toLowerCase(),
  };
}

/** Detect Postgres unique_violation (`23505`) across direct postgres.js errors and Drizzle-wrapped causes. */
export function isPgUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const direct = (err as { code?: unknown }).code;
  if (direct === "23505") return true;
  const cause = (err as { cause?: unknown }).cause;
  return Boolean(cause && typeof cause === "object" && (cause as { code?: unknown }).code === "23505");
}

/**
 * Look up a member by a previous Codeforces handle alias ONLY (after a primary `users.cfHandleLower` miss).
 * Keeps zero DB overhead on normal requests when the caller already queried `users`.
 */
export async function findMemberByHandleAlias(
  rawHandle: string,
  opts?: { db?: DbOrTx },
): Promise<ResolvedHandleUser | null> {
  const lower = rawHandle.trim().toLowerCase();
  if (!lower) return null;
  const executor = opts?.db ?? db;
  const [row] = await executor
    .select(HANDLE_USER_COLS)
    .from(userCfHandleAliases)
    .innerJoin(users, eq(users.id, userCfHandleAliases.userId))
    .where(eq(userCfHandleAliases.handleLower, lower))
    .limit(1);
  const user = row ? toResolvedUser(row) : null;
  // Guard against infinite self-redirect if a stale alias ever matched the user's active handle.
  if (!user || user.cfHandle.toLowerCase() === lower) return null;
  return user;
}

/**
 * Single source of truth for looking up an Arena member by Codeforces handle:
 * checks `users.cfHandleLower` first (1 indexed lookup, zero alias overhead on hits)
 * and falls back to `user_cf_handle_aliases` only on a miss.
 *
 * Callers MUST still enforce their own `banned` / `hidden` / `testExpiresAt` / access gates.
 */
export async function resolveUserByHandle(
  rawHandle: string,
  opts?: { db?: DbOrTx },
): Promise<HandleLookupResult | null> {
  const lower = rawHandle.trim().toLowerCase();
  if (!lower) return null;
  const executor = opts?.db ?? db;

  const [direct] = await executor
    .select(HANDLE_USER_COLS)
    .from(users)
    .where(eq(users.cfHandleLower, lower))
    .limit(1);

  const directUser = direct ? toResolvedUser(direct) : null;
  if (directUser) {
    return { user: directUser, viaAlias: false };
  }

  const aliased = await findMemberByHandleAlias(lower, { db: executor });
  return aliased ? { user: aliased, viaAlias: true } : null;
}

/**
 * Batch version of `findMemberByHandleAlias`: looks up previous Codeforces handle
 * aliases ONLY (for handles that already missed a primary `users.cfHandleLower` query).
 * Returns a Map keyed by queried lowercase alias.
 */
export async function findMembersByHandleAliases(
  rawHandles: readonly string[],
  opts?: { db?: DbOrTx },
): Promise<Map<string, ResolvedHandleUser>> {
  const lowers = [...new Set(rawHandles.map((h) => h.trim().toLowerCase()).filter(Boolean))];
  const out = new Map<string, ResolvedHandleUser>();
  if (lowers.length === 0) return out;
  const executor = opts?.db ?? db;

  const aliasRows = await executor
    .select({ aliasLower: userCfHandleAliases.handleLower, ...HANDLE_USER_COLS })
    .from(userCfHandleAliases)
    .innerJoin(users, eq(users.id, userCfHandleAliases.userId))
    .where(inArray(userCfHandleAliases.handleLower, lowers));

  for (const row of aliasRows) {
    const user = toResolvedUser(row);
    if (!user || user.cfHandle.toLowerCase() === row.aliasLower) continue;
    if (!out.has(row.aliasLower)) {
      out.set(row.aliasLower, user);
    }
  }

  return out;
}

/**
 * Batch version of `resolveUserByHandle`: queries `users.cfHandleLower` in one `IN` batch,
 * then queries `user_cf_handle_aliases` in a single `IN` batch ONLY for handles that missed.
 * Returns a Map keyed by queried lowercase handle.
 */
export async function resolveUsersByHandles(
  rawHandles: readonly string[],
  opts?: { db?: DbOrTx },
): Promise<Map<string, HandleLookupResult>> {
  const lowers = [...new Set(rawHandles.map((h) => h.trim().toLowerCase()).filter(Boolean))];
  const out = new Map<string, HandleLookupResult>();
  if (lowers.length === 0) return out;
  const executor = opts?.db ?? db;

  const directRows = await executor
    .select(HANDLE_USER_COLS)
    .from(users)
    .where(inArray(users.cfHandleLower, lowers));

  for (const row of directRows) {
    const user = toResolvedUser(row);
    if (user) out.set(user.cfHandleLower, { user, viaAlias: false });
  }

  const missing = lowers.filter((h) => !out.has(h));
  if (missing.length === 0) return out;

  const aliased = await findMembersByHandleAliases(missing, { db: executor });
  for (const [aliasLower, user] of aliased) {
    if (!out.has(aliasLower)) {
      out.set(aliasLower, { user, viaAlias: true });
    }
  }

  return out;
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
