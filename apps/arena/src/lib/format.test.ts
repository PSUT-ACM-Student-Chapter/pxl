import assert from "node:assert/strict";
import test from "node:test";
import { agoShort } from "../components/format";

test("agoShort: how long ago a sync was, in the largest unit that fits", () => {
  const now = new Date("2026-11-18T12:00:00Z");
  const ago = (ms: number) => agoShort(new Date(now.getTime() - ms), now);
  assert.equal(ago(20_000), "just now");
  assert.equal(ago(-5_000), "just now", "a clock a little ahead never shows a negative age");
  assert.equal(ago(7 * 60_000), "7 min ago");
  assert.equal(ago(3 * 3600_000), "3h ago");
  assert.equal(ago(2 * 86400_000), "2d ago");
});
