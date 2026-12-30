import "server-only";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { db, quests, tleLegacy, users } from "@/db";
import { bustTag } from "./cache";
import { resolveUsersByHandles } from "./cf-handles";
import { LEGACY_QUEST_KEY, type LegacyRow } from "./tle-legacy-rules";

// GIT GUD points from the old TLE Discord bot. An admin uploads the export
// (admin → People → OLD BOT GP); each row is then claimed by the member with that
// Discord account or Codeforces handle, as one solved quest worth the row's GP.
// Dated 2000-01-01 so no weekly or monthly board ever counts it; all-time GP,
// level and the wallet do.
const LEGACY_DATE = new Date("2000-01-01T00:00:00Z");

/** Store the uploaded rows. Rows already claimed are left exactly as they are. */
export async function importTleRows(rows: LegacyRow[]) {
  for (const r of rows) {
    await db
      .insert(tleLegacy)
      .values(r)
      .onConflictDoUpdate({ target: tleLegacy.discordId, set: { handles: r.handles, solved: r.solved, gp: r.gp }, setWhere: isNull(tleLegacy.claimedBy) });
  }
}

/** Give one row's GP to a member. Returns the GP, or null if the row is taken or the member already has old-bot GP. */
export async function claimTle(discordId: string, userId: string) {
  const gp = await db.transaction(async (tx) => {
    // Lock the member so two claims for them can't both pass the check below.
    await tx.execute(sql`select 1 from ${users} where ${users.id} = ${userId} for update`);
    const [has] = await tx.select({ id: quests.id }).from(quests).where(and(eq(quests.userId, userId), eq(quests.problemKey, LEGACY_QUEST_KEY)));
    if (has) return null;
    const [row] = await tx
      .update(tleLegacy)
      .set({ claimedBy: userId, claimedAt: new Date() })
      .where(and(eq(tleLegacy.discordId, discordId), isNull(tleLegacy.claimedBy)))
      .returning();
    if (!row) return null;
    await tx.insert(quests).values({
      userId,
      status: "solved",
      chosenRating: 0,
      problemKey: LEGACY_QUEST_KEY,
      problemName: `Old GIT GUD points (TLE bot, ${row.solved} solve${row.solved === 1 ? "" : "s"})`,
      problemRating: 0,
      rolledAt: LEGACY_DATE,
      solvedAt: LEGACY_DATE,
      endedAt: LEGACY_DATE,
      createdAt: LEGACY_DATE,
      gp: row.gp,
    });
    return row.gp;
  });
  if (gp != null) bustTag("boards");
  return gp;
}

/** The unclaimed row for this member, by Discord account first, then by Codeforces handle. */
async function rowFor(user: { discordId: string | null; cfHandleLower: string | null }) {
  if (user.discordId) {
    const [r] = await db.select().from(tleLegacy).where(and(eq(tleLegacy.discordId, user.discordId), isNull(tleLegacy.claimedBy)));
    if (r) return r;
  }
  if (!user.cfHandleLower) return null;
  const [r] = await db
    .select()
    .from(tleLegacy)
    .where(and(isNull(tleLegacy.claimedBy), sql`exists (select 1 from unnest(${tleLegacy.handles}) h where lower(h) = ${user.cfHandleLower})`));
  return r ?? null;
}

/** Called after a member verifies a handle or links Discord: claims their old-bot GP if there is any. */
export async function claimTleFor(userId: string) {
  const [u] = await db
    .select({ discordId: users.discordId, cfHandleLower: users.cfHandleLower, testExpiresAt: users.testExpiresAt })
    .from(users)
    .where(eq(users.id, userId));
  if (!u || u.testExpiresAt) return null;
  const row = await rowFor(u);
  return row ? claimTle(row.discordId, userId) : null;
}

/** Claim every unclaimed row that matches a real member. Returns how many were claimed. */
export async function autoMatchTle() {
  const open = await db.select().from(tleLegacy).where(isNull(tleLegacy.claimedBy));
  if (!open.length) return 0;

  const allHandles = open.flatMap((r) => r.handles.map((h) => h.trim().toLowerCase()).filter(Boolean));
  const resolvedByHandle = allHandles.length ? await resolveUsersByHandles(allHandles) : new Map();

  let claimed = 0;
  for (const r of open) {
    const lower = r.handles.map((h) => h.trim().toLowerCase()).filter(Boolean);
    const [byDiscord] = await db.select({ id: users.id }).from(users).where(and(eq(users.discordId, r.discordId), isNull(users.testExpiresAt)));
    let byHandle: { id: string } | undefined;
    if (!byDiscord && lower.length) {
      for (const h of lower) {
        const hit = resolvedByHandle.get(h);
        if (hit && !hit.user.testExpiresAt) {
          byHandle = { id: hit.user.id };
          break;
        }
      }
    }
    const who = byDiscord ?? byHandle;
    if (who && (await claimTle(r.discordId, who.id)) != null) claimed++;
  }
  return claimed;
}

/** Every row with who claimed it, biggest first, for the admin page. */
export async function tleRows() {
  return db
    .select({ row: tleLegacy, handle: users.cfHandle, email: users.email })
    .from(tleLegacy)
    .leftJoin(users, eq(users.id, tleLegacy.claimedBy))
    .orderBy(sql`${tleLegacy.claimedBy} is not null`, sql`${tleLegacy.gp} desc`, asc(tleLegacy.discordId));
}
