// BY LETTER versions (C1 ⇄ C2, "harder version") against a local PGlite (never production):
//   DATABASE_URL=postgres://postgres:postgres@localhost:5434/postgres \
//     npx tsx --conditions=react-server --test --test-concurrency=1 --test-force-exit src/lib/characterization/*.test.ts

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { eq, inArray } from "drizzle-orm";
import { contests, db, problems, quests, solves, users } from "@/db";
import { positionsTag } from "../gitgud";
import { activeQuest, harderVersion, rerollQuest, rollHarderVersion, rollQuest, switchVersion, versionsOf } from "../quests";

const tag = `versions${Date.now()}`;
const C = 99970; // a split C (C1, C2, C3)
const PLAIN = 99971; // another Div. 2 round with a plain C, so a reroll has somewhere to go
const DIV2_C = positionsTag([{ div: "div2", letter: "C" }]);

describe("gitgud versions", () => {
  let user: { id: string; cfRating: number; questCombo: number };
  before(async () => {
    await db
      .insert(contests)
      .values([
        { id: C, name: `Codeforces Round ${C} (Div. 2)`, startsAt: new Date(), durationSec: 7200 },
        { id: PLAIN, name: `Codeforces Round ${PLAIN} (Div. 2)`, startsAt: new Date(Date.now() - 86400_000), durationSec: 7200 },
      ])
      .onConflictDoNothing();
    await db
      .insert(problems)
      .values([
        { key: `${C}-C1`, contestId: C, index: "C1", name: "Easy", rating: 1500, tags: [] },
        { key: `${C}-C2`, contestId: C, index: "C2", name: "Hard", rating: 2100, tags: [] },
        { key: `${C}-C3`, contestId: C, index: "C3", name: "Harder", rating: 2600, tags: [] },
        { key: `${PLAIN}-C`, contestId: PLAIN, index: "C", name: "Plain", rating: 1600, tags: [] },
      ])
      .onConflictDoNothing();
    const [u] = await db.insert(users).values({ email: `${tag}@example.com`, name: "v", cfHandle: tag, cfHandleLower: tag, cfRating: 1500 }).returning({ id: users.id });
    user = { id: u.id, cfRating: 1500, questCombo: 0 };
  });
  after(async () => {
    await db.delete(quests).where(eq(quests.userId, user.id));
    await db.delete(solves).where(eq(solves.userId, user.id));
    await db.delete(users).where(eq(users.id, user.id));
    await db.delete(problems).where(inArray(problems.contestId, [C, PLAIN]));
    await db.delete(contests).where(inArray(contests.id, [C, PLAIN]));
  });

  test("a split problem's versions, easiest first; none for a plain one", async () => {
    assert.deepEqual((await versionsOf(`${C}-C2`)).map((v) => v.index), ["C1", "C2", "C3"]);
    assert.deepEqual(await versionsOf(`${PLAIN}-C`), []);
  });

  test("switching keeps the roll time and rerolls, up and back down; bad or solved versions are refused", async () => {
    assert.equal((await rollQuest(user, 800, DIV2_C, { fixedKey: `${C}-C1` })).ok, true);
    const rolled = (await activeQuest(user.id))!;
    assert.equal((await switchVersion(user.id, `${C}-C3`)).ok, true);
    const up = (await activeQuest(user.id))!;
    assert.equal(up.problemKey, `${C}-C3`);
    assert.equal(up.problemRating, 2600);
    assert.equal(up.rolledAt.getTime(), rolled.rolledAt.getTime());
    assert.equal(up.rerolls, 0);
    assert.equal((await switchVersion(user.id, `${C}-C1`)).ok, true);
    // Not a version of this problem, or the one it already is.
    assert.equal((await switchVersion(user.id, `${PLAIN}-C`)).ok, false);
    assert.equal((await switchVersion(user.id, `${C}-C1`)).ok, false);
    await db.insert(solves).values({ userId: user.id, problemKey: `${C}-C2`, contestId: C, problemIndex: "C2", problemName: "Hard", submissionId: 1, solvedAt: new Date(0), points: 1 });
    assert.equal((await switchVersion(user.id, `${C}-C2`)).ok, false);
  });

  test("a reroll never lands on another version of the same problem", async () => {
    // After a switch to C3, C1 would otherwise be a fair pick.
    assert.equal((await switchVersion(user.id, `${C}-C3`)).ok, true);
    assert.equal((await rerollQuest(user.id)).ok, true);
    assert.ok(!(await activeQuest(user.id))!.problemKey.startsWith(`${C}-`));
    await db.delete(quests).where(eq(quests.userId, user.id));
  });

  test("harder version: skips solved ones, keeps the BY LETTER pick, stops at the hardest", async () => {
    await rollQuest(user, 800, DIV2_C, { fixedKey: `${C}-C1` });
    await db.update(quests).set({ status: "solved", endedAt: new Date(), gp: 10 }).where(eq(quests.userId, user.id));
    // C2 is solved (previous test), so C3.
    const h = (await harderVersion(user.id))!;
    assert.equal(h.next?.index, "C3");
    assert.deepEqual(h.skipped, ["C2"]);
    assert.deepEqual(await rollHarderVersion(user), { ok: true, message: "You've already solved C2, so here's C3." });
    const q = (await activeQuest(user.id))!;
    assert.equal(q.problemKey, `${C}-C3`);
    assert.equal(q.chosenTag, DIV2_C);
    await db.update(quests).set({ status: "solved", endedAt: new Date(), gp: 10 }).where(eq(quests.userId, user.id));
    assert.equal((await rollHarderVersion(user)).ok, false);
  });
});
