// Duels against a local PGlite (never production), with a fake Codeforces:
//   DATABASE_URL=postgres://postgres:postgres@localhost:5434/postgres \
//     npx tsx --conditions=react-server --test --test-concurrency=1 --test-force-exit src/lib/characterization/*.test.ts

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { eq, inArray, like } from "drizzle-orm";
import { db, duels, problems, problemTries, userBadges, users } from "@/db";
import { evaluateBadges } from "../badges";
import { accept, createChallenge, createHostBlindDuel, duelView, resign, respond } from "../duels";

const tag = `duel${Date.now()}`;
const KEY = "99987-A";

// A fake Codeforces: no round running, nobody has submitted anything.
const realFetch = globalThis.fetch;
let cfFetchCalls = 0;
globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
  if (String(url).includes("codeforces.com/api/")) {
    cfFetchCalls += 1;
    return Response.json({ status: "OK", result: [] });
  }
  return realFetch(url, init);
}) as typeof fetch;

describe("duels", () => {
  let a: string, b: string, c: string, h: string;
  before(async () => {
    await db.insert(problems).values({ key: KEY, contestId: 99987, index: "A", name: "x", rating: 1200, tags: [] }).onConflictDoNothing();
    const made = await db
      .insert(users)
      .values(
        ["a", "b", "c", "h"].map((n) => ({
          email: `${n}.${tag}@example.com`,
          name: n,
          cfHandle: `${tag}_${n}`,
          cfHandleLower: `${tag}_${n}`,
          hidden: n === "h",
          isAdmin: n === "c",
        })),
      )
      .returning({ id: users.id, name: users.name });
    [a, b, c, h] = ["a", "b", "c", "h"].map((n) => made.find((u) => u.name === n)!.id);
  });
  after(async () => {
    const ids = [a, b, c, h];
    await db.delete(problemTries).where(inArray(problemTries.userId, ids));
    await db.delete(duels).where(inArray(duels.challengerId, ids));
    await db.delete(userBadges).where(inArray(userBadges.userId, ids));
    await db.delete(users).where(like(users.email, `%.${tag}@example.com`));
    await db.delete(problems).where(eq(problems.key, KEY));
    globalThis.fetch = realFetch;
  });

  test("two of a player's challenges accepted at once: only one starts", async () => {
    const challenge = async (opponent: string) => {
      const r = await createChallenge(a, { opponentHandle: `${tag}_${opponent}`, targetRating: 1200, durationMin: 30, rated: false, problemKey: KEY });
      assert.ok(r.ok);
      return r.id;
    };
    const [toB, toC] = [await challenge("b"), await challenge("c")];
    const results = await Promise.all([accept(toB, b), accept(toC, c)]);
    assert.deepEqual(results.map((r) => r.ok).sort(), [false, true]);
    assert.ok(results.some((r) => !r.ok && r.error === "One of you is already in a duel."));
    const statuses = await db.select({ status: duels.status }).from(duels).where(inArray(duels.id, [toB, toC]));
    assert.deepEqual(statuses.map((s) => s.status).sort(), ["active", "pending"]);
    // Clean up active duel so subsequent tests start fresh
    await db.delete(duels).where(inArray(duels.id, [toB, toC]));
  });

  test("host-set blind duel hides problem before startsAt, reveals after startsAt, uses 0 CF calls on 1st ready, and stays hidden after pre-start cancel", async () => {
    const created = await createHostBlindDuel(c, {
      player1Handle: `${tag}_a`,
      player2Handle: `${tag}_b`,
      durationMin: 30,
      rated: true,
      problemInput: KEY,
    });
    assert.ok(created.ok, created.ok ? "" : created.error);
    const id = created.id;

    // Strict blind visibility while pending: host sees problem, players & spectators get null + null targetRating
    // Also verify capable host (isAdmin) gets rated: true.
    const [hostView, p1View, p2View, specView] = await Promise.all([
      duelView(id, c),
      duelView(id, a),
      duelView(id, b),
      duelView(id, h),
    ]);
    assert.ok(hostView?.blind && hostView.problem?.key === KEY);
    assert.equal(hostView?.rated, true, "capable coach/admin host should be able to create a rated blind duel");
    assert.equal(p1View?.problem, null);
    assert.equal(p1View?.targetRating, null);
    assert.equal(p2View?.problem, null);
    assert.equal(specView?.problem, null);

    // First player ready makes ZERO Codeforces API calls
    const beforeCalls = cfFetchCalls;
    const first = await accept(id, a);
    assert.ok(first.ok);
    assert.equal(first.started, false);
    assert.equal(cfFetchCalls, beforeCalls, "1st blind ready must not call Codeforces");

    const afterFirst = await duelView(id, b);
    assert.deepEqual(afterFirst?.ready, { a: true, b: false });
    assert.equal(afterFirst?.problem, null);

    // Second player accept starts the 20s countdown; problem stays hidden during countdown
    const second = await accept(id, b);
    assert.ok(second.ok, second.ok ? "" : second.error);
    assert.equal(second.started, true);

    const duringCountdown = await duelView(id, a);
    assert.equal(duringCountdown?.status, "active");
    assert.equal(duringCountdown?.problem, null, "blind problem must stay hidden during 20s countdown");

    // Pre-start back-out cancels the duel and clears startsAt so it never leaks afterward
    const cancelled = await resign(id, a);
    assert.equal(cancelled, "cancelled");
    const afterCancelP1 = await duelView(id, a);
    assert.equal(afterCancelP1?.status, "cancelled");
    assert.equal(afterCancelP1?.startsAt, null);
    assert.equal(afterCancelP1?.problem, null);
    const afterCancelHost = await duelView(id, c);
    assert.equal(afterCancelHost?.problem?.key, KEY);

    // Once active and startsAt <= now, players and spectators CAN see the problem
    await db
      .update(duels)
      .set({ status: "active", startsAt: new Date(Date.now() - 10_000), endsAt: new Date(Date.now() + 60_000) })
      .where(eq(duels.id, id));
    const revealedP1 = await duelView(id, a);
    const revealedSpec = await duelView(id, h);
    assert.equal(revealedP1?.problem?.key, KEY);
    assert.equal(revealedSpec?.problem?.key, KEY);

    await db.delete(duels).where(eq(duels.id, id));
  });

  test("regular member host is forced unrated, P1 can decline, and blind accept redacts prior-attempt handles", async () => {
    // Regular member `h` passes rated: true -> must be forced unrated by server policy
    const created = await createHostBlindDuel(h, {
      player1Handle: `${tag}_a`,
      player2Handle: `${tag}_b`,
      durationMin: 30,
      rated: true,
      problemInput: KEY,
    });
    assert.ok(created.ok, created.ok ? "" : created.error);
    const view = await duelView(created.id, h);
    assert.equal(view?.rated, false, "regular member must not be able to create a rated blind duel");

    // Simulate P1 submitting to the hidden problem while pending -> 2nd accept blocks WITHOUT leaking player handle
    assert.ok((await accept(created.id, a)).ok);
    await db.insert(problemTries).values({ userId: a, problemKey: KEY, firstAt: new Date(), lastSubmissionId: 1 }).onConflictDoNothing();
    const blocked = await accept(created.id, b);
    assert.equal(blocked.ok, false);
    assert.ok(!blocked.ok && !blocked.error.includes(`${tag}_a`), "blind prior-attempt error must not leak player handle");

    // Player 1 can decline a pending hosted blind duel
    assert.equal(await respond(created.id, a, "decline"), true);
    const afterDecline = await duelView(created.id, a);
    assert.equal(afterDecline?.status, "declined");
    assert.equal(afterDecline?.problem, null);

    await db.delete(problemTries).where(eq(problemTries.userId, a));
    await db.delete(duels).where(eq(duels.id, created.id));
  });

  test("incoming hosted blind duels do not exhaust Player 1's outgoing challenge cap", async () => {
    const hostedIds: string[] = [];
    for (let i = 0; i < 3; i++) {
      const r = await createHostBlindDuel(c, {
        player1Handle: `${tag}_a`,
        player2Handle: `${tag}_b`,
        durationMin: 30,
        rated: false,
        problemInput: KEY,
      });
      assert.ok(r.ok, r.ok ? "" : r.error);
      hostedIds.push(r.id);
    }
    // Player 1 can still send a direct 1v1 challenge despite 3 pending hosted duels
    const direct = await createChallenge(a, {
      opponentHandle: `${tag}_b`,
      targetRating: 1200,
      durationMin: 30,
      rated: false,
      problemKey: KEY,
    });
    assert.ok(direct.ok, direct.ok ? "" : direct.error);
    // Clean up via respond (host cancels blind duels, challenger cancels direct)
    for (const hid of hostedIds) {
      assert.equal(await respond(hid, a, "cancel"), false, "player cannot cancel hosted blind duel");
      assert.equal(await respond(hid, c, "cancel"), true, "host can cancel hosted blind duel");
    }
    await db.delete(duels).where(inArray(duels.id, [...hostedIds, direct.id]));
  });

  test("RIVALRY never names a hidden rival on a profile", async () => {
    const finished = (opponentId: string) => ({ challengerId: a, opponentId, targetRating: 1200, durationMin: 30, rated: false, status: "finished" as const });
    await db.insert(duels).values(Array.from({ length: 5 }, () => finished(h)));
    const hidden = (await evaluateBadges([a])).get(a)!;
    assert.equal(hidden.values["rivalry"], 5, "the duels still count");
    assert.equal(hidden.details["rivalry"], undefined);
    await db.update(users).set({ hidden: false }).where(eq(users.id, h));
    assert.equal((await evaluateBadges([a])).get(a)!.details["rivalry"], `vs ${tag}_h`);
  });
});
