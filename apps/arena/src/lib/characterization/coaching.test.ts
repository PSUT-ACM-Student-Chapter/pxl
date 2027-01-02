// Coaching's rules that live in the database: the roster now,
// matching and the pair as they're built. Like refactor.test.ts, these need a
// migrated local PGlite and the react-server condition, so `npm test` leaves
// them out (one file at a time: the local PGlite server mixes up queries from
// two test processes at once):
//   DATABASE_URL=postgres://postgres:postgres@localhost:5434/postgres \
//     npx tsx --conditions=react-server --test --test-concurrency=1 --test-force-exit src/lib/characterization/*.test.ts

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { coachAssignments, coachBlocks, coachCharts, coaches, coachSessions, coachFeedback, coachHints, coachRules, coachSubmissions, coachGoals, coachings, coachNotes, coachOffers, coachPool, coachStars, contests, db, kv, notifications, problems, problemTries, ratingChanges, reminderRules, semesters, solves, traineeNotes, users } from "@/db";
import type { User } from "../auth";
import * as coaching from "../coaching";
import * as dash from "../coach-charts";
import * as notebook from "../coach-notebook";
import * as sessions from "../coach-sessions";
import { pressButton } from "../discord-play";
import * as plan from "../coach-topics";
import { markHelp } from "../progress";
import { runReminderAutomations } from "../reminders";
import { addDaysKey, dayKey } from "../scoring";
import { backfillCoachSubmissions, importMember, refreshMember } from "../sync";

const tag = `coach${Date.now()}`;

// A fake Discord for the whole file (coaching DMs members who linked it): Discord
// calls are kept in `calls` and never leave the machine; `failFor` makes DMs to
// that Discord id fail.
process.env.DISCORD_BOT_TOKEN = "fake";
const realFetch = globalThis.fetch;
let calls: { path: string; body: { recipient_id?: string; content?: string } }[] = [];
let failFor: string | null = null;
// A fake Codeforces too: every member has `cfSubs` as their submissions;
// `cfCalls` lists the methods called.
let cfSubs: object[] = [];
let cfCalls: string[] = [];
const fakeCf = (method: string, handle: string) => {
  cfCalls.push(method);
  if (method === "user.info") return [{ handle, rating: 1500, lastOnlineTimeSeconds: Math.floor(Date.now() / 1000) }];
  return method === "user.status" ? cfSubs : [];
};
globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
  const u = String(url);
  const api = u.match(/codeforces\.com\/api\/([\w.]+)\?.*handles?=([^&]+)/);
  if (api) return Response.json({ status: "OK", result: fakeCf(api[1], decodeURIComponent(api[2])) });
  if (!u.includes("/api/v10")) return realFetch(url, init);
  const path = u.replace(/^.*\/api\/v10/, "");
  const body = init?.body ? JSON.parse(String(init.body)) : {};
  calls.push({ path, body });
  if (path === "/users/@me/channels") {
    if (body.recipient_id === failFor) return new Response(JSON.stringify({ message: "Cannot send messages to this user" }), { status: 403 });
    return Response.json({ id: `dm-${body.recipient_id}` });
  }
  return Response.json({ id: "msg" });
}) as typeof fetch;
/** Who got a DM since the last call (Discord ids, in order); fails if anything was posted to a channel. */
const dmsSent = () => {
  const sent = calls.filter((c) => c.path.startsWith("/channels/")).map((c) => c.path.match(/^\/channels\/dm-([^/]+)\/messages$/)?.[1] ?? `NOT A DM: ${c.path}`);
  calls = [];
  return sent;
};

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
  const extra: User[] = [];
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

  test("an offer, accepted, starts the pair and clears the rest", async () => {
    await coaching.joinPool(d, "");
    await coaching.star(d.id, a.id);
    const fromA = await coaching.sendOffer(a, d.id, "hi");
    assert.ok("ok" in fromA);
    assert.ok("error" in (await coaching.sendOffer(a, d.id, "again")), "one pending offer per pair");
    await coaching.sendOffer(c, d.id, "");
    const offers = await coaching.offersFor(d.id);
    assert.equal(offers.length, 2);
    const mine = offers.find((o) => o.coachId === a.id)!;
    assert.ok("ok" in (await coaching.acceptOffer(d.id, mine.id)));
    assert.equal((await coaching.myCoach(d.id))?.coachId, a.id);
    assert.equal(await coaching.poolEntry(d.id), null);
    assert.equal((await db.select().from(coachStars).where(eq(coachStars.traineeId, d.id))).length, 0);
    assert.equal((await coaching.offersFor(d.id)).length, 0, "c's offer was declined");
  });

  test("an accept that would make a loop is refused", async () => {
    // a coaches b and d. b offers to a (a is above b).
    await coaching.joinPool(a, "");
    assert.ok("error" in (await coaching.sendOffer(b, a.id, "")));
    // Sneak one in as if made before the tree changed: accept still refuses.
    const [o] = await db.insert(coachOffers).values({ coachId: b.id, traineeId: a.id }).returning();
    assert.ok("error" in (await coaching.acceptOffer(a.id, o.id)));
    await coaching.leavePool(a.id);
  });

  test("two accepts at once never give two coaches or pass the cap", async () => {
    const [e, f, g] = await Promise.all([member("me"), member("mf"), member("mg")]);
    extra.push(e, f, g);
    await coach(e, 1);
    await coach(f, 1);
    await Promise.all([coaching.joinPool(g, ""), coaching.joinPool(c, "")]);
    // g gets offers from e and f; e offers c too (e's cap is 1).
    const [o1, o2, o3] = await Promise.all([coaching.sendOffer(e, g.id, ""), coaching.sendOffer(f, g.id, ""), coaching.sendOffer(e, c.id, "")]);
    assert.ok("ok" in o1 && "ok" in o2 && "ok" in o3);
    const offersG = await coaching.offersFor(g.id);
    const [eToC] = await coaching.offersFor(c.id);
    const results = await Promise.all([...offersG.map((o) => coaching.acceptOffer(g.id, o.id)), coaching.acceptOffer(c.id, eToC.id)]);
    const pairs = await db.select().from(coachings).where(and(isNull(coachings.endedAt), inArray(coachings.traineeId, [g.id, c.id])));
    assert.equal(pairs.filter((p) => p.traineeId === g.id).length, 1);
    assert.ok(pairs.filter((p) => p.coachId === e.id).length <= 1, "e's cap is 1");
    assert.equal(results.filter((r) => "ok" in r).length, pairs.length);
  });

  test("a coach leaving ends only their coaching pairs and sends trainees back to the pool", async () => {
    // b is coached by a; give b a trainee, then b leaves.
    const h = await member("mhh");
    extra.push(h);
    await coaching.joinPool(h, "");
    await coaching.star(h.id, b.id);
    await coaching.sendOffer(b, h.id, "");
    const [o] = await coaching.offersFor(h.id);
    await coaching.acceptOffer(h.id, o.id);
    const i = await member("mi");
    extra.push(i);
    await coaching.joinPool(i, "");
    await coaching.star(i.id, b.id);
    await coaching.sendOffer(b, i.id, "");
    await coaching.stopCoaching(b.id);
    assert.equal(await coaching.myCoach(h.id), null);
    assert.ok(await coaching.poolEntry(h.id), "h is back in the pool");
    assert.equal((await coaching.myCoach(b.id))?.coachId, a.id, "b keeps their own coach");
    assert.equal((await coaching.offersFor(i.id)).length, 0, "b's offers are withdrawn");
    assert.equal((await db.select().from(coachStars).where(eq(coachStars.coachId, b.id))).length, 0, "stars on b are gone");
  });

  test("a full or departed coach's offer can't be accepted", async () => {
    const j = await member("mj");
    extra.push(j);
    await coaching.joinPool(j, "");
    const [o] = await db.insert(coachOffers).values({ coachId: b.id, traineeId: j.id }).returning();
    assert.ok("error" in (await coaching.acceptOffer(j.id, o.id)), "b left");
  });

  test("a manager pairs directly: any cap, never a loop or a second coach", async () => {
    const [k, l] = await Promise.all([member("mk"), member("ml")]);
    extra.push(k, l);
    await coach(k, 1);
    assert.ok("ok" in (await coaching.pairDirectly(admin, k.cfHandle!, l.cfHandle!)));
    assert.ok("error" in (await coaching.pairDirectly(admin, a.cfHandle!, l.cfHandle!)), "l has a coach");
    assert.ok("error" in (await coaching.pairDirectly(admin, k.cfHandle!, k.cfHandle!)), "no coaching yourself");
    await coach(l);
    assert.ok("error" in (await coaching.pairDirectly(admin, l.cfHandle!, k.cfHandle!)), "k is above l");
    assert.ok("error" in (await coaching.pairDirectly(b, k.cfHandle!, d.cfHandle!)), "only managers");
    const m2 = await member("mm");
    extra.push(m2);
    assert.ok("ok" in (await coaching.pairDirectly(admin, k.cfHandle!, m2.cfHandle!)), "past k's cap of 1");
  });

  test("the coach, the trainee or a manager can end a pair; nobody else", async () => {
    // a coaches b and d.
    const [n, o, p] = await Promise.all([member("mn"), member("mo"), member("mp")]);
    extra.push(n, o, p);
    await coach(n, 3);
    for (const t of [o, p]) await coaching.pairDirectly(admin, n.cfHandle!, t.cfHandle!);
    const pairOf = async (t: User) => (await coaching.myCoach(t.id))!.id;
    assert.ok("error" in (await coaching.endPair(c, await pairOf(o))), "a stranger can't");
    assert.ok("ok" in (await coaching.endPair(n, await pairOf(o))), "the coach can");
    assert.ok(await coaching.poolEntry(o.id), "o is back in the pool");
    const byTrainee = await coaching.endPair(p, await pairOf(p));
    assert.ok("ok" in byTrainee && !byTrainee.managed);
    await coaching.pairDirectly(admin, n.cfHandle!, p.cfHandle!);
    const byManager = await coaching.endPair(admin, await pairOf(p));
    assert.ok("ok" in byManager && byManager.managed);
  });

  test("the tree has every active pair", async () => {
    // a → b, and b's own coach a; a → d.
    const tree = await coaching.coachingTree();
    assert.ok(tree.some((p) => p.coachId === a.id && p.traineeId === b.id));
    assert.ok(tree.some((p) => p.coachId === a.id && p.traineeId === d.id));
    assert.ok(tree.every((p) => p.coachHandle !== undefined && p.traineeHandle !== undefined));
  });

  test("deleting a member ends their pairs first, so their trainees can get a new coach", async () => {
    const [q, r] = await Promise.all([member("mq"), member("mr")]);
    extra.push(r);
    await coach(q);
    await coaching.pairDirectly(admin, q.cfHandle!, r.cfHandle!);
    await coaching.endPairsOf(q.id, admin.id);
    await db.delete(users).where(eq(users.id, q.id));
    assert.equal(await coaching.myCoach(r.id), null);
    assert.ok("ok" in (await coaching.pairDirectly(admin, a.cfHandle!, r.cfHandle!)));
    const [kept] = await db.select().from(coachings).where(and(eq(coachings.traineeId, r.id), isNull(coachings.coachId)));
    assert.ok(kept?.endedAt, "the old pair stays in the archive");
  });

  after(async () => {
    const ids = [a, b, c, d, hid, admin, ...extra].map((u) => u.id);
    for (const id of ids) {
      await db.delete(coachOffers).where(eq(coachOffers.traineeId, id));
      await db.delete(coachOffers).where(eq(coachOffers.coachId, id));
      await db.delete(coachStars).where(eq(coachStars.traineeId, id));
      await db.delete(coachPool).where(eq(coachPool.userId, id));
      await db.delete(coachings).where(eq(coachings.traineeId, id));
      await db.delete(coachings).where(eq(coachings.coachId, id));
      await db.delete(coaches).where(eq(coaches.userId, id));
    }
  });
});

