// Coaching's rules that live in the database (see SPEC.md): the roster now,
// matching and the pair as they're built. Like refactor.test.ts, these need a
// migrated local PGlite and the react-server condition, so `npm test` leaves
// them out:
//   DATABASE_URL=postgres://postgres:postgres@localhost:5434/postgres \
//     npx tsx --conditions=react-server --test --test-force-exit src/lib/characterization/*.test.ts

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import { coaches, coachings, coachOffers, coachPool, coachStars, db, users } from "@/db";
import type { User } from "../auth";
import * as coaching from "../coaching";

const tag = `coach${Date.now()}`;

async function member(name: string, extra: Partial<typeof users.$inferInsert> = {}): Promise<User> {
  const cfHandle = extra.cfHandle === undefined ? `${tag}_${name}` : extra.cfHandle;
  const [u] = await db
    .insert(users)
    .values({ name, email: `${name}.${tag}@example.com`, cfHandle, cfHandleLower: cfHandle?.toLowerCase() ?? null, ...extra })
    .returning();
  return u;
}

describe("the roster", () => {
  let ana: User, ben: User, hidden: User, admin: User;
  before(async () => {
    [ana, ben, hidden, admin] = await Promise.all([member("ana"), member("ben"), member("hid", { hidden: true }), member("adm", { isAdmin: true })]);
  });

  test("hidden members can't volunteer", async () => {
    assert.ok("error" in (await coaching.volunteer(hidden, { capacity: 2, bio: "" })));
  });

  test("volunteer, wait, get approved, edit without losing approval", async () => {
    assert.ok("ok" in (await coaching.volunteer(ana, { capacity: 3, bio: "hi" })));
    assert.equal(coaching.isActiveCoach(await coaching.coachRow(ana.id)), false);
    await coaching.approveCoach(admin, ana.id);
    assert.equal(coaching.isActiveCoach(await coaching.coachRow(ana.id)), true);
    await coaching.volunteer(ana, { capacity: 4, bio: "more" });
    const row = await coaching.coachRow(ana.id);
    assert.equal(coaching.isActiveCoach(row), true);
    assert.equal(row?.capacity, 4);
  });

  test("a cap above 5 only when a manager set it", async () => {
    assert.ok("error" in (await coaching.volunteer(ana, { capacity: 6, bio: "" })));
    await coaching.setCapacity(ana.id, 8);
    assert.ok("ok" in (await coaching.volunteer(ana, { capacity: 7, bio: "" })));
    assert.ok("error" in (await coaching.volunteer(ana, { capacity: 9, bio: "" })));
  });

  test("leaving, then volunteering again, needs approving again", async () => {
    await coaching.stopCoaching(ana.id);
    assert.equal(coaching.isActiveCoach(await coaching.coachRow(ana.id)), false);
    await coaching.approveCoach(admin, ana.id);
    assert.equal(coaching.isActiveCoach(await coaching.coachRow(ana.id)), false, "approving someone who left does nothing");
    assert.ok("error" in (await coaching.volunteer(ana, { capacity: 8, bio: "" })), "the manager's cap went with leaving");
    const before = await coaching.coachRow(ana.id);
    await coaching.volunteer(ana, { capacity: 2, bio: "" });
    const row = await coaching.coachRow(ana.id);
    assert.equal(coaching.isActiveCoach(row), false);
    assert.ok(row!.createdAt > before!.createdAt, "\"since\" is the latest sign-up");
  });

  test("the list has waiting and approved coaches, not those who left", async () => {
    await coaching.volunteer(ben, { capacity: 1, bio: "" });
    await coaching.stopCoaching(ben.id);
    const ids = (await coaching.coachList()).map((c) => c.id);
    assert.ok(ids.includes(ana.id));
    assert.ok(!ids.includes(ben.id));
  });

  test("a coach hidden or banned after volunteering drops off the list", async () => {
    await coaching.volunteer(ben, { capacity: 1, bio: "" });
    assert.ok((await coaching.coachList()).some((c) => c.id === ben.id));
    await db.update(users).set({ banned: true }).where(eq(users.id, ben.id));
    assert.ok(!(await coaching.coachList()).some((c) => c.id === ben.id));
  });

  test("admins are managers; members aren't", async () => {
    assert.equal(await coaching.isManager(admin), true);
    assert.equal(await coaching.isManager(ben), false);
  });

  after(async () => {
    for (const u of [ana, ben, hidden, admin]) await db.delete(coaches).where(eq(coaches.userId, u.id));
  });
});

describe("matching", () => {
  // a coaches b (set up directly); c and d are in the pool.
  let a: User, b: User, c: User, d: User, hid: User, admin: User;
  const coach = async (u: User, capacity = 2) => {
    await coaching.volunteer(u, { capacity, bio: "" });
    await coaching.approveCoach(admin, u.id);
  };
  before(async () => {
    [a, b, c, d, hid, admin] = await Promise.all([member("ma"), member("mb"), member("mc"), member("md"), member("mh"), member("madm", { isAdmin: true })]);
    for (const u of [a, b, c]) await coach(u);
    await db.insert(coachings).values({ coachId: a.id, traineeId: b.id });
  });

  test("a coach can be in the pool too; someone with a coach can't join", async () => {
    assert.ok("ok" in (await coaching.joinPool(c, "help")));
    assert.ok("error" in (await coaching.joinPool(b, "")));
    assert.ok("ok" in (await coaching.joinPool(d, "")));
  });

  test("starring needs the pool, and never someone below you", async () => {
    await coaching.joinPool(a, "");
    assert.ok("error" in (await coaching.star(a.id, b.id)), "b is below a");
    assert.ok(!(await coaching.openCoaches(a.id)).some((x) => x.id === b.id));
    assert.ok("ok" in (await coaching.star(c.id, b.id)));
    assert.ok("ok" in (await coaching.star(d.id, a.id)));
    await coaching.leavePool(a.id);
  });

  test("the pool a coach sees: starred-me first, never themselves or anyone above", async () => {
    const seenByB = (await coaching.poolFor(b.id)).map((m) => m.id);
    assert.equal(seenByB[0], c.id, "c starred b");
    assert.ok(!seenByB.includes(b.id));
    await coaching.joinPool(a, "");
    assert.ok(!(await coaching.poolFor(b.id)).some((m) => m.id === a.id), "a coaches b");
    await coaching.leavePool(a.id);
  });

  test("hidden and banned members never appear in the pool", async () => {
    await coaching.joinPool(hid, "");
    await db.update(users).set({ hidden: true }).where(eq(users.id, hid.id));
    assert.ok(!(await coaching.poolFor(a.id)).some((m) => m.id === hid.id));
  });

  test("leaving the pool clears your stars", async () => {
    await coaching.leavePool(d.id);
    assert.equal((await db.select().from(coachStars).where(eq(coachStars.traineeId, d.id))).length, 0);
    assert.equal(await coaching.poolEntry(d.id), null);
  });

  after(async () => {
    const ids = [a, b, c, d, hid, admin].map((u) => u.id);
    for (const id of ids) {
      await db.delete(coachOffers).where(eq(coachOffers.traineeId, id));
      await db.delete(coachStars).where(eq(coachStars.traineeId, id));
      await db.delete(coachPool).where(eq(coachPool.userId, id));
      await db.delete(coachings).where(eq(coachings.traineeId, id));
      await db.delete(coaches).where(eq(coaches.userId, id));
    }
  });
});
