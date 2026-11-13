// Coaching's rules that live in the database (see SPEC.md): the roster now,
// matching and the pair as they're built. Like refactor.test.ts, these need a
// migrated local PGlite and the react-server condition, so `npm test` leaves
// them out:
//   DATABASE_URL=postgres://postgres:postgres@localhost:5434/postgres \
//     npx tsx --conditions=react-server --test --test-force-exit src/lib/characterization/*.test.ts

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import { coaches, db, users } from "@/db";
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
