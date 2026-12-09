import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { pageTokens, paginate, parsePageParam } from "./pagination";

describe("paginate", () => {
  it("handles empty lists cleanly", () => {
    const res = paginate([], 1, 10);
    assert.deepEqual(res, { items: [], page: 1, pageSize: 10, total: 0, totalPages: 1, start: 0, end: 0 });
  });

  it("slices and clamps out-of-range pages", () => {
    const data = Array.from({ length: 24 }, (_, i) => i + 1);
    const p1 = paginate(data, 1, 10);
    assert.equal(p1.totalPages, 3);
    assert.equal(p1.start, 1);
    assert.equal(p1.end, 10);
    assert.equal(p1.items.length, 10);

    const p3 = paginate(data, 99, 10);
    assert.equal(p3.page, 3);
    assert.equal(p3.start, 21);
    assert.equal(p3.end, 24);
    assert.deepEqual(p3.items, [21, 22, 23, 24]);

    const p0 = paginate(data, -2, 10);
    assert.equal(p0.page, 1);

    const pNaN = paginate(data, Number.NaN, Number.NaN);
    assert.equal(pNaN.page, 1);
    assert.equal(pNaN.pageSize, 1);
    assert.equal(pNaN.start, 1);
    assert.equal(pNaN.end, 1);
  });
});

describe("pageTokens", () => {
  it("shows all pages when totalPages is small", () => {
    assert.deepEqual(pageTokens(3, 6), [1, 2, 3, 4, 5, 6]);
  });

  it("inserts ellipses on both sides in the middle", () => {
    assert.deepEqual(pageTokens(6, 12), [1, "ellipsis", 5, 6, 7, "ellipsis", 12]);
  });

  it("handles start and end edges cleanly", () => {
    assert.deepEqual(pageTokens(1, 12), [1, 2, "ellipsis", 12]);
    assert.deepEqual(pageTokens(12, 12), [1, "ellipsis", 11, 12]);
  });
});

describe("parsePageParam", () => {
  it("parses valid positive integers and falls back to 1", () => {
    assert.equal(parsePageParam("3"), 3);
    assert.equal(parsePageParam(["2", "5"]), 2);
    assert.equal(parsePageParam("0"), 1);
    assert.equal(parsePageParam("-1"), 1);
    assert.equal(parsePageParam("abc"), 1);
    assert.equal(parsePageParam(undefined), 1);
  });
});
