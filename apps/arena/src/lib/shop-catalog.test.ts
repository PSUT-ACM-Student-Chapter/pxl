import assert from "node:assert/strict";
import { test } from "node:test";
import { LOOK_FX } from "./look-fx";
import { packageOdds, packagePool, pickFromPackage, SHOP_ITEMS } from "./shop-catalog";

const item = (id: string, price: number, extra = {}) => ({ ...SHOP_ITEMS[0], id, price, onSale: true, ...extra });

test("every shop item has a unique id and a holiday or season that exists", () => {
  assert.equal(new Set(SHOP_ITEMS.map((i) => i.id)).size, SHOP_ITEMS.length);
  for (const i of SHOP_ITEMS) for (const e of i.event ?? []) assert.ok(LOOK_FX[e], `${i.id}: unknown event ${e}`);
});

test("package odds go by 1 / price and add up to 1", () => {
  const odds = packageOdds([item("a", 100), item("b", 200), item("c", 400)]);
  assert.deepEqual(odds.map((o) => o.chance.toFixed(4)), ["0.5714", "0.2857", "0.1429"]); // 4 : 2 : 1
  assert.ok(Math.abs(odds.reduce((s, o) => s + o.chance, 0) - 1) < 1e-9);
});

test("a roll lands on the right item, edges included", () => {
  const pool = [item("a", 100), item("b", 100)];
  assert.equal(pickFromPackage(pool, 0)?.id, "a");
  assert.equal(pickFromPackage(pool, 0.49)?.id, "a");
  assert.equal(pickFromPackage(pool, 0.5)?.id, "b");
  assert.equal(pickFromPackage(pool, 0.999999999)?.id, "b");
  assert.equal(pickFromPackage([], 0.3), null);
});

test("packages skip goal items, items not on sale and items you own", () => {
  const pool = packagePool(
    [item("ok", 100), item("goal", 100, { goal: { kind: "streak", n: 3 } }), item("off", 100, { onSale: false }), item("mine", 100)],
    new Set(["mine"]),
  );
  assert.deepEqual(pool.map((i) => i.id), ["ok"]);
});
