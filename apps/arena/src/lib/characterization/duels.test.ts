// Duels against a local PGlite (never production), with a fake Codeforces:
//   DATABASE_URL=postgres://postgres:postgres@localhost:5434/postgres \
//     npx tsx --conditions=react-server --test --test-concurrency=1 --test-force-exit src/lib/characterization/*.test.ts

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { eq, inArray, like } from "drizzle-orm";
import { db, duels, problems, userBadges, users } from "@/db";
import { evaluateBadges } from "../badges";
import { accept, createChallenge } from "../duels";

const tag = `duel${Date.now()}`;
const KEY = "99987-A";

// A fake Codeforces: no round running, nobody has submitted anything.
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: string | URL, init?: RequestInit) =>
  String(url).includes("codeforces.com/api/") ? Response.json({ status: "OK", result: [] }) : realFetch(url, init)) as typeof fetch;

describe("duels", () => {
  let a: string, b: string, c: string, h: string;
  before(async () => {
    await db.insert(problems).values({ key: KEY, contestId: 99987, index: "A", name: "x", rating: 1200, tags: [] }).onConflictDoNothing();
    const made = await db
      .insert(users)
      .values(["a", "b", "c", "h"].map((n) => ({ email: `${n}.${tag}@example.com`, name: n, cfHandle: `${tag}_${n}`, cfHandleLower: `${tag}_${n}`, hidden: n === "h" })))
      .returning({ id: users.id, name: users.name });
    [a, b, c, h] = ["a", "b", "c", "h"].map((n) => made.find((u) => u.name === n)!.id);
  });
  after(async () => {
    const ids = [a, b, c, h];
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
