// GIT GUD points from the old TLE bot against a local PGlite (never production): a row is claimed once,
// a member gets one legacy quest, re-uploads leave claimed rows alone, and weekly/monthly boards don't move.
//   DATABASE_URL=postgres://postgres:postgres@localhost:5434/postgres \
//     npx tsx --conditions=react-server --test --test-concurrency=1 --test-force-exit src/lib/characterization/tle-legacy.test.ts

import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import { eq, inArray, like } from "drizzle-orm";
import { db, quests, tleLegacy, users } from "@/db";
import { gitGudBoard } from "../boards";
import { allTimeGp } from "../quests";
import { monthStart, weekStart } from "../scoring";
import { wallet } from "../shop";
import { autoMatchTle, claimTle, claimTleFor, importTleRows } from "../tle-legacy";
import { parseTleExport } from "../tle-legacy-rules";

const tag = `tle${Date.now()}`;
const ids = { a: `9${Date.now()}1`, b: `9${Date.now()}2`, c: `9${Date.now()}3` };

describe("old TLE bot GP", () => {
  after(async () => {
    await db.delete(tleLegacy).where(inArray(tleLegacy.discordId, Object.values(ids)));
    await db.delete(users).where(like(users.email, `%.${tag}@example.com`));
  });

  test("claims once per row and per member, by Discord id or any handle", async () => {
    const parsed = parseTleExport(
      JSON.stringify([
        { discordId: ids.a, handles: [`D${tag}`], score: 31, deltas: [0, 300] },
        { discordId: ids.b, handles: ["Old_Name", `H${tag}`], score: 8, deltas: [0] },
        { discordId: ids.c, handles: [`L${tag}`], score: 23, deltas: [300] },
      ]),
    );
    assert.ok(parsed.ok);
    const [a] = await db.insert(users).values({ email: `a.${tag}@example.com`, name: "a", discordId: ids.a }).returning();
    const [b] = await db
      .insert(users)
      .values({ email: `b.${tag}@example.com`, name: "b", cfHandle: `h${tag}`, cfHandleLower: `h${tag}`.toLowerCase() })
      .returning();
    const week = JSON.stringify(await gitGudBoard(weekStart()));
    const month = JSON.stringify(await gitGudBoard(monthStart()));

    await importTleRows(parsed.rows);
    await autoMatchTle();
    assert.equal(await allTimeGp(a.id), 45, "matched by Discord id");
    assert.equal((await wallet(b.id)).balance, 15, "matched by the second handle, ignoring case");
    assert.equal(await claimTle(ids.c, a.id), null, "one legacy quest per member");
    assert.equal(await claimTle(ids.a, b.id), null, "a claimed row can't be claimed again");

    await importTleRows(parsed.rows.map((r) => ({ ...r, gp: 999 })));
    const [rowA] = await db.select().from(tleLegacy).where(eq(tleLegacy.discordId, ids.a));
    assert.equal(rowA.gp, 45, "re-upload leaves claimed rows alone");
    assert.equal(JSON.stringify(await gitGudBoard(weekStart())), week, "weekly board unchanged");
    assert.equal(JSON.stringify(await gitGudBoard(monthStart())), month, "monthly board unchanged");

    // Registers later: verifying the handle claims the waiting row.
    const [c] = await db
      .insert(users)
      .values({ email: `c.${tag}@example.com`, name: "c", cfHandle: `L${tag}`, cfHandleLower: `l${tag}`.toLowerCase() })
      .returning();
    assert.equal(await claimTleFor(c.id), 999);
    assert.equal(await claimTleFor(c.id), null, "a second call does nothing");
    const [q] = await db.select().from(quests).where(eq(quests.userId, c.id));
    assert.equal(q.status, "solved");
    assert.equal(q.solvedAt?.toISOString(), "2000-01-01T00:00:00.000Z");
  });
});