describe("the pair's workspace", () => {
  // coach coaches kid; old coached kid before; boss is an admin; nosy is a stranger.
  let coach: User, kid: User, old: User, boss: User, nosy: User;
  let pair: string, oldPair: string;
  const known = { key: "99998-Z", contestId: 99998, index: "Z", name: "Test Problem", rating: 1400, tags: ["dp"] };
  const solve = (u: User, key: string, solvedAt: Date) =>
    db.insert(solves).values({ userId: u.id, problemKey: key, contestId: Number(key.split("-")[0]), problemIndex: key.split("-")[1], problemName: "x", submissionId: 1, solvedAt, points: 1 });

  before(async () => {
    [coach, kid, old, boss, nosy] = await Promise.all([member("wc"), member("wk"), member("wo"), member("wb", { isAdmin: true }), member("wn")]);
    await db.insert(problems).values(known).onConflictDoNothing();
    for (const u of [coach, old]) {
      await coaching.volunteer(u, { capacity: 2, bio: "" });
      await coaching.approveCoach(boss, u.id);
    }
    await coaching.pairDirectly(boss, old.cfHandle!, kid.cfHandle!);
    oldPair = (await coaching.myCoach(kid.id))!.id;
    await coaching.endPair(old, oldPair);
    await coaching.pairDirectly(boss, coach.cfHandle!, kid.cfHandle!);
    pair = (await coaching.myCoach(kid.id))!.id;
  });

  test("access: self, coach and managers see the current pair; a past coach only theirs; a stranger nothing", async () => {
    const as = (u: User) => coaching.coachingAccess(u, kid.id);
    assert.equal((await as(kid))?.role, "self");
    assert.equal((await as(coach))?.role, "coach");
    assert.equal((await as(boss))?.role, "manager");
    assert.equal(await as(nosy), null);
    const past = await as(old);
    assert.equal(past?.role, "past");
    assert.equal(past?.current, null);
    assert.deepEqual(past?.pairs.map((p) => p.id), [oldPair]);
    assert.equal((await as(coach))?.current?.id, pair);
    assert.deepEqual((await as(kid))?.pairs.map((p) => p.id), [pair, oldPair], "newest first");
  });

  test("only the current coach assigns, problemset IDs must exist, gym problems name optional defaults to contest ID, no duplicates", async () => {
    const add = (u: User, problem: string, name = "") => coaching.assign(u, pair, { problem, name, note: "", dueAt: null });
    assert.ok("error" in (await add(kid, "99998Z")), "not the trainee");
    assert.ok("error" in (await add(old, "99998Z")), "not a past coach");
    assert.ok("error" in (await add(boss, "99998Z")), "not a manager");
    assert.ok("error" in (await add(coach, "not a problem")));
    assert.ok("error" in (await add(coach, "99997Y")), "unknown problemset problem");
    assert.ok("ok" in (await add(coach, "https://codeforces.com/problemset/problem/99998/Z")));
    assert.ok("error" in (await add(coach, "99998-Z")), "duplicate");
    assert.ok("ok" in (await add(coach, "https://codeforces.com/gym/104114/problem/K")), "a gym problem with no name is named by its ID");
    const set = await coaching.problemSet(pair, kid.id);
    assert.deepEqual(set.map((a) => [a.problemKey, a.name, a.rating]), [["104114-K", "104114-K", null], ["99998-Z", "Test Problem", 1400]]);
  });

  test("a solve before or after assigning ticks it off; removing hides it and allows assigning again", async () => {
    await solve(kid, "99998-Z", new Date("2020-01-01"));
    await solve(kid, "104114-K", new Date());
    const set = await coaching.problemSet(pair, kid.id);
    assert.ok(set.every((a) => a.solvedAt), "both done");
    const gym = set.find((a) => a.problemKey === "104114-K")!;
    assert.ok("error" in (await coaching.unassign(kid, gym.id)), "the trainee can't remove");
    assert.ok("ok" in (await coaching.unassign(coach, gym.id)));
    assert.deepEqual((await coaching.problemSet(pair, kid.id)).map((a) => a.problemKey), ["99998-Z"]);
    const [row] = await db.select().from(coachAssignments).where(eq(coachAssignments.id, gym.id));
    assert.ok(row.removedAt, "soft delete");
    assert.ok("ok" in (await coaching.assign(coach, pair, { problem: "104114K", name: "Kingdom", note: "", dueAt: null })));
  });

  test("an ended pair's set is read-only", async () => {
    assert.ok("error" in (await coaching.assign(old, oldPair, { problem: "99998Z", name: "", note: "", dueAt: null })));
  });

  test("only the current coach adds, ticks or deletes goals", async () => {
    const goal = { kind: "custom" as const, title: "Read the DP editorial", target: null, dueAt: null };
    for (const u of [kid, old, boss, nosy]) assert.ok("error" in (await coaching.addGoal(u, pair, goal)));
    assert.ok("error" in (await coaching.addGoal(old, oldPair, goal)), "not on an ended pair");
    assert.ok("ok" in (await coaching.addGoal(coach, pair, goal)));
    const [g] = await coaching.goals(pair, kid.id);
    for (const u of [kid, old, boss]) {
      assert.ok("error" in (await coaching.tickGoal(u, g.id, true)));
      assert.ok("error" in (await coaching.deleteGoal(u, g.id)));
    }
    assert.ok("ok" in (await coaching.tickGoal(coach, g.id, true)));
    assert.ok((await coaching.goals(pair, kid.id))[0].doneAt);
    assert.ok("ok" in (await coaching.tickGoal(coach, g.id, false)));
    assert.equal((await coaching.goals(pair, kid.id))[0].doneAt, null);
    assert.ok("ok" in (await coaching.deleteGoal(coach, g.id)));
    assert.deepEqual(await coaching.goals(pair, kid.id), []);
  });

  test("a rating goal starts from the rating when it was set; a solves goal counts solves since", async () => {
    await db.insert(ratingChanges).values([
      { userId: kid.id, contestId: 99001, contestName: "a", rank: 1, oldRating: 0, newRating: 1200, at: new Date("2020-01-01") },
      { userId: kid.id, contestId: 99002, contestName: "b", rank: 1, oldRating: 1200, newRating: 1350, at: new Date("2021-01-01") },
    ]);
    await solve(kid, "99996-B", new Date("2021-01-01"));
    assert.ok("ok" in (await coaching.addGoal(coach, pair, { kind: "rating", title: "", target: 1600, dueAt: null })));
    assert.ok("ok" in (await coaching.addGoal(coach, pair, { kind: "solves", title: "", target: 30, dueAt: null })));
    await db.update(coachGoals).set({ createdAt: new Date("2020-06-01") }).where(eq(coachGoals.coachingId, pair));
    const list = await coaching.goals(pair, kid.id);
    const rating = list.find((g) => g.kind === "rating")!;
    const count = list.find((g) => g.kind === "solves")!;
    assert.equal(rating.title, "Reach 1600");
    assert.equal(rating.ratingThen, 1200);
    // 99998-Z (2020-01) came before; 99996-B (2021) and 104114-K (today) after.
    assert.equal(count.solvesSince, 2);
    assert.equal(count.title, "Solve 30 problems");
    assert.ok("error" in (await coaching.tickGoal(coach, rating.id, true)), "only custom goals are ticked");
  });

  test("notes: only the current coach writes or deletes; the trainee never reads them", async () => {
    for (const u of [kid, old, boss, nosy]) assert.ok("error" in (await coaching.addNote(u, pair, "kid rushes greedy")));
    assert.ok("error" in (await coaching.addNote(old, oldPair, "too late")), "not on an ended pair");
    assert.ok("ok" in (await coaching.addNote(coach, pair, "kid rushes greedy")));
    const read = async (u: User, p = pair) => coaching.notesFor((await coaching.coachingAccess(u, kid.id))!, p);
    assert.equal(await read(kid), null, "the trainee");
    assert.deepEqual((await read(coach))?.map((n) => n.body), ["kid rushes greedy"]);
    assert.deepEqual((await read(boss))?.map((n) => n.body), ["kid rushes greedy"]);
    assert.equal(await read(old), null, "a past coach can't read the current pair's notes");
    const [n] = (await read(coach))!;
    for (const u of [kid, old, boss]) assert.ok("error" in (await coaching.deleteNote(u, n.id)));
    assert.ok("ok" in (await coaching.deleteNote(coach, n.id)));
    assert.deepEqual(await read(coach), []);
  });

  test("a past coach reads their own old pair: its set, goals and notes", async () => {
    await db.insert(coachNotes).values({ coachingId: oldPair, authorId: old.id, body: "from the old days" });
    await db.insert(coachAssignments).values({ coachingId: oldPair, problemKey: known.key, name: known.name });
    const past = (await coaching.coachingAccess(old, kid.id))!;
    assert.deepEqual((await coaching.notesFor(past, oldPair))?.map((n) => n.body), ["from the old days"]);
    assert.deepEqual((await coaching.problemSet(oldPair, kid.id)).map((a) => a.problemKey), [known.key]);
    assert.equal(past.pairs[0].coachHandle, old.cfHandle);
  });

  test("a deleted coach's pairs, sets and notes stay, shown as a deleted member", async () => {
    await db.delete(coaches).where(eq(coaches.userId, old.id));
    await db.delete(users).where(eq(users.id, old.id));
    const mine = (await coaching.coachingAccess(kid, kid.id))!;
    const gone = mine.pairs.find((p) => p.id === oldPair)!;
    assert.equal(gone.coachId, null);
    assert.equal(gone.coachHandle, null);
    const boss_ = (await coaching.coachingAccess(boss, kid.id))!;
    const kept = (await coaching.notesFor(boss_, oldPair))!;
    assert.deepEqual(kept.map((n) => [n.body, n.authorId]), [["from the old days", null]]);
    assert.equal((await coaching.problemSet(oldPair, kid.id)).length, 1);
  });

  test("blocks: only the current coach plans them, overlaps allowed; deleting any block keeps its problems", async () => {
    const add = (u: User, name: string, startsOn: string, endsOn: string, blockId?: string) => coaching.saveBlock(u, pair, { blockId, name, startsOn, endsOn });
    assert.ok("error" in (await add(kid, "Mine", "2030-01-01", "2030-01-14")), "the trainee can't");
    assert.ok("error" in (await add(boss, "Boss", "2030-01-01", "2030-01-14")), "a manager can't");
    assert.ok("ok" in (await add(coach, "DP", "2030-01-01", "2030-01-14")));
    assert.ok("ok" in (await add(coach, "Graphs", "2030-01-10", "2030-01-24")), "overlapping blocks are allowed");
    const [dp, graphs] = await coaching.blocks(pair);
    assert.deepEqual([dp.name, graphs.name], ["DP", "Graphs"], "by start date");
    assert.ok("ok" in (await add(coach, "Graphs II", "2030-01-15", "2030-02-11", graphs.id)), "re-dating a block works");
    await db.insert(problems).values({ ...known, key: "99996-Y", contestId: 99996, index: "Y" }).onConflictDoNothing();
    assert.ok("error" in (await coaching.assign(coach, pair, { problem: "99996Y", name: "", note: "", dueAt: null, blockId: crypto.randomUUID() })), "a block of no pair");
    assert.ok("ok" in (await coaching.assign(coach, pair, { problem: "99996Y", name: "", note: "", dueAt: null, blockId: graphs.id })));
    assert.ok("ok" in (await coaching.addGoal(coach, pair, { kind: "custom", title: "Graphs goal", target: null, dueAt: null, blockId: graphs.id })));
    const [{ id: otherPair }] = await db.select({ id: coachings.id }).from(coachings).where(eq(coachings.traineeId, kid.id)).orderBy(coachings.startedAt).limit(1);
    assert.ok("error" in (await coaching.saveBlock(coach, otherPair, { name: "Old", startsOn: "2031-01-01", endsOn: "2031-01-14" })), "not on an ended pair");
    const goal = (await coaching.goals(pair, kid.id)).find((g) => g.title === "Graphs goal")!;
    assert.ok("error" in (await coaching.moveToBlock(kid, "goal", goal.id, dp.id)), "the trainee can't move");
    assert.ok("error" in (await coaching.moveToBlock(coach, "goal", goal.id, crypto.randomUUID())), "not into a block of no pair");
    assert.ok("ok" in (await coaching.moveToBlock(coach, "goal", goal.id, null)));
    assert.ok("ok" in (await coaching.moveToBlock(coach, "goal", goal.id, graphs.id)));
    assert.ok("error" in (await coaching.deleteBlock(kid, graphs.id)), "the trainee can't delete");
    assert.ok("ok" in (await coaching.deleteBlock(coach, graphs.id)));
    assert.deepEqual((await coaching.blocks(pair)).map((b) => b.name), ["DP"]);
    const set = await coaching.problemSet(pair, kid.id);
    assert.equal(set.find((x) => x.problemKey === "99996-Y")?.blockId, null, "the problem stays, in no block");
    assert.equal((await coaching.goals(pair, kid.id)).find((g) => g.title === "Graphs goal")?.blockId, null);
    await db.update(coachBlocks).set({ startsOn: "2020-01-01", endsOn: "2020-01-14" }).where(eq(coachBlocks.id, dp.id));
    assert.ok("ok" in (await coaching.deleteBlock(coach, dp.id)), "started/past blocks can also be deleted safely");
    await db.delete(coachBlocks).where(eq(coachBlocks.coachingId, pair));
    await db.delete(coachAssignments).where(eq(coachAssignments.problemKey, "99996-Y"));
    await db.delete(problems).where(eq(problems.key, "99996-Y"));
  });

  test("rules: off until the current coach switches them on; switching on or changing the numbers counts from then", async () => {
    const save = (u: User, on: boolean, p = pair, n: Partial<{ count: number; offset: number; days: number }> = {}) =>
      coaching.saveRule(u, p, "stretch", { on, count: 1, offset: 100, days: 7, ...n });
    const stretch = async () => (await coaching.rules(pair)).find((r) => r.rule === "stretch")!;
    // A start no save would set, so a reset always shows.
    const marked = new Date("2030-01-01T00:00:00Z");
    const mark = () => db.update(coachRules).set({ onSince: marked }).where(eq(coachRules.coachingId, pair));
    assert.deepEqual(
      (await coaching.rules(pair)).map((r) => [r.rule, r.count, r.offset, r.days, r.onSince]),
      [["minimum", 1, 0, 7, null], ["stretch", 1, 100, 7, null]],
      "off, with the defaults (Bare Minimum first, then Stretch)",
    );
    assert.ok("error" in (await save(kid, true)), "the trainee can't");
    assert.ok("error" in (await save(boss, true)), "a manager can't");
    assert.ok("error" in (await save(old, true, oldPair)), "not on an ended pair");
    assert.ok("ok" in (await save(coach, true)));
    assert.ok((await stretch()).onSince, "on from now");
    await mark();
    assert.ok("ok" in (await save(coach, true)));
    assert.deepEqual(await stretch(), { rule: "stretch", count: 1, offset: 100, days: 7, targets: null, onSince: marked }, "saved unchanged: keeps its start");
    assert.ok("ok" in (await save(coach, true, pair, { count: 2, offset: 200, days: 10 })));
    const changed = await stretch();
    assert.deepEqual([changed.count, changed.offset, changed.days], [2, 200, 10]);
    assert.ok(changed.onSince! < marked, "new numbers: old contests aren't judged by them");
    assert.ok("ok" in (await save(coach, false, pair, { count: 2, offset: 200, days: 10 })));
    assert.equal((await stretch()).onSince, null);
    assert.ok("ok" in (await save(coach, true, pair, { count: 2, offset: 200, days: 10 })));
    assert.ok((await stretch()).onSince, "switched on again: counts only from now");
    assert.equal((await coaching.rules(pair)).find((r) => r.rule === "minimum")!.onSince, null, "the other rule is untouched");
    assert.ok("ok" in (await coaching.saveRule(coach, pair, "minimum", { on: true, count: 1, offset: 0, days: 7, targets: { div2: "C", global: "B" } })));
    assert.deepEqual((await coaching.rules(pair)).find((r) => r.rule === "minimum")!.targets, { div2: "C", global: "B" });
    await db.delete(coachRules).where(eq(coachRules.coachingId, pair));
  });

  test("rule results: live contests since the rule was on, judged against the peak before each; off rules show none", async () => {
    const DAY = 86400_000;
    const ago = (days: number) => new Date(Date.now() - days * DAY);
    const sub = (n: number, contestId: number, index: string, participantType: string, verdict = "WRONG_ANSWER") =>
      ({ submissionId: Date.now() * 10 + n, userId: kid.id, contestId, problemKey: `${contestId}-${index}`, verdict, passedTests: 1, participantType, relativeSec: 600, at: ago(1) });
    const start = ago(3);
    await db.delete(contests).where(inArray(contests.id, [99980, 99981, 99982])); // left by a failed run
    await db.insert(contests).values([
      { id: 99980, name: "Rules Round", startsAt: start, durationSec: 7200 },
      { id: 99981, name: "Before The Rule", startsAt: ago(20), durationSec: 7200 },
      { id: 99982, name: "Virtual Only", startsAt: ago(5), durationSec: 7200 },
    ]);
    await db.insert(problems).values([
      { key: "99980-A", contestId: 99980, index: "A", name: "Easy", rating: 1200, tags: [] },
      { key: "99980-B", contestId: 99980, index: "B", name: "Hard", rating: 1600, tags: [] },
    ]).onConflictDoNothing();
    await db.insert(coachSubmissions).values([sub(1, 99980, "A", "CONTESTANT"), sub(2, 99981, "A", "CONTESTANT"), sub(3, 99982, "A", "VIRTUAL")]);
    await solve(kid, "99980-A", ago(1));
    await db.insert(ratingChanges).values({ userId: kid.id, contestId: 99979, contestName: "Old", rank: 1, oldRating: 1300, newRating: 1400, at: ago(30) });
    for (const rule of ["stretch", "minimum"] as const) await coaching.saveRule(coach, pair, rule, { on: true, count: 1, offset: rule === "stretch" ? 100 : 0, days: 7 });
    await db.update(coachRules).set({ onSince: ago(10) }).where(eq(coachRules.coachingId, pair));

    const [stretch, minimum] = await coaching.ruleResults(pair, kid.id, new Date());
    assert.deepEqual(stretch.contests.map((c) => [c.name, c.result, c.bar, c.problems.map((p) => p.key)]), [["Rules Round", "open", 1500, ["99980-B"]]], "virtual and older contests don't count");
    assert.deepEqual(minimum.contests.map((c) => [c.name, c.result, c.problems.map((p) => [p.key, p.inTime])]), [["Rules Round", "pass", [["99980-A", true]]]]);
    assert.equal(+stretch.contests[0].deadline, +start + 7200_000 + 7 * DAY);
    await coaching.saveRule(coach, pair, "stretch", { on: false, count: 1, offset: 100, days: 7 });
    assert.deepEqual((await coaching.ruleResults(pair, kid.id, new Date()))[0].contests, [], "switched off: hidden");

    await db.delete(coachRules).where(eq(coachRules.coachingId, pair));
    await db.delete(coachSubmissions).where(and(eq(coachSubmissions.userId, kid.id), inArray(coachSubmissions.contestId, [99980, 99981, 99982])));
    await db.delete(solves).where(and(eq(solves.userId, kid.id), eq(solves.problemKey, "99980-A")));
    await db.delete(ratingChanges).where(and(eq(ratingChanges.userId, kid.id), eq(ratingChanges.contestId, 99979)));
    await db.delete(problems).where(inArray(problems.contestId, [99980]));
    await db.delete(contests).where(inArray(contests.id, [99980, 99981, 99982]));
  });

  test("the TRAINEES table: one row per active pair with the five numbers, from batched queries", async () => {
    const DAY = 86400_000;
    const ago = (days: number) => new Date(Date.now() - days * DAY);
    const row = async () => (await coaching.traineeTable(new Date())).find((r) => r.id === pair)!;
    assert.equal((await coaching.traineeTable(new Date())).some((r) => r.id === oldPair), false, "an ended pair has no row");
    const before = await row();
    await db.delete(contests).where(eq(contests.id, 99983)); // left by a failed run
    await db.insert(contests).values({ id: 99983, name: "Table Round", startsAt: ago(5), durationSec: 7200 });
    await db.insert(problems).values([
      { key: "99983-A", contestId: 99983, index: "A", name: "Easy", rating: 1200, tags: [] },
      { key: "99983-B", contestId: 99983, index: "B", name: "Old", rating: 1200, tags: [] },
    ]).onConflictDoNothing();
    await db.insert(coachSubmissions).values({ submissionId: Date.now() * 10 + 7, userId: kid.id, contestId: 99983, problemKey: "99983-A", verdict: "WRONG_ANSWER", passedTests: 1, participantType: "CONTESTANT", relativeSec: 600, at: ago(5) });
    await coaching.saveRule(coach, pair, "minimum", { on: true, count: 1, offset: 500, days: 1 }); // no rating history: bar 800 + 500
    await db.update(coachRules).set({ onSince: ago(10) }).where(eq(coachRules.coachingId, pair));
    const today = dayKey(new Date());
    const [blk] = await db.insert(coachBlocks).values({ coachingId: pair, name: "Now", startsOn: today, endsOn: today }).returning();
    await db.insert(coachAssignments).values([
      { coachingId: pair, problemKey: "99983-A", name: "Easy", dueAt: ago(1), blockId: blk.id },
      { coachingId: pair, problemKey: "99983-B", name: "Old", blockId: blk.id },
    ]);
    await solve(kid, "99983-B", ago(20));

    await db.update(users).set({ cfSyncedAt: ago(5) }).where(eq(users.id, kid.id));
    assert.equal((await row()).fails, 0, "not synced since the deadline: a solve in time may not be stored yet");
    await db.update(users).set({ cfSyncedAt: new Date() }).where(eq(users.id, kid.id));
    const r = await row();
    assert.deepEqual([r.trainee, r.coach], [kid.cfHandle, coach.cfHandle]);
    assert.equal(r.overdue, before.overdue + 1, "the unsolved one past its due time");
    assert.equal(r.fails, 1, "Bare minimum failed on Table Round: its window closed 4 days ago");
    assert.deepEqual(r.block, { done: 1, total: 2 }, "solved before it was assigned still counts");
    assert.equal(r.solves14, before.solves14, "a solve 20 days ago isn't recent");
    await solve(kid, "99983-A", ago(2));
    const later = await row();
    assert.deepEqual([later.daysSince, later.solves14, later.overdue, later.block], [Math.min(2, before.daysSince ?? 2), before.solves14 + 1, before.overdue, { done: 2, total: 2 }]);

    await db.update(users).set({ cfSyncedAt: null }).where(eq(users.id, kid.id));
    await db.delete(coachAssignments).where(eq(coachAssignments.blockId, blk.id));
    await db.delete(coachBlocks).where(eq(coachBlocks.id, blk.id));
    await db.delete(coachRules).where(eq(coachRules.coachingId, pair));
    await db.delete(coachSubmissions).where(and(eq(coachSubmissions.userId, kid.id), eq(coachSubmissions.contestId, 99983)));
    await db.delete(solves).where(and(eq(solves.userId, kid.id), inArray(solves.problemKey, ["99983-A", "99983-B"])));
    await db.delete(problems).where(eq(problems.contestId, 99983));
    await db.delete(contests).where(eq(contests.id, 99983));
  });

  test("paste a list: adds what it can, says what it skipped and why, up to 30 at a time", async () => {
    await db.insert(problems).values([{ ...known, key: "99995-A", contestId: 99995, index: "A" }, { ...known, key: "99995-B", contestId: 99995, index: "B" }]).onConflictDoNothing();
    assert.ok("error" in (await coaching.assignMany(kid, pair, "99995A", null)), "only the current coach");
    const r = await coaching.assignMany(coach, pair, "Custom A | https://codeforces.com/contest/99995/problem/A\n99995B\nGym Kingdom | https://codeforces.com/gym/104115/problem/K\nnonsense 99995A 99994Q", null);
    assert.ok("ok" in r);
    assert.match(r.ok, /Added 99995A, 99995B, 104115K\./);
    assert.match(r.ok, /nonsense \(not a problem link or ID\)/);
    assert.match(r.ok, /99994Q \(there's no problem 99994Q in the problemset\)/);
    const saved = await coaching.problemSet(pair, kid.id);
    assert.equal(saved.find((a) => a.problemKey === "99995-A")?.name, "Custom A");
    assert.equal(saved.find((a) => a.problemKey === "99995-B")?.name, known.name);
    assert.equal(saved.find((a) => a.problemKey === "104115-K")?.name, "Gym Kingdom");
    assert.match((await coaching.assignMany(coach, pair, "99995A", null) as { error: string }).error, /99995A \(that problem is already in their set\)/, "nothing added is an error");
    assert.match((await coaching.assignMany(coach, pair, Array.from({ length: 31 }, (_, i) => `${1000 + i}A`).join(" "), null) as { error: string }).error, /30/);
    await db.delete(coachAssignments).where(inArray(coachAssignments.problemKey, ["99995-A", "99995-B", "104115-K"]));
    await db.delete(problems).where(eq(problems.contestId, 99995));
  });

  test("links: an unknown Codeforces link keeps its key and ticks off; the trainee marks any other link done", async () => {
    const add = (problem: string, name = "", dueAt: Date | null = null) => coaching.assign(coach, pair, { problem, name, note: "", dueAt });
    const item = async (key: string) => (await coaching.problemSet(pair, kid.id)).find((a) => a.problemKey === key);
    const before = (await coaching.pairSummaries([pair], new Date())).get(pair)!;
    const overdue = async () => (await coaching.traineeTable(new Date())).find((r) => r.id === pair)!.overdue;
    const overdueBefore = await overdue();

    const url = "https://atcoder.jp/contests/dp/tasks/dp_a";
    assert.ok("error" in (await coaching.assign(kid, pair, { problem: url, name: "", note: "", dueAt: null })), "still only the current coach");
    assert.deepEqual(await add(url, "Frogs", new Date("2020-01-01")), { ok: "Assigned atcoder.jp · dp_a." });
    assert.deepEqual([(await item(url))?.name, (await item(url))?.rating, (await item(url))?.solvedAt], ["Frogs", null, null]);
    assert.ok("error" in (await add(url)), "duplicate");
    assert.ok("ok" in (await coaching.editAssignment(coach, (await item(url))!.id, { problem: url, name: "Frog 1", note: "", dueAt: new Date("2020-01-01") })), "itself is no duplicate");
    assert.equal((await item(url))?.name, "Frog 1");
    const sum = async () => (await coaching.pairSummaries([pair], new Date())).get(pair)!;
    const id = (await item(url))!.id;
    assert.deepEqual([(await sum()).total, (await sum()).overdue, await overdue()], [before.total + 1, before.overdue + 1, overdueBefore + 1], "counts like a problem");
    assert.ok("error" in (await notebook.addFeedback(coach, pair, { assignmentId: id, body: "Nice" })), "no feedback before it's done");

    for (const u of [coach, boss, old, nosy]) assert.ok("error" in (await coaching.markLink(u, id, true)), "only the trainee");
    assert.ok("ok" in (await coaching.markLink(kid, id, true)));
    const first = (await item(url))!.solvedAt;
    assert.ok(first instanceof Date, "done, as a Date");
    await coaching.markLink(kid, id, true);
    assert.deepEqual((await item(url))!.solvedAt, first, "a second click keeps the first time");
    assert.deepEqual([(await sum()).done, (await sum()).overdue, await overdue()], [before.done + 1, before.overdue, overdueBefore]);
    assert.ok("ok" in (await notebook.addFeedback(coach, pair, { assignmentId: id, body: "Nice" })));
    for (const u of [coach, boss, old, nosy]) assert.ok("error" in (await coaching.markLink(u, id, false)), "only the trainee undoes it");
    assert.ok("ok" in (await coaching.markLink(kid, id, false)));
    assert.equal((await item(url))!.solvedAt, null);

    // A done mark survives an edit of the rest, but not a new link: the new item isn't done.
    await coaching.markLink(kid, id, true);
    const edit = (problem: string) => coaching.editAssignment(coach, id, { problem, name: "Frog 1", note: "new note", dueAt: null });
    assert.ok("ok" in (await edit(url)));
    assert.ok((await item(url))!.solvedAt, "same link, still done");
    assert.ok("ok" in (await edit("https://codeforces.com/contest/99975/problem/A")));
    assert.equal((await item("99975-A"))!.solvedAt, null, "a problem isn't done without a solve");
    assert.ok("error" in (await coaching.markLink(kid, id, true)), "problems can't be marked");
    assert.equal((await item("99975-A"))!.solvedAt, null);
    assert.ok("ok" in (await edit(url)));
    assert.equal((await item(url))!.solvedAt, null, "nor is the old link when it comes back");

    await coaching.markLink(kid, id, true);
    assert.ok("ok" in (await coaching.unassign(coach, id)));
    assert.ok("error" in (await coaching.markLink(kid, id, false)), "not once it's removed");

    assert.ok("error" in (await add("99977D")), "a bare ID must still be a known problem");
    assert.deepEqual(await add("https://codeforces.com/contest/99977/problem/D"), { ok: "Assigned 99977D." });
    assert.equal((await sum()).total, before.total + 1);
    await solve(kid, "99977-D", new Date());
    assert.ok((await item("99977-D"))?.solvedAt, "a solve ticks it off");

    const r = await coaching.assignMany(coach, pair, "CSES | https://cses.fi/problemset/task/1640\nhello", null);
    assert.ok("ok" in r && /Added CSES\./.test(r.ok) && /hello \(not a problem link or ID\)/.test(r.ok), JSON.stringify(r));

    await db.delete(coachAssignments).where(inArray(coachAssignments.problemKey, [url, "99977-D", "https://cses.fi/problemset/task/1640"]));
    await db.delete(solves).where(and(eq(solves.userId, kid.id), eq(solves.problemKey, "99977-D")));
  });

  test("links: marking one done counts in its topic, stops block reminders and ends its study session", async () => {
    const url = "https://cses.fi/problemset/task/1068";
    const [block] = await db.insert(coachBlocks).values({ coachingId: pair, name: "Links", startsOn: dayKey(new Date()), endsOn: addDaysKey(dayKey(new Date()), 13) }).returning();
    assert.ok("ok" in (await plan.saveTopic(coach, pair, { title: "Link topic", link: "", note: "", blockId: block.id })));
    const topic = async () => (await plan.topics(pair)).find((t) => t.title === "Link topic")!;
    const topicId = (await topic()).id;
    assert.ok("ok" in (await coaching.assign(coach, pair, { problem: url, name: "", note: "", dueAt: null, blockId: block.id, topicId })));
    const { id } = (await coaching.problemSet(pair, kid.id)).find((a) => a.problemKey === url)!;
    const [rule] = await db.insert(reminderRules).values({ kind: "coach_block_unsolved", scopeId: pair, threshold: 28 }).returning();
    const reminded = async () => {
      await db.delete(notifications).where(and(eq(notifications.userId, kid.id), eq(notifications.category, "reminders")));
      await runReminderAutomations();
      return (await db.select().from(notifications).where(and(eq(notifications.userId, kid.id), eq(notifications.category, "reminders")))).length;
    };

    assert.deepEqual([(await topic()).done, (await topic()).total], [0, 1]);
    assert.equal(await reminded(), 1, "still to do");
    assert.ok("ok" in (await sessions.startSession(kid, "assignment", id)));
    const running = () => db.select().from(coachSessions).where(and(eq(coachSessions.assignmentId, id), isNull(coachSessions.endedAt)));
    await sessions.sessionChecks();
    assert.equal((await running()).length, 1);

    assert.ok("ok" in (await coaching.markLink(kid, id, true)));
    assert.deepEqual([(await topic()).done, (await topic()).total], [1, 1]);
    assert.equal(await reminded(), 0, "nothing left in the block");
    await sessions.sessionChecks();
    assert.equal((await running()).length, 0, "as a solve does");

    await db.delete(reminderRules).where(eq(reminderRules.id, rule.id));
    await db.delete(coachAssignments).where(eq(coachAssignments.id, id));
    await plan.deleteTopic(coach, topicId);
    await db.delete(coachBlocks).where(eq(coachBlocks.id, block.id));
  });

  test("topic-block alignment: picking a topic syncs blockId, and moving across blocks clears mismatched topicId", async () => {
    const today = dayKey(new Date());
    const [b1] = await db.insert(coachBlocks).values({ coachingId: pair, name: "Block One", startsOn: today, endsOn: addDaysKey(today, 10) }).returning();
    const [b2] = await db.insert(coachBlocks).values({ coachingId: pair, name: "Block Two", startsOn: today, endsOn: addDaysKey(today, 15) }).returning();
    assert.ok("ok" in (await plan.saveTopic(coach, pair, { title: "Block One Topic", link: "", note: "", blockId: b1.id })));
    const topicId = (await plan.topics(pair)).find((t) => t.title === "Block One Topic")!.id;
    const url = "https://cses.fi/problemset/task/1083";

    // Assign with mismatched blockId (b2) + topicId (belongs to b1): server aligns blockId to topic's block (b1).
    assert.ok("ok" in (await coaching.assign(coach, pair, { problem: url, name: "", note: "", dueAt: null, blockId: b2.id, topicId })));
    const getRow = async () => (await coaching.problemSet(pair, kid.id)).find((a) => a.problemKey === url)!;
    assert.deepEqual([(await getRow()).blockId, (await getRow()).topicId], [b1.id, topicId], "assign aligns blockId to topic's block");

    // Moving the problem directly to b2 clears topicId since topic belongs to b1.
    const rowId = (await getRow()).id;
    assert.ok("ok" in (await coaching.moveToBlock(coach, "assignment", rowId, b2.id)));
    assert.deepEqual([(await getRow()).blockId, (await getRow()).topicId], [b2.id, null], "moveToBlock clears mismatched topicId");

    // Editing the problem back onto topicId realigns blockId to b1.
    assert.ok("ok" in (await coaching.editAssignment(coach, rowId, { problem: url, name: "", note: "", dueAt: null, blockId: b2.id, topicId })));
    assert.deepEqual([(await getRow()).blockId, (await getRow()).topicId], [b1.id, topicId], "editAssignment aligns blockId to topic's block");

    await db.delete(coachAssignments).where(eq(coachAssignments.id, rowId));
    await plan.deleteTopic(coach, topicId);
    await db.delete(coachBlocks).where(inArray(coachBlocks.id, [b1.id, b2.id]));
  });

  test("group problems: assigned one at a time or in a pasted list, keeping the group code", async () => {
    const link = (i: string) => `https://codeforces.com/group/MWSDmqGsZm/contest/599990/problem/${i}`;
    assert.ok("ok" in (await coaching.assign(coach, pair, { problem: link("A"), name: "Arrays", note: "", dueAt: null })));
    const r = await coaching.assignMany(coach, pair, `${link("B")}, ${link("A")}`, null);
    assert.ok("ok" in r && /Added 599990B\./.test(r.ok) && /599990A \(that problem is already in their set\)/.test(r.ok), JSON.stringify(r));
    const set = (await coaching.problemSet(pair, kid.id)).filter((a) => a.problemKey.startsWith("599990-"));
    assert.deepEqual(set.map((a) => [a.problemKey, a.name, a.groupCode]).sort(), [["599990-A", "Arrays", "MWSDmqGsZm"], ["599990-B", "599990-B", "MWSDmqGsZm"]]);
    assert.ok((await coaching.problemSet(pair, kid.id)).filter((a) => !a.problemKey.startsWith("599990-")).every((a) => a.groupCode === null), "other problems have no group");
    await db.delete(coachAssignments).where(inArray(coachAssignments.problemKey, ["599990-A", "599990-B"]));
  });

  test("edit: only the current coach changes a problem's link, name, note and due date, with assign's checks; hints stay", async () => {
    await db.insert(problems).values({ ...known, key: "99979-A", contestId: 99979, index: "A", name: "Edit Me", rating: 1500, tags: ["math"] }).onConflictDoNothing();
    await coaching.assign(coach, pair, { problem: "99998Z", name: "", note: "", dueAt: null });
    const due = new Date("2030-01-01T10:00:00Z");
    assert.ok("ok" in (await coaching.assign(coach, pair, { problem: "https://codeforces.com/group/MWSDmqGsZm/contest/599991/problem/A", name: "Arrays", note: "old note", dueAt: due })));
    const row = async () => (await coaching.problemSet(pair, kid.id)).find((a) => a.id === id)!;
    const id = (await coaching.problemSet(pair, kid.id)).find((a) => a.problemKey === "599991-A")!.id;
    await coaching.saveHints(coach, id, [{ body: "think", afterMin: 5 }]);
    const edit = (u: User, problem: string, name = "", note = "", dueAt: Date | null = null) => coaching.editAssignment(u, id, { problem, name, note, dueAt });
    assert.ok("error" in (await edit(kid, "99979A")), "not the trainee");
    assert.ok("error" in (await edit(boss, "99979A")), "not a manager");
    assert.ok("error" in (await edit(old, "99979A")), "not a past coach");
    assert.ok("error" in (await edit(coach, "not a problem")));
    assert.ok("error" in (await edit(coach, "99978Q")), "unknown problemset problem");
    assert.ok("error" in (await edit(coach, "99998-Z")), "another problem already in the set");
    assert.ok("ok" in (await edit(coach, "https://codeforces.com/group/MWSDmqGsZm/contest/599991/problem/A", "Arrays 2", "new note", due)), "itself is no duplicate");
    assert.deepEqual([(await row()).name, (await row()).note], ["Arrays 2", "new note"]);
    assert.ok("ok" in (await edit(coach, "https://codeforces.com/problemset/problem/99979/A")));
    let r = await row();
    assert.deepEqual([r.problemKey, r.name, r.rating, r.tags, r.groupCode, r.note, r.dueAt], ["99979-A", "Edit Me", 1500, ["math"], null, null, null], "problemset: its name, rating and tags; empty note and due clear");
    assert.ok("ok" in (await edit(coach, "https://codeforces.com/group/a_b-C9/contest/599992/problem/B", "", "", due)));
    r = await row();
    assert.deepEqual([r.problemKey, r.name, r.rating, r.tags, r.groupCode, r.dueAt?.getTime()], ["599992-B", "599992-B", null, [], "a_b-C9", due.getTime()], "group: named by its ID");
    assert.deepEqual((await coaching.hintsFor([id])).map((h) => h.body), ["think"], "hints stay with it");
    await db.update(coachAssignments).set({ startedAt: new Date(Date.now() - 10 * 60_000) }).where(eq(coachAssignments.id, id));
    assert.ok("ok" in (await coaching.openHint(kid, (await coaching.hintsFor([id]))[0].id)));
    assert.ok("error" in (await edit(coach, "99979A")), "a hint was opened: \"needed help\" belongs to this problem, so the link stays");
    assert.ok("ok" in (await edit(coach, "https://codeforces.com/group/a_b-C9/contest/599992/problem/B", "Renamed", "a note", null)), "name, note and due still change");
    assert.deepEqual([(await row()).problemKey, (await row()).name], ["599992-B", "Renamed"]);
    await coaching.unassign(coach, id);
    assert.ok("error" in (await edit(coach, "99979A")), "not a removed problem");
    await db.delete(coachAssignments).where(eq(coachAssignments.id, id));
    await db.delete(problems).where(eq(problems.contestId, 99979));
  });

  test("order: only the current coach moves a problem up or down its block's list; new ones still land on top", async () => {
    const [blk] = await db.insert(coachBlocks).values({ coachingId: pair, name: "Order", startsOn: "2031-01-01", endsOn: "2031-01-20" }).returning();
    const add = async (key: string, blockId: string | null, daysAgo: number) =>
      (await db.insert(coachAssignments).values({ coachingId: pair, problemKey: key, name: key, blockId, assignedAt: new Date(Date.now() - daysAgo * 86400_000) }).returning())[0].id;
    const [a, b, c, other] = [await add("599980-A", blk.id, 3), await add("599980-B", blk.id, 2), await add("599980-C", blk.id, 1), await add("599980-X", null, 0)];
    const order = async () => (await coaching.problemSet(pair, kid.id)).filter((x) => x.blockId === blk.id).map((x) => x.problemKey.slice(-1)).join("");
    assert.equal(await order(), "CBA", "newest first before any move");
    assert.ok("error" in (await coaching.moveAssignment(kid, a, -1)), "not the trainee");
    assert.ok("error" in (await coaching.moveAssignment(boss, a, -1)), "not a manager");
    assert.ok("ok" in (await coaching.moveAssignment(coach, a, -1)));
    assert.equal(await order(), "CAB");
    assert.ok("ok" in (await coaching.moveAssignment(coach, c, -1)), "the top can't go up: nothing happens");
    assert.ok("ok" in (await coaching.moveAssignment(coach, b, 1)), "the bottom can't go down: nothing happens");
    assert.equal(await order(), "CAB");
    assert.ok("ok" in (await coaching.moveAssignment(coach, c, 1)));
    assert.equal(await order(), "ACB", "kept across reads");
    const loose = (await coaching.problemSet(pair, kid.id)).filter((x) => x.blockId === null).map((x) => x.id);
    assert.ok(loose.includes(other), "the problem outside the block didn't move into it");
    const d = await add("599980-D", blk.id, 0);
    assert.equal(await order(), "DACB", "a new problem lands on top");
    await coaching.moveAssignment(coach, other, 1);
    assert.ok("ok" in (await coaching.moveToBlock(coach, "assignment", b, null)));
    assert.equal((await coaching.problemSet(pair, kid.id)).filter((x) => x.blockId === null)[0].id, b, "moved to another list: on top there, like a new problem");
    assert.ok("ok" in (await coaching.moveToBlock(coach, "assignment", b, blk.id)));
    assert.equal(await order(), "DBAC", "coming back: with the problems never moved (newest first), above the moved ones");
    await coaching.unassign(coach, a);
    assert.ok("ok" in (await coaching.moveAssignment(coach, c, -1)), "removing one doesn't break moving");
    assert.equal(await order(), "DCB");
    assert.ok("error" in (await coaching.moveAssignment(coach, a, -1)), "not a removed problem");
    await db.delete(coachAssignments).where(inArray(coachAssignments.id, [a, b, c, d, other]));
    await db.delete(coachBlocks).where(eq(coachBlocks.id, blk.id));
  });

  test("unsolved tries: problems they tried and never solved, not gym, not already in the set, newest first", async () => {
    const keys = ["99993-A", "99993-B", "99993-C", "99993-D"];
    await db.insert(problems).values(keys.map((key) => ({ ...known, key, contestId: 99993, index: key.slice(-1) }))).onConflictDoNothing();
    const tried = (key: string, daysAgo: number) => ({ userId: kid.id, problemKey: key, wrong: 2, firstAt: new Date(Date.now() - daysAgo * 86400_000), lastSubmissionId: 1 });
    await db.insert(problemTries).values([tried("99993-A", 3), tried("99993-B", 2), tried("99993-C", 1), tried("99993-D", 5), tried("199999-A", 1)]);
    await solve(kid, "99993-B", new Date());
    await coaching.assign(coach, pair, { problem: "99993C", name: "", note: "", dueAt: null });
    assert.deepEqual((await coaching.unsolvedTries(kid.id, pair)).map((p) => p.key), ["99993-A", "99993-D"]);
    await db.delete(problemTries).where(eq(problemTries.userId, kid.id));
    await db.delete(coachAssignments).where(eq(coachAssignments.problemKey, "99993-C"));
    await db.delete(solves).where(and(eq(solves.userId, kid.id), eq(solves.problemKey, "99993-B")));
    await db.delete(problems).where(eq(problems.contestId, 99993));
  });

  test("hints: only the current coach writes up to 3, also after the trainee starts", async () => {
    const add = async (p: string) => (await db.insert(coachAssignments).values({ coachingId: p, problemKey: "99992-H", name: "Hinted" }).returning())[0].id;
    const [a, oldA] = [await add(pair), await add(oldPair)];
    const two = [{ body: "Think DP", afterMin: 10 }, { body: "dp[i][j]", afterMin: 20 }];
    const list = async () => (await coaching.hintsFor([a])).map((h) => [h.position, h.body, h.afterMin]);
    assert.ok("error" in (await coaching.saveHints(kid, a, two)), "the trainee can't");
    assert.ok("error" in (await coaching.saveHints(boss, a, two)), "a manager can't");
    assert.ok("error" in (await coaching.saveHints(old, oldA, two)), "not on an ended pair");
    assert.ok("error" in (await coaching.saveHints(coach, a, [...two, ...two])), "at most 3");
    assert.ok("ok" in (await coaching.saveHints(coach, a, two)));
    assert.deepEqual(await list(), [[1, "Think DP", 10], [2, "dp[i][j]", 20]]);
    assert.ok("ok" in (await coaching.saveHints(coach, a, [{ body: "Only this", afterMin: 5 }])));
    assert.deepEqual(await list(), [[1, "Only this", 5]], "saving replaces them");
    await db.update(coachAssignments).set({ startedAt: new Date() }).where(eq(coachAssignments.id, a));
    assert.ok("ok" in (await coaching.saveHints(coach, a, two)), "started, nothing opened: they can change");
    assert.deepEqual(await list(), [[1, "Think DP", 10], [2, "dp[i][j]", 20]]);
    await db.update(coachAssignments).set({ startedAt: null, removedAt: new Date() }).where(eq(coachAssignments.id, a));
    assert.ok("error" in (await coaching.saveHints(coach, a, two)), "not on a removed problem");
    await db.delete(coachAssignments).where(inArray(coachAssignments.id, [a, oldA]));
  });

  test("hints for the trainee: START, unlocked on the database clock, OPEN; locked or unopened text never loaded", async () => {
    const [{ id: a }] = await db.insert(coachAssignments).values({ coachingId: pair, problemKey: "99992-S", name: "Started" }).returning();
    await coaching.saveHints(coach, a, [{ body: "first idea", afterMin: 1 }, { body: "second idea", afterMin: 60 }]);
    const view = () => coaching.traineeHints([a]);
    let v = await view();
    assert.deepEqual(v.map((h) => [h.position, h.body, h.unlocksAt, h.unlocked]), [[1, null, null, false], [2, null, null, false]], "before START");
    assert.ok("error" in (await coaching.openHint(kid, v[0].id)), "not started yet");
    for (const u of [coach, boss, nosy]) assert.ok("error" in (await coaching.startAssignment(u, a)), "only the trainee starts");
    assert.ok("ok" in (await coaching.startAssignment(kid, a)));
    assert.ok("error" in (await coaching.startAssignment(kid, a)), "once");
    // Started 2 minutes ago: the first is unlocked, the second isn't.
    await db.update(coachAssignments).set({ startedAt: new Date(Date.now() - 2 * 60_000) }).where(eq(coachAssignments.id, a));
    v = await view();
    assert.deepEqual(v.map((h) => [h.unlocked, h.body]), [[true, null], [false, null]], "unlocked, not opened: still no text");
    assert.ok("error" in (await coaching.openHint(kid, v[1].id)), "locked");
    assert.ok("error" in (await coaching.openHint(coach, v[0].id)), "only the trainee opens");
    assert.ok("ok" in (await coaching.openHint(kid, v[0].id)));
    v = await view();
    assert.equal(v[0].body, "first idea");
    assert.ok(v[0].openedAt);
    assert.ok(!JSON.stringify(v).includes("second idea"), "the locked text isn't anywhere in what the page gets");
    const opened = v[0].openedAt;
    assert.ok("ok" in (await coaching.openHint(kid, v[0].id)));
    assert.deepEqual((await view())[0].openedAt, opened, "opening again keeps the first time");
    assert.deepEqual((await coaching.hintsFor([a])).map((h) => Boolean(h.openedAt)), [true, false], "the coach sees which were opened");
    await db.delete(coachAssignments).where(eq(coachAssignments.id, a));
  });

  test("hints after START: an opened hint never changes, and hints before it keep their wait; the rest can change", async () => {
    const [{ id: a }] = await db.insert(coachAssignments).values({ coachingId: pair, problemKey: "99992-E", name: "Edited" }).returning();
    const h = (body: string, afterMin: number) => ({ body, afterMin });
    await coaching.saveHints(coach, a, [h("one", 1), h("two", 60), h("three", 60)]);
    await db.update(coachAssignments).set({ startedAt: new Date(Date.now() - 2 * 60_000) }).where(eq(coachAssignments.id, a));
    const first = (await coaching.hintsFor([a]))[0];
    assert.ok("ok" in (await coaching.openHint(kid, first.id)));
    const openedAt = (await coaching.hintsFor([a]))[0].openedAt;
    assert.ok(openedAt);
    const list = async () => (await coaching.hintsFor([a])).map((x) => [x.position, x.body, x.afterMin]);
    assert.ok("error" in (await coaching.saveHints(coach, a, [h("ONE", 1), h("two", 60)])), "an opened hint's text");
    assert.ok("error" in (await coaching.saveHints(coach, a, [h("one", 5), h("two", 60)])), "an opened hint's wait");
    assert.ok("error" in (await coaching.saveHints(coach, a, [h("two", 60)])), "removing an opened hint");
    assert.ok("ok" in (await coaching.saveHints(coach, a, [h("one", 1), h("two, reworded", 30)])), "unopened ones change; the third goes");
    assert.deepEqual(await list(), [[1, "one", 1], [2, "two, reworded", 30]]);
    const kept = (await coaching.hintsFor([a]))[0];
    assert.deepEqual([kept.id, kept.openedAt], [first.id, openedAt], "the same hint, still opened at the same time");
    assert.equal((await coaching.traineeHints([a]))[0].body, "one", "the trainee still reads it");
    assert.ok("ok" in (await coaching.saveHints(coach, a, [h("one", 1), h("two, reworded", 30), h("new third", 10)])), "adding one");
    // Everything unlocked; they open hint 3 only: hints 1 and 2 decide when it unlocks, so their waits stay.
    await db.update(coachAssignments).set({ startedAt: new Date(Date.now() - 3 * 3600_000) }).where(eq(coachAssignments.id, a));
    assert.ok("ok" in (await coaching.openHint(kid, (await coaching.hintsFor([a]))[2].id)));
    assert.ok("error" in (await coaching.saveHints(coach, a, [h("one", 1), h("two, reworded", 300), h("new third", 10)])), "a wait before an opened hint");
    assert.ok("ok" in (await coaching.saveHints(coach, a, [h("one", 1), h("two, again", 30), h("new third", 10)])), "an unopened hint's text before it");
    assert.deepEqual(await list(), [[1, "one", 1], [2, "two, again", 30], [3, "new third", 10]]);
    await db.delete(coachAssignments).where(eq(coachAssignments.id, a));
  });

  test("learning plan: only the current coach writes items; the trainee and the coach set status; nobody else", async () => {
    const add = (u: User, title: string, link = "", topicId?: string) => plan.saveTopic(u, pair, { topicId, title, link, note: "" });
    assert.ok("error" in (await add(kid, "Mine")), "the trainee can't add");
    assert.ok("error" in (await add(boss, "Boss")), "a manager can't add");
    assert.ok("error" in (await plan.saveTopic(old, oldPair, { title: "Old", link: "", note: "" })), "not on an ended pair");
    assert.ok("error" in (await add(coach, "Bad link", "javascript:alert(1)")), "http(s) links only");
    assert.ok("ok" in (await add(coach, "Binary search on the answer", "https://codeforces.com/blog/entry/1")));
    assert.ok("ok" in (await add(coach, "Exchange arguments")));
    assert.ok("ok" in (await add(coach, "Two pointers")));
    const titles = async () => (await plan.topics(pair)).map((t) => t.title);
    assert.deepEqual(await titles(), ["Binary search on the answer", "Exchange arguments", "Two pointers"], "in the order added");
    const [bs, ex, tp] = await plan.topics(pair);
    assert.equal(bs.status, "todo");
    assert.ok("ok" in (await add(coach, "Binary search", "", bs.id)), "renamed");
    assert.ok("error" in (await plan.saveTopic(coach, pair, { topicId: crypto.randomUUID(), title: "x", link: "", note: "" })), "not an item of theirs");
    assert.ok("error" in (await plan.moveTopic(kid, tp.id, -1)), "the trainee can't reorder");
    assert.ok("ok" in (await plan.moveTopic(coach, tp.id, -1)));
    assert.deepEqual(await titles(), ["Binary search", "Two pointers", "Exchange arguments"]);
    assert.ok("ok" in (await plan.moveTopic(coach, bs.id, -1)), "already first: stays");
    assert.equal((await titles())[0], "Binary search");
    assert.ok("ok" in (await plan.setTopicStatus(kid, ex.id, "learning")));
    let item = (await plan.topics(pair)).find((t) => t.id === ex.id)!;
    assert.deepEqual([item.status, item.statusBy], ["learning", kid.cfHandle], "who changed it last");
    assert.ok(item.statusAt);
    assert.ok("ok" in (await plan.setTopicStatus(coach, ex.id, "todo")), "the coach moves it back");
    item = (await plan.topics(pair)).find((t) => t.id === ex.id)!;
    assert.deepEqual([item.status, item.statusBy], ["todo", coach.cfHandle]);
    for (const u of [boss, old, nosy]) assert.ok("error" in (await plan.setTopicStatus(u, ex.id, "done")), "only the trainee and their coach");
    assert.ok("error" in (await plan.deleteTopic(kid, ex.id)), "the trainee can't delete");
    assert.ok("ok" in (await plan.deleteTopic(coach, ex.id)));
    assert.deepEqual(await titles(), ["Binary search", "Two pointers"]);
    await coaching.endPair(coach, pair);
    assert.ok("error" in (await plan.setTopicStatus(kid, bs.id, "done")), "an ended pair's plan is read-only");
    assert.deepEqual(await titles(), ["Binary search", "Two pointers"], "kept for HISTORY");
    await coaching.pairDirectly(boss, coach.cfHandle!, kid.cfHandle!);
    pair = (await coaching.myCoach(kid.id))!.id;
  });

  test("learning plan: problems tied to an item count done/total; deleting the item keeps them, tied to none", async () => {
    await db.insert(problems).values(["A", "B"].map((index) => ({ key: `99989-${index}`, contestId: 99989, index, name: "x", rating: 1200, tags: [] }))).onConflictDoNothing();
    assert.ok("ok" in (await plan.saveTopic(coach, pair, { title: "Greedy", link: "", note: "" })));
    const greedy = async () => (await plan.topics(pair)).find((t) => t.title === "Greedy")!;
    const { id } = await greedy();
    const assign = (topicId: string | null) => coaching.assign(coach, pair, { problem: "99989A", name: "", note: "", dueAt: null, topicId });
    assert.ok("error" in (await assign(crypto.randomUUID())), "an item of no plan");
    assert.ok("ok" in (await assign(id)));
    assert.ok("ok" in (await coaching.assignMany(coach, pair, "99989B", null, id)));
    const count = async () => ((t) => [t.done, t.total])(await greedy());
    assert.deepEqual(await count(), [0, 2]);
    await solve(kid, "99989-A", new Date());
    assert.deepEqual(await count(), [1, 2], "ticked by the solve");
    const b = (await coaching.problemSet(pair, kid.id)).find((a) => a.problemKey === "99989-B")!;
    assert.equal(b.topicId, id);
    assert.ok("error" in (await plan.moveToTopic(kid, b.id, null)), "the trainee can't move");
    assert.ok("error" in (await plan.moveToTopic(coach, b.id, crypto.randomUUID())), "not into an item of no plan");
    assert.ok("ok" in (await plan.moveToTopic(coach, b.id, null)));
    assert.deepEqual(await count(), [1, 1]);
    assert.ok("ok" in (await plan.moveToTopic(coach, b.id, id)));
    assert.ok("ok" in (await plan.deleteTopic(coach, id)));
    const set = (await coaching.problemSet(pair, kid.id)).filter((a) => a.problemKey.startsWith("99989-"));
    assert.deepEqual(set.map((a) => a.topicId), [null, null], "both stay in the set, tied to none");
    await db.delete(coachAssignments).where(eq(coachAssignments.coachingId, pair));
    await db.delete(solves).where(eq(solves.problemKey, "99989-A"));
    await db.delete(problems).where(eq(problems.contestId, 99989));
  });

  test("notebook: only the owner writes; they, their current coach and managers read; a past coach and strangers can't", async () => {
    const read = async (u: User) => notebook.notebook(await coaching.coachingAccess(u, kid.id), kid.id);
    const write = (u: User, input: Partial<Parameters<typeof notebook.saveTraineeNote>[1]>) => notebook.saveTraineeNote(u, { kind: "general", problemKey: null, body: "", ...input });
    assert.ok("ok" in (await write(kid, { body: "Sort first, then think." })));
    assert.ok("ok" in (await write(kid, { kind: "problem", problemKey: "99998-Z", body: "Key idea: prefix sums" })));
    assert.ok("error" in (await write(kid, { kind: "problem", body: "no problem" })), "a problem note names its problem");
    assert.ok("error" in (await write(kid, { body: "" })), "an empty note");
    assert.ok("ok" in (await write(kid, { kind: "cheatsheet", body: "v1" })));
    assert.ok("ok" in (await write(kid, { kind: "cheatsheet", body: "v2" })), "the cheat sheet is replaced, not added");
    assert.ok("ok" in (await write(kid, { kind: "cheatsheet", body: "" })), "saving it empty clears it");
    assert.equal((await read(kid))!.filter((n) => n.kind === "cheatsheet").length, 0);
    assert.ok("ok" in (await write(kid, { kind: "cheatsheet", body: "v2" })));
    const mine = (await read(kid))!;
    assert.deepEqual(mine.filter((n) => n.kind === "cheatsheet").map((n) => n.body), ["v2"]);
    assert.equal(mine.length, 3);
    for (const u of [coach, boss]) assert.equal((await read(u))?.length, 3, "the current coach and managers read it");
    for (const u of [old, nosy]) assert.equal(await read(u), null, "a past coach and a stranger don't");
    const general = mine.find((n) => n.kind === "general")!;
    for (const u of [coach, boss, old, nosy]) {
      assert.ok("error" in (await write(u, { noteId: general.id, body: "edited" })), "only the owner edits");
      assert.ok("error" in (await notebook.deleteTraineeNote(u, general.id)), "only the owner deletes");
    }
    assert.ok("ok" in (await write(kid, { noteId: general.id, body: "Sort first." })));
    assert.equal((await read(kid))![0].body, "Sort first.", "the last edited comes first");
    assert.ok("ok" in (await notebook.deleteTraineeNote(kid, general.id)));
    assert.equal((await read(kid))!.length, 2);
    await db.delete(traineeNotes).where(eq(traineeNotes.userId, kid.id));
  });

  test("feedback: the current coach writes it on a done problem or the pair; the trainee reads it, never the private notes", async () => {
    await db.insert(problems).values(["A", "B"].map((index) => ({ key: `99987-${index}`, contestId: 99987, index, name: "x", rating: 1200, tags: [] }))).onConflictDoNothing();
    for (const p of ["99987A", "99987B"]) assert.ok("ok" in (await coaching.assign(coach, pair, { problem: p, name: "", note: "", dueAt: null })));
    await solve(kid, "99987-A", new Date());
    const set = await coaching.problemSet(pair, kid.id);
    const done = set.find((a) => a.problemKey === "99987-A")!;
    const open = set.find((a) => a.problemKey === "99987-B")!;
    assert.equal(done.submissionId, 1, "the accepted submission, for its link");
    const give = (u: User, assignmentId: string | null, body: string, pairId = pair) => notebook.addFeedback(u, pairId, { assignmentId, body });
    assert.ok("ok" in (await give(coach, done.id, "Clean code. Try it in O(n).")));
    assert.ok("ok" in (await give(coach, null, "Great week overall.")));
    assert.ok("error" in (await give(coach, open.id, "too early")), "only on a done problem");
    assert.ok("error" in (await give(coach, crypto.randomUUID(), "x")), "not a problem of this pair");
    assert.ok("error" in (await give(coach, null, "")), "empty");
    for (const u of [kid, boss, nosy]) assert.ok("error" in (await give(u, null, "me too")), "only the current coach writes");
    assert.ok("error" in (await give(old, null, "old", oldPair)), "not on an ended pair");
    await coaching.addNote(coach, pair, "PRIVATE-NOTE");
    const read = async (u: User) => notebook.feedbackFor(await coaching.coachingAccess(u, kid.id), pair);
    const seen = (await read(kid))!;
    // Both are written in the same millisecond or two, so their order isn't checked here.
    assert.deepEqual(seen.map((f) => f.body).sort(), ["Clean code. Try it in O(n).", "Great week overall."]);
    assert.deepEqual(seen.map((f) => f.problemKey).sort(), ["99987-A", null]);
    assert.equal(await coaching.notesFor((await coaching.coachingAccess(kid, kid.id))!, pair), null, "the trainee still never gets the notes");
    assert.ok(!JSON.stringify(seen).includes("PRIVATE-NOTE"));
    for (const u of [coach, boss]) assert.equal((await read(u))?.length, 2);
    for (const u of [old, nosy]) assert.equal(await read(u), null, "not their pair");
    assert.ok("error" in (await notebook.deleteFeedback(kid, seen[0].id)), "only the current coach deletes");
    assert.ok("ok" in (await notebook.deleteFeedback(coach, seen[0].id)));
    assert.equal((await read(kid))!.length, 1);
    await db.delete(coachNotes).where(eq(coachNotes.coachingId, pair));
    await db.delete(coachAssignments).where(eq(coachAssignments.coachingId, pair));
    await db.delete(solves).where(eq(solves.problemKey, "99987-A"));
    await db.delete(problems).where(eq(problems.contestId, 99987));
  });

  test("dashboard: only the current coach adds, reorders and deletes charts; at most 12", async () => {
    const add = (u: User, by: "verdict" | "tag" | "week", p = pair) => dash.addChart(u, p, { count: "submissions", by, frame: "30d" });
    for (const u of [kid, boss, nosy]) assert.ok("error" in (await add(u, "verdict")), "only the current coach");
    assert.ok("error" in (await add(old, "verdict", oldPair)), "not on an ended pair");
    assert.ok("error" in (await dash.addChart(coach, pair, { count: "solves", by: "test", frame: "30d" })), "solves have no failing test");
    for (const by of ["verdict", "tag", "week"] as const) assert.ok("ok" in (await add(coach, by)));
    const bys = async () => (await dash.charts(pair)).map((c) => c.by);
    assert.deepEqual(await bys(), ["verdict", "tag", "week"], "in the order added");
    const [v, , w] = await dash.charts(pair);
    for (const u of [kid, boss]) assert.ok("error" in (await dash.moveChart(u, w.id, -1)));
    assert.ok("ok" in (await dash.moveChart(coach, w.id, -1)));
    assert.deepEqual(await bys(), ["verdict", "week", "tag"]);
    assert.ok("error" in (await dash.deleteChart(kid, v.id)), "the trainee can't delete");
    assert.ok("ok" in (await dash.deleteChart(coach, v.id)));
    assert.deepEqual(await bys(), ["week", "tag"]);
    for (let i = 0; i < dash.MAX_CHARTS - 2; i++) await add(coach, "tag");
    assert.ok("error" in (await add(coach, "tag")), "at most 12");
    await db.delete(coachCharts).where(eq(coachCharts.coachingId, pair));
  });

  test("dashboard data: submissions get their problem's rating and tags, solves their time into the contest", async () => {
    await db.insert(problems).values({ key: "99986-A", contestId: 99986, index: "A", name: "x", rating: 1700, tags: ["dp"] }).onConflictDoNothing();
    const at = new Date(Date.now() - 3600_000);
    const sub = (submissionId: number, verdict: string) => ({ submissionId, userId: kid.id, contestId: 99986, problemKey: "99986-A", verdict, passedTests: 4, participantType: "CONTESTANT", relativeSec: 900, at });
    await db.insert(coachSubmissions).values([sub(99986001, "WRONG_ANSWER"), sub(99986002, "OK")]);
    await db.insert(solves).values({ userId: kid.id, problemKey: "99986-A", contestId: 99986, problemIndex: "A", problemName: "x", problemRating: 1700, tags: ["dp"], submissionId: 99986002, solvedAt: at, points: 1, help: true });
    const d = await dash.chartData(kid.id, new Date(Date.now() - 2 * 3600_000));
    const mine = (l: typeof d.solves) => l.filter((s) => s.contestId === 99986); // earlier tests leave other solves
    assert.deepEqual(mine(d.submissions).map((s) => [s.verdict, s.rating, s.tags, s.relativeSec]).sort(), [["OK", 1700, ["dp"], 900], ["WRONG_ANSWER", 1700, ["dp"], 900]]);
    assert.deepEqual(mine(d.solves).map((s) => [s.verdict, s.rating, s.relativeSec, s.passedTests, s.help]), [["OK", 1700, 900, 4, true]]);
    const later = await dash.chartData(kid.id, new Date(at.getTime() + 1));
    assert.deepEqual([mine(later.submissions), mine(later.solves)], [[], []], "only since `since`");
    await db.delete(coachSubmissions).where(eq(coachSubmissions.contestId, 99986));
    await db.delete(solves).where(eq(solves.problemKey, "99986-A"));
    await db.delete(problems).where(eq(problems.contestId, 99986));
  });

  test("CHECK NOW: the trainee and their coach may refresh after a minute, anyone else after 5", async () => {
    for (const u of [kid, coach]) assert.equal(await coaching.refreshAge(u, kid.id), 60_000);
    for (const u of [boss, old, nosy, null]) assert.equal(await coaching.refreshAge(u, kid.id), 5 * 60_000);
    // Synced 30 s ago: even CHECK NOW is refused, before any Codeforces call.
    await db.update(users).set({ cfSyncedAt: new Date(Date.now() - 30_000) }).where(eq(users.id, kid.id));
    assert.equal(await refreshMember(kid.id, 60_000), false);
  });

  after(async () => {
    const ids = [coach, kid, old, boss, nosy].map((u) => u.id);
    await db.delete(solves).where(inArray(solves.userId, ids));
    await db.delete(ratingChanges).where(inArray(ratingChanges.userId, ids));
    await db.delete(coachings).where(inArray(coachings.traineeId, ids));
    await db.delete(coachPool).where(inArray(coachPool.userId, ids));
    await db.delete(coaches).where(inArray(coaches.userId, ids));
    await db.delete(users).where(inArray(users.id, ids));
    await db.delete(problems).where(inArray(problems.contestId, [known.contestId, 99990]));
    await db.delete(contests).where(eq(contests.id, 99990));
  });
});

describe("coached submissions", () => {
  let coach: User, kid: User, loner: User, boss: User;
  let pair: string;
  const base = Date.now() * 10;
  const sub = (n: number, verdict: string) => ({
    id: base + n, contestId: 99989, creationTimeSeconds: 1_700_000_000 + n, relativeTimeSeconds: 60 * n, passedTestCount: 2, verdict,
    problem: { contestId: 99989, index: "A", name: "x", type: "PROGRAMMING", tags: [] },
    author: { participantType: "CONTESTANT", members: [] },
  });
  const stored = async (u: User) => (await db.select().from(coachSubmissions).where(eq(coachSubmissions.userId, u.id))).map((r) => r.submissionId - base).sort();

  before(async () => {
    [coach, kid, loner, boss] = await Promise.all([member("sc"), member("sk"), member("sl"), member("sb", { isAdmin: true })]);
    await coaching.volunteer(coach, { capacity: 2, bio: "" });
    await coaching.approveCoach(boss, coach.id);
    await coaching.pairDirectly(boss, coach.cfHandle!, kid.cfHandle!);
    pair = (await coaching.myCoach(kid.id))!.id;
  });

  test("the sync stores a coached member's judged submissions, and nobody else's", async () => {
    cfSubs = [sub(1, "OK"), sub(2, "WRONG_ANSWER"), sub(3, "TESTING")];
    for (const u of [kid, loner]) await importMember(u.id);
    assert.deepEqual(await stored(kid), [1, 2], "the one still being judged comes with a later sync");
    assert.deepEqual(await stored(loner), []);
  });

  test("a hint opened before the first AC marks the solve helped, and PROGRESS can't undo it; opened after changes nothing", async () => {
    const at = (n: number) => new Date((1_700_000_000 + n) * 1000);
    const assigned: string[] = [];
    for (const [index, openedAt] of [["B", at(5)], ["C", at(20)]] as const) {
      const [{ id }] = await db.insert(coachAssignments).values({ coachingId: pair, problemKey: `99989-${index}`, name: "x", startedAt: at(0) }).returning();
      await db.insert(coachHints).values({ assignmentId: id, position: 1, body: "h", afterMin: 1, openedAt });
      assigned.push(id);
    }
    const ok = (n: number, index: string) => ({ ...sub(n, "OK"), problem: { ...sub(n, "OK").problem, index } });
    cfSubs = [ok(10, "B"), ok(11, "C")];
    await importMember(kid.id);
    const help = async (key: string) => (await db.select({ help: solves.help }).from(solves).where(and(eq(solves.userId, kid.id), eq(solves.problemKey, key))))[0]?.help;
    assert.equal(await help("99989-B"), true, "hint opened at 5, AC at 10");
    assert.equal(await help("99989-C"), null, "hint opened at 20, after the AC at 11");
    await markHelp(kid.id, "99989-B", false);
    await markHelp(kid.id, "99989-B", null);
    assert.equal(await help("99989-B"), true, "neither solo nor unmarked");
    await markHelp(kid.id, "99989-C", false);
    assert.equal(await help("99989-C"), false, "theirs to mark");
    await db.delete(coachAssignments).where(inArray(coachAssignments.id, assigned));
    await db.delete(coachSubmissions).where(inArray(coachSubmissions.submissionId, [base + 10, base + 11]));
  });

  test("backfill: the whole history once per pair, with one user.status call; kept after the pair ends", async () => {
    cfSubs = [sub(1, "OK"), sub(4, "TIME_LIMIT_EXCEEDED"), sub(5, "OK")];
    cfCalls = [];
    assert.equal(await backfillCoachSubmissions({ traineeId: kid.id }), 1);
    assert.deepEqual(cfCalls, ["user.status"]);
    assert.deepEqual(await stored(kid), [1, 2, 4, 5], "insert or skip");
    assert.equal(await backfillCoachSubmissions({ traineeId: kid.id }), 0);
    assert.equal(await backfillCoachSubmissions({ traineeId: loner.id }), 0, "no coach, no backfill");
    assert.deepEqual(cfCalls, ["user.status"]);
    await coaching.endPair(coach, pair);
    assert.deepEqual(await stored(kid), [1, 2, 4, 5]);
  });

  after(async () => {
    const ids = [coach, kid, loner, boss].map((u) => u.id);
    await db.delete(kv).where(eq(kv.key, `coaching:subs-backfill:${pair}`));
    await db.delete(coachings).where(inArray(coachings.traineeId, ids));
    await db.delete(coaches).where(inArray(coaches.userId, ids));
    await db.delete(users).where(inArray(users.id, ids));
  });
});

describe("a new semester", () => {
  // boss coaches kid and kit; then a new semester starts.
  let boss: User, kid: User, kit: User, nosy: User, admin: User;
  let oldSemester: string, newSemester: string;
  const pairOf = async (t: User) => (await coaching.myCoach(t.id))!.id;
  const asked = async (u: User) => (await coaching.renewalQuestions(u.id)).map((q) => q.id);
  before(async () => {
    [boss, kid, kit, nosy, admin] = await Promise.all([member("sboss"), member("skid"), member("skit"), member("snosy"), member("sadm", { isAdmin: true })]);
    await coaching.volunteer(boss, { capacity: 3, bio: "" });
    await coaching.approveCoach(admin, boss.id);
    for (const t of [kid, kit]) await coaching.pairDirectly(admin, boss.cfHandle!, t.cfHandle!);
    [{ id: oldSemester }] = await db.select({ id: semesters.id }).from(semesters).where(eq(semesters.isCurrent, true));
    newSemester = await db.transaction(async (tx) => {
      await tx.update(semesters).set({ isCurrent: false }).where(eq(semesters.id, oldSemester));
      const [s] = await tx.insert(semesters).values({ slug: tag, name: tag, startsAt: new Date(), isCurrent: true }).returning();
      return s.id;
    });
  });

  test("both sides of an older pair are asked; a pair from this semester isn't", async () => {
    const [kidPair, kitPair] = [await pairOf(kid), await pairOf(kit)];
    assert.deepEqual((await asked(boss)).sort(), [kidPair, kitPair].sort());
    assert.deepEqual(await asked(kid), [kidPair]);
    const fresh = await member("sfresh");
    await coaching.pairDirectly(admin, boss.cfHandle!, fresh.cfHandle!);
    assert.deepEqual(await asked(fresh), []);
    assert.ok(!(await asked(boss)).includes(await pairOf(fresh)));
    await coaching.endPair(admin, await pairOf(fresh));
    await db.delete(coachings).where(eq(coachings.traineeId, fresh.id));
    await db.delete(coachPool).where(eq(coachPool.userId, fresh.id));
    await db.delete(users).where(eq(users.id, fresh.id));
  });

  test("nobody else can answer", async () => {
    assert.ok("error" in (await coaching.answerRenewal(nosy, await pairOf(kid), "end")));
    assert.ok(await coaching.myCoach(kid.id));
  });

  test("KEEP hides the question for that side; once both keep, it's gone and the pair goes on", async () => {
    const pair = await pairOf(kid);
    assert.ok("ok" in (await coaching.answerRenewal(boss, pair, "keep")));
    assert.ok(!(await asked(boss)).includes(pair));
    assert.deepEqual(await asked(kid), [pair], "the trainee is still asked");
    assert.ok("ok" in (await coaching.answerRenewal(kid, pair, "keep")));
    assert.deepEqual(await asked(kid), []);
    assert.equal(await pairOf(kid), pair);
  });

  test("an unanswered pair stays active; END from either side ends it", async () => {
    const pair = await pairOf(kit);
    assert.ok(await coaching.myCoach(kit.id), "nothing ends on its own");
    assert.ok("ok" in (await coaching.answerRenewal(kit, pair, "end")));
    assert.equal(await coaching.myCoach(kit.id), null);
    assert.ok(await coaching.poolEntry(kit.id), "back in the pool");
    assert.ok(!(await asked(boss)).includes(pair));
    assert.ok("error" in (await coaching.answerRenewal(boss, pair, "keep")), "an ended pair can't be answered");
  });

  after(async () => {
    const ids = [boss, kid, kit, nosy, admin].map((u) => u.id);
    await db.delete(coachings).where(inArray(coachings.traineeId, ids));
    await db.delete(coachPool).where(inArray(coachPool.userId, ids));
    await db.delete(coaches).where(inArray(coaches.userId, ids));
    await db.delete(users).where(inArray(users.id, ids));
    await db.transaction(async (tx) => {
      await tx.delete(semesters).where(eq(semesters.id, newSemester));
      await tx.update(semesters).set({ isCurrent: true }).where(eq(semesters.id, oldSemester));
    });
  });
});

describe("the profile badge", () => {
  let pro: User, waiting: User, gone: User, kid: User, admin: User;
  before(async () => {
    [pro, waiting, gone, kid, admin] = await Promise.all([member("bpro"), member("bwait"), member("bgone"), member("bkid"), member("badm", { isAdmin: true })]);
    for (const u of [pro, waiting, gone]) await coaching.volunteer(u, { capacity: 2, bio: "" });
    for (const u of [pro, gone]) await coaching.approveCoach(admin, u.id);
    await coaching.stopCoaching(gone.id);
  });

  test("approved coaches get the badge with their trainee count; waiting and left ones don't", async () => {
    assert.equal(await coaching.coachBadge(pro.id), 0);
    await coaching.pairDirectly(admin, pro.cfHandle!, kid.cfHandle!);
    assert.equal(await coaching.coachBadge(pro.id), 1);
    assert.equal(await coaching.coachBadge(waiting.id), null);
    assert.equal(await coaching.coachBadge(gone.id), null);
    assert.equal(await coaching.coachBadge(kid.id), null);
  });

  after(async () => {
    const ids = [pro, waiting, gone, kid, admin].map((u) => u.id);
    await db.delete(coachings).where(inArray(coachings.traineeId, ids));
    await db.delete(coachPool).where(inArray(coachPool.userId, ids));
    await db.delete(coaches).where(inArray(coaches.userId, ids));
    await db.delete(users).where(inArray(users.id, ids));
  });
});

describe("study sessions", () => {
  let coach: User, kid: User, boss: User, other: User;
  let pair: string, problem: string, topic: string, foreign: string;

  before(async () => {
    [coach, kid, boss, other] = await Promise.all([member("sc"), member("sk"), member("sb", { isAdmin: true }), member("so")]);
    await coaching.volunteer(coach, { capacity: 2, bio: "" });
    await coaching.approveCoach(boss, coach.id);
    await coaching.pairDirectly(boss, coach.cfHandle!, kid.cfHandle!);
    await coaching.pairDirectly(boss, coach.cfHandle!, other.cfHandle!);
    pair = (await coaching.myCoach(kid.id))!.id;
    const otherPair = (await coaching.myCoach(other.id))!.id;
    [{ id: problem }, { id: foreign }] = await db
      .insert(coachAssignments)
      .values([
        { coachingId: pair, problemKey: "99997-A", name: "Mine" },
        { coachingId: otherPair, problemKey: "99997-A", name: "Theirs" },
      ])
      .returning({ id: coachAssignments.id });
    assert.ok("ok" in (await plan.saveTopic(coach, pair, { title: "Binary search", link: "", note: "" })));
    topic = (await plan.topics(pair))[0].id;
  });

  const running = () => db.select().from(coachSessions).where(and(eq(coachSessions.coachingId, pair), isNull(coachSessions.endedAt)));

  test("only the trainee starts one, on their own plan", async () => {
    assert.ok("error" in (await sessions.startSession(coach, "assignment", problem)), "not the coach");
    assert.ok("error" in (await sessions.startSession(kid, "assignment", foreign)), "not another pair's problem");
    assert.deepEqual(await running(), []);
  });

  test("starting another stops the first; one runs at a time, even in the database", async () => {
    assert.ok("ok" in (await sessions.startSession(kid, "assignment", problem)));
    assert.ok("ok" in (await sessions.startSession(kid, "topic", topic)));
    const now = await running();
    assert.equal(now.length, 1);
    assert.equal(now[0].topicId, topic);
    assert.equal((await db.select().from(coachSessions).where(eq(coachSessions.coachingId, pair))).length, 2);
    // The unique index is checked by its definition: a refused insert left the local PGlite server's next query
    // reading the wrong answer now and then, so the test doesn't make one.
    const [index] = await db.execute<{ indexdef: string }>(sql`select indexdef from pg_indexes where indexname = 'coach_sessions_one_running_idx'`);
    assert.match(index.indexdef, /UNIQUE INDEX .* \(coaching_id\) WHERE \(ended_at IS NULL\)/);
    // Two starts at once take turns on the pair's row lock; the local PGlite runs one transaction at a time, so that isn't tested here.
  });

  test("the running session comes with what it's on", async () => {
    assert.ok("ok" in (await sessions.startSession(kid, "assignment", problem)));
    const r = await sessions.runningSession(pair);
    assert.equal(r?.assignmentId, problem);
    assert.equal(r?.name, "99997A · Mine");
    assert.ok("ok" in (await sessions.startSession(kid, "topic", topic)));
    assert.equal((await sessions.runningSession(pair))?.name, "Binary search");
  });

  test("stopping ends it; nothing left to stop after", async () => {
    assert.ok("ok" in (await sessions.stopSession(kid)));
    assert.deepEqual(await running(), []);
    assert.ok("error" in (await sessions.stopSession(kid)));
    assert.equal(await sessions.runningSession(pair), null);
  });

  test("the pair's sessions, newest first, for the coach's totals", async () => {
    const list = await sessions.pairSessions(pair);
    assert.ok(list.length >= 4);
    assert.ok(list.every((s, i) => i === 0 || list[i - 1].startedAt >= s.startedAt));
    assert.ok(list.every((s) => s.endedAt), "all stopped by now");
    assert.ok(list.some((s) => s.assignmentId === problem) && list.some((s) => s.topicId === topic));
  });

  // The still-there check (from the cron), with the fake Discord above.
  const backdate = async (hours: number, checkHours: number | null = null) => {
    const [s] = await running();
    const now = Date.now();
    const at = (h: number) => new Date(now - h * 3600_000);
    const startedAt = at(hours);
    const checkSentAt = checkHours === null ? null : at(checkHours);
    await db.update(coachSessions).set({ startedAt, checkSentAt }).where(eq(coachSessions.id, s.id));
    return { id: s.id, startedAt, checkSentAt };
  };
  const session = async (id: string) => (await db.select().from(coachSessions).where(eq(coachSessions.id, id)))[0];

  test("4 h in: one DM with I'M STILL HERE; answering keeps it", async () => {
    await db.update(users).set({ discordId: `${tag}-skid` }).where(eq(users.id, kid.id));
    assert.ok("ok" in (await sessions.startSession(kid, "topic", topic)));
    const s = await backdate(4.2);
    dmsSent();
    await sessions.sessionChecks();
    const posted = calls.filter((c) => c.path.startsWith("/channels/"));
    assert.deepEqual(dmsSent(), [`${tag}-skid`]);
    assert.match(JSON.stringify(posted[0].body), new RegExp(`session:here:${s.id}`), "the button");
    assert.match(posted[0].body.content ?? "", /Binary search/);
    assert.ok((await session(s.id)).checkSentAt, "waiting for an answer");
    await sessions.sessionChecks();
    assert.deepEqual(dmsSent(), [], "once");
    assert.deepEqual(await pressButton(`session:here:${s.id}`, `${tag}-nobody`), { whisper: "Use **/link** to connect your Discord to your PXL Arena account first." });
    const pressed = await pressButton(`session:here:${s.id}`, `${tag}-skid`);
    assert.ok(pressed.edit, "the DM says it's kept");
    const kept = await session(s.id);
    assert.equal(kept.checkSentAt, null);
    assert.equal(kept.endedAt, null);
    await sessions.sessionChecks();
    assert.deepEqual(dmsSent(), [], "round 1 was asked already; round 2 comes at 8 h");
  });

  test("no answer within 1 h: stopped when the DM was sent, auto-stopped; the Arena answer works too", async () => {
    const s = await backdate(5.5, 1.1);
    await sessions.sessionChecks();
    const stopped = await session(s.id);
    assert.ok(stopped.autoStopped);
    assert.equal(stopped.endedAt?.getTime(), s.checkSentAt?.getTime());
    assert.ok("error" in (await sessions.answerStillHere(kid, s.id)), "too late");
    assert.ok("ok" in (await sessions.startSession(kid, "topic", topic)));
    const t = await backdate(4.5, 0.2);
    assert.ok("error" in (await sessions.answerStillHere(other, t.id)), "only the trainee");
    assert.ok("ok" in (await sessions.answerStillHere(kid, t.id)));
    assert.equal((await session(t.id)).checkSentAt, null);
    await sessions.stopSession(kid);
  });

  test("no Discord, or a DM that fails: stopped at 4 h", async () => {
    await db.update(users).set({ discordId: null }).where(eq(users.id, kid.id));
    assert.ok("ok" in (await sessions.startSession(kid, "topic", topic)));
    const s = await backdate(4.4);
    await sessions.sessionChecks();
    let ended = await session(s.id);
    assert.ok(ended.autoStopped);
    assert.equal(ended.endedAt?.getTime(), s.startedAt.getTime() + 4 * 3600_000);
    await db.update(users).set({ discordId: `${tag}-skid` }).where(eq(users.id, kid.id));
    failFor = `${tag}-skid`;
    assert.ok("ok" in (await sessions.startSession(kid, "topic", topic)));
    const t = await backdate(4.4);
    await sessions.sessionChecks();
    failFor = null;
    dmsSent();
    ended = await session(t.id);
    assert.ok(ended.autoStopped, "DMs closed counts as no Discord");
    assert.equal(ended.endedAt?.getTime(), t.startedAt.getTime() + 4 * 3600_000);
  });

  test("solving the problem stops its session at the solve", async () => {
    assert.ok("ok" in (await sessions.startSession(kid, "assignment", problem)));
    const s = await backdate(2);
    const solvedAt = new Date(Date.now() - 3600_000);
    await db.insert(solves).values({ userId: kid.id, problemKey: "99997-A", contestId: 99997, problemIndex: "A", problemName: "x", submissionId: 1, solvedAt, points: 1 });
    await sessions.sessionChecks();
    const ended = await session(s.id);
    assert.equal(ended.endedAt?.getTime(), solvedAt.getTime());
    assert.equal(ended.autoStopped, false);
    await db.delete(solves).where(eq(solves.userId, kid.id));
  });

  test("a pair that ends stops its session when it ended, with no DM", async () => {
    assert.ok("ok" in (await sessions.startSession(other, "assignment", foreign)));
    const otherPair = (await coaching.myCoach(other.id))!.id;
    const [s] = await db.select().from(coachSessions).where(and(eq(coachSessions.coachingId, otherPair), isNull(coachSessions.endedAt)));
    await db.update(coachSessions).set({ startedAt: new Date(Date.now() - 4.5 * 3600_000) }).where(eq(coachSessions.id, s.id));
    await db.update(users).set({ discordId: `${tag}-sother` }).where(eq(users.id, other.id));
    await coaching.endPair(coach, otherPair);
    const [pairRow] = await db.select().from(coachings).where(eq(coachings.id, otherPair));
    dmsSent();
    await sessions.sessionChecks();
    assert.deepEqual(dmsSent(), []);
    const [ended] = await db.select().from(coachSessions).where(eq(coachSessions.id, s.id));
    assert.equal(ended.endedAt?.getTime(), pairRow.endedAt?.getTime());
    assert.equal(ended.autoStopped, false);
  });

  after(async () => {
    const ids = [coach, kid, boss, other].map((u) => u.id);
    await db.delete(coachings).where(inArray(coachings.traineeId, ids));
    await db.delete(coaches).where(inArray(coaches.userId, ids));
    await db.delete(users).where(inArray(users.id, ids));
  });
});

describe("Discord DMs", () => {
  // coach coaches nobody yet; kid and lone (unlinked) are in the pool.
  let coach: User, kid: User, lone: User, admin: User;
  let oldSemester: string, newSemester: string;
  const pairOf = async (t: User) => (await coaching.myCoach(t.id))!.id;
  before(async () => {
    [coach, kid, lone, admin] = await Promise.all([
      member("dcoach", { discordId: `${tag}-coach` }),
      member("dkid", { discordId: `${tag}-kid` }),
      member("dlone"),
      member("dadm", { isAdmin: true, discordId: `${tag}-adm` }),
    ]);
    await coaching.volunteer(coach, { capacity: 3, bio: "" });
    await coaching.approveCoach(admin, coach.id);
    for (const u of [kid, lone]) await coaching.joinPool(u, "");
    dmsSent();
  });

  test("a star DMs nobody (any member can star); an offer DMs the trainee; accepting DMs the coach", async () => {
    await coaching.star(kid.id, coach.id);
    await coaching.unstar(kid.id, coach.id);
    await coaching.star(kid.id, coach.id);
    assert.deepEqual(dmsSent(), [], "only approved coaches, managers or the cron make the bot DM anyone");
    await coaching.sendOffer(coach, kid.id, "");
    assert.deepEqual(dmsSent(), [kid.discordId]);
    const [offer] = await coaching.offersFor(kid.id);
    assert.ok("ok" in (await coaching.acceptOffer(kid.id, offer.id)));
    assert.deepEqual(dmsSent(), [coach.discordId]);
  });

  test("unlinked members get nothing", async () => {
    await coaching.sendOffer(coach, lone.id, "");
    assert.deepEqual(dmsSent(), []);
    const [offer] = await coaching.offersFor(lone.id);
    await coaching.acceptOffer(lone.id, offer.id);
    assert.deepEqual(dmsSent(), [coach.discordId]);
  });

  test("the other side ending DMs the one left; a manager ending DMs nobody", async () => {
    assert.ok("ok" in (await coaching.endPair(coach, await pairOf(kid))));
    assert.deepEqual(dmsSent(), [kid.discordId]);
    await coaching.pairDirectly(admin, coach.cfHandle!, kid.cfHandle!);
    assert.ok("ok" in (await coaching.endPair(kid, await pairOf(kid))));
    assert.deepEqual(dmsSent(), [coach.discordId]);
    await coaching.pairDirectly(admin, coach.cfHandle!, kid.cfHandle!);
    assert.ok("ok" in (await coaching.endPair(admin, await pairOf(kid))));
    assert.deepEqual(dmsSent(), []);
  });

  test("a failed DM doesn't fail the action", async () => {
    await coaching.pairDirectly(admin, coach.cfHandle!, kid.cfHandle!);
    failFor = coach.discordId;
    assert.ok("ok" in (await coaching.endPair(kid, await pairOf(kid))));
    failFor = null;
    assert.deepEqual(dmsSent(), []);
  });

  test("the new-semester question: both sides once per semester; ending it there DMs the other side", async () => {
    await coaching.pairDirectly(admin, coach.cfHandle!, kid.cfHandle!);
    await coaching.renewalDms();
    assert.deepEqual(dmsSent(), [], "nothing for pairs from this semester");
    [{ id: oldSemester }] = await db.select({ id: semesters.id }).from(semesters).where(eq(semesters.isCurrent, true));
    newSemester = await db.transaction(async (tx) => {
      await tx.update(semesters).set({ isCurrent: false }).where(eq(semesters.id, oldSemester));
      const [s] = await tx.insert(semesters).values({ slug: `${tag}-dm`, name: `${tag}-dm`, startsAt: new Date(), isCurrent: true }).returning();
      return s.id;
    });
    await coaching.renewalDms();
    assert.deepEqual(dmsSent().sort(), [coach.discordId, coach.discordId, kid.discordId].sort(), "the coach for each pair, kid once, lone (unlinked) never");
    await coaching.renewalDms();
    assert.deepEqual(dmsSent(), [], "once per semester");
    await coaching.answerRenewal(coach, await pairOf(kid), "end");
    assert.deepEqual(dmsSent(), [kid.discordId]);
  });

  test("a rule FAIL DMs the trainee once per rule and contest, naming the contest and what was missing", async () => {
    const t = await member("drule", { discordId: `${tag}-rule` });
    await coaching.pairDirectly(admin, coach.cfHandle!, t.cfHandle!);
    const pair = await pairOf(t);
    await coaching.ruleDms();
    assert.deepEqual(dmsSent(), [], "no rule is on");
    const ago = (days: number) => new Date(Date.now() - days * 86400_000);
    await db.delete(contests).where(eq(contests.id, 99970)); // left by a failed run
    await db.delete(problems).where(eq(problems.contestId, 99970));
    await db.insert(contests).values({ id: 99970, name: "Rule *Round*", startsAt: ago(20), durationSec: 7200 });
    await db.insert(problems).values([{ key: "99970-A", contestId: 99970, index: "A", name: "x", rating: 800, tags: [] }]);
    await db.insert(coachSubmissions).values({ submissionId: Date.now() * 10 + 7, userId: t.id, contestId: 99970, problemKey: "99970-A", verdict: "WRONG_ANSWER", passedTests: 1, participantType: "CONTESTANT", relativeSec: 600, at: ago(20) });
    await coaching.saveRule(coach, pair, "minimum", { on: true, count: 1, offset: 0, days: 7 });
    await coaching.ruleDms();
    assert.deepEqual(dmsSent(), [], "switched on after the contest: it doesn't count");
    await db.update(coachRules).set({ onSince: ago(30) }).where(eq(coachRules.coachingId, pair));
    // The window closed 13 days ago (20 days, 2 hours, then 7 days).
    for (const syncedAt of [null, ago(15)]) {
      await db.update(users).set({ cfSyncedAt: syncedAt }).where(eq(users.id, t.id));
      await coaching.ruleDms();
      assert.deepEqual(dmsSent(), [], "their data is from before the deadline: a solve in time may not be in yet");
    }
    await db.update(users).set({ cfSyncedAt: new Date() }).where(eq(users.id, t.id));
    await coaching.ruleDms();
    const sent = calls.filter((c) => c.path.startsWith("/channels/")).map((c) => c.body.content ?? "");
    assert.deepEqual(dmsSent(), [t.discordId], "the trainee only");
    assert.match(sent[0], /Rule \\\*Round\\\*/, "the contest, as named");
    assert.match(sent[0], /99970A \(800\)/, "what was missing (an unrated trainee's bar is 800)");
    await coaching.ruleDms();
    assert.deepEqual(dmsSent(), [], "once per rule and contest");
    await coaching.endPair(coach, pair);
    dmsSent();
    await db.delete(coachSubmissions).where(eq(coachSubmissions.userId, t.id));
    await db.delete(problems).where(eq(problems.contestId, 99970));
    await db.delete(contests).where(eq(contests.id, 99970));
    await db.delete(kv).where(eq(kv.key, `coaching:rule-dm:${pair}:minimum:99970`));
    await db.delete(coachings).where(eq(coachings.id, pair));
    await db.delete(users).where(eq(users.id, t.id));
  });

  test("new problems DM the trainee once a day; a block that ended DMs both sides once", async () => {
    await coaching.pairDirectly(admin, coach.cfHandle!, kid.cfHandle!);
    dmsSent();
    await db.insert(problems).values(["A", "B"].map((index) => ({ key: `99992-${index}`, contestId: 99992, index, name: "x", rating: 1000, tags: [] }))).onConflictDoNothing();
    assert.ok("ok" in (await coaching.assign(coach, await pairOf(kid), { problem: "99992A", name: "", note: "", dueAt: null })));
    assert.ok("ok" in (await coaching.assignMany(coach, await pairOf(kid), "99992B", null)));
    assert.deepEqual(dmsSent(), [kid.discordId], "one DM for the day, however many are assigned");
    await coaching.blockDms();
    assert.deepEqual(dmsSent(), [], "no block has ended");
    const day = (n: number) => dayKey(new Date(Date.now() + n * 86400_000));
    assert.ok("ok" in (await coaching.saveBlock(coach, await pairOf(kid), { name: "Done *block*", startsOn: day(-15), endsOn: day(-1) })));
    assert.ok("ok" in (await coaching.saveBlock(coach, await pairOf(kid), { name: "Old", startsOn: day(-40), endsOn: day(-27) })));
    await coaching.blockDms();
    const sent = calls.filter((c) => c.path.startsWith("/channels/")).map((c) => c.body.content ?? "");
    assert.deepEqual(dmsSent().sort(), [coach.discordId, kid.discordId].sort(), "both sides, only for the block that just ended");
    assert.ok(sent.every((t) => t.includes("Done \\*block\\*")), "the name is shown as typed, not as Discord markdown");
    await coaching.blockDms();
    assert.deepEqual(dmsSent(), [], "once per block");
    await db.delete(coachAssignments).where(eq(coachAssignments.coachingId, await pairOf(kid)));
    await db.delete(coachBlocks).where(eq(coachBlocks.coachingId, await pairOf(kid)));
    await db.delete(problems).where(eq(problems.contestId, 99992));
  });

  test("new feedback DMs the trainee once a day per pair", async () => {
    const pair = await pairOf(kid);
    dmsSent();
    assert.ok("ok" in (await notebook.addFeedback(coach, pair, { assignmentId: null, body: "Nice *work*" })));
    assert.ok("ok" in (await notebook.addFeedback(coach, pair, { assignmentId: null, body: "And again" })));
    assert.deepEqual(dmsSent(), [kid.discordId], "one DM for the day");
    await db.delete(coachFeedback).where(eq(coachFeedback.coachingId, pair));
  });

  after(async () => {
    const ids = [coach, kid, lone, admin].map((u) => u.id);
    await db.delete(coachings).where(inArray(coachings.traineeId, ids));
    await db.delete(coachStars).where(inArray(coachStars.traineeId, ids));
    await db.delete(coachOffers).where(inArray(coachOffers.traineeId, ids));
    await db.delete(coachPool).where(inArray(coachPool.userId, ids));
    await db.delete(coaches).where(inArray(coaches.userId, ids));
    await db.delete(users).where(inArray(users.id, ids));
    if (newSemester)
      await db.transaction(async (tx) => {
        await tx.delete(semesters).where(eq(semesters.id, newSemester));
        await tx.update(semesters).set({ isCurrent: true }).where(eq(semesters.id, oldSemester));
      });
    globalThis.fetch = realFetch;
  });
});
