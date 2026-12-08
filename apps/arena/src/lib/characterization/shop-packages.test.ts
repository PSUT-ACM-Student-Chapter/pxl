// Mystery packages against a local PGlite (never production): each package spends its price once,
// items never repeat, and a member short of GP is refused. (PGlite runs on one connection, so the
// per-member lock against two tabs can't be exercised here.)
//   DATABASE_URL=postgres://postgres:postgres@localhost:5434/postgres \
//     npx tsx --conditions=react-server --test --test-concurrency=1 --test-force-exit src/lib/characterization/shop-packages.test.ts

import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import { eq, like } from "drizzle-orm";
import { db, purchases, quests, users } from "@/db";
import { openPackage, shopCatalog, wallet } from "../shop";
import { PACKAGE_PRICE, packagePool } from "../shop-catalog";

const tag = `pkg${Date.now()}`;

describe("mystery packages", () => {
  after(async () => {
    await db.delete(users).where(like(users.email, `%.${tag}@example.com`));
  });

  test("gives only items you don't own, spends the price once each, refuses when short", async () => {
    const [u] = await db.insert(users).values({ email: `a.${tag}@example.com`, name: "a" }).returning();
    const now = new Date();
    await db.insert(quests).values({
      userId: u.id,
      status: "solved",
      chosenRating: 0,
      problemKey: `test-${tag}`,
      problemName: "test GP",
      problemRating: 0,
      rolledAt: now,
      solvedAt: now,
      endedAt: now,
      gp: PACKAGE_PRICE * 3,
    });
    // They already own everything a package can give but two items (free, so the wallet is untouched).
    const pool = packagePool(shopCatalog(), new Set()).map((i) => i.id);
    const left = pool.slice(0, 2);
    await db.insert(purchases).values(pool.slice(2).map((itemId) => ({ userId: u.id, itemId, price: 0 })));

    const r1 = await openPackage(u.id);
    const r2 = await openPackage(u.id);
    assert.ok(r1.ok && r2.ok, "both packages open");
    assert.deepEqual([r1.itemId, r2.itemId].sort(), [...left].sort(), "only the two missing items come out");
    const r3 = await openPackage(u.id);
    assert.ok(!r3.ok && r3.error.includes("everything"), "nothing left to give");
    assert.equal((await wallet(u.id)).balance, PACKAGE_PRICE, "two packages paid, the refused one free");
  });

  test("refuses a member who is short of GP", async () => {
    const [u] = await db.insert(users).values({ email: `b.${tag}@example.com`, name: "b" }).returning();
    const r = await openPackage(u.id);
    assert.ok(!r.ok && r.error.includes(`need ${PACKAGE_PRICE} more GP`));
    assert.equal((await db.select().from(purchases).where(eq(purchases.userId, u.id))).length, 0);
  });
});
