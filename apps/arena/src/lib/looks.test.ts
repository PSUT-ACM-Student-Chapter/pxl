import assert from "node:assert/strict";
import { test } from "node:test";
import { holidayOf, holidaysOn, pickLook, seasonOf } from "./looks";

const at = (d: string) => Date.parse(`${d}T12:00:00+03:00`);

test("seasons follow Amman's months", () => {
  assert.equal(seasonOf(at("2026-10-20")), "fall");
  assert.equal(seasonOf(at("2026-12-01")), "winter");
  assert.equal(seasonOf(at("2027-02-28")), "winter");
  assert.equal(seasonOf(at("2027-04-10")), "spring");
  assert.equal(seasonOf(at("2027-07-10")), "summer");
  // 23:30 UTC on Nov 30 is already Dec 1 in Amman.
  assert.equal(seasonOf(Date.parse("2026-11-30T23:30:00Z")), "winter");
});

test("fixed-date holidays", () => {
  assert.equal(holidayOf(at("2026-10-20")), null);
  assert.equal(holidayOf(at("2026-10-27")), "halloween");
  assert.equal(holidayOf(at("2026-10-31")), "halloween");
  assert.equal(holidayOf(at("2026-11-01")), null);
  assert.equal(holidayOf(at("2026-12-25")), "christmas");
  assert.equal(holidayOf(at("2026-12-31")), "new-year");
  assert.equal(holidayOf(at("2027-01-01")), "new-year");
  assert.equal(holidayOf(at("2027-04-01")), "april-fools");
  assert.equal(holidayOf(at("2027-05-25")), "independence-day");
  assert.equal(holidayOf(at("2027-06-10")), "army-day");
});

test("Islamic holidays follow the Hijri calendar", () => {
  assert.equal(holidayOf(at("2026-02-18")), "ramadan"); // 1 Ramadan 1447
  assert.equal(holidayOf(at("2026-03-20")), "eid-al-fitr");
  assert.equal(holidayOf(at("2026-03-21")), "eid-al-fitr"); // Eid wins over Mother's Day
  assert.equal(holidayOf(at("2027-03-21")), "mothers-day");
  assert.equal(holidayOf(at("2026-05-26")), "eid-al-adha"); // Day of Arafah
  assert.equal(holidayOf(at("2026-05-27")), "eid-al-adha");
  assert.equal(holidayOf(at("2026-06-16")), "hijri-new-year");
  assert.equal(holidayOf(at("2026-08-25")), "mawlid");
  assert.equal(holidayOf(at("2027-01-05")), "isra-miraj");
  assert.equal(holidayOf(at("2027-02-20")), "ramadan"); // Ramadan 1448
  assert.equal(holidayOf(at("2027-05-16")), "eid-al-adha");
});

test("the cookie can switch the effects off or preview a look", () => {
  assert.deepEqual(pickLook(undefined, at("2026-10-20")), { on: true, look: "fall" });
  assert.deepEqual(pickLook(undefined, at("2026-10-27")), { on: true, look: "halloween" });
  assert.deepEqual(pickLook("off", at("2026-10-27")), { on: false, look: "halloween" });
  assert.deepEqual(pickLook("ramadan", at("2026-10-27")), { on: true, look: "ramadan" });
  assert.deepEqual(pickLook("junk", at("2026-10-20")), { on: true, look: "fall" });
});

test("a day can hold two holidays", () => {
  assert.deepEqual(holidaysOn(at("2026-03-21")), ["eid-al-fitr", "mothers-day"]);
  assert.deepEqual(holidaysOn(at("2026-10-20")), []);
});

test("event badges and store items point at real holidays", async () => {
  const { EVENT_DAY_BADGES, EVENT_SOLVE_BADGES, FAMILY_BY_ID } = await import("./badge-catalog");
  const { STORE_ITEMS } = await import("./store-catalog");
  const { HOLIDAYS } = await import("./looks");
  for (const [family, hs] of Object.entries({ ...EVENT_DAY_BADGES, ...EVENT_SOLVE_BADGES })) {
    assert.ok(FAMILY_BY_ID.has(family), family);
    for (const h of hs) assert.ok((HOLIDAYS as readonly string[]).includes(h), h);
  }
  for (const item of STORE_ITEMS) for (const h of item.event ?? []) assert.ok((HOLIDAYS as readonly string[]).includes(h), `${item.id}: ${h}`);
  assert.equal(new Set(STORE_ITEMS.map((i) => i.id)).size, STORE_ITEMS.length);
});

test("every look has its effects, an outfit and room for it", async () => {
  const { LOOK_FX, LOOK_NAMES, OUTFITS, headroom, outfitCss } = await import("./look-fx");
  for (const look of LOOK_NAMES) {
    assert.ok(LOOK_FX[look].sprites.length && LOOK_FX[look].colors.length, look);
    assert.ok(OUTFITS.find((o) => o.look === look)!.pixels.length, look);
  }
  assert.equal(headroom("halloween"), 7);
  assert.equal(headroom("summer"), 0);
  assert.match(outfitCss("christmas"), /\.pxl-outfit-christmas\{display:inline\}.*\* 0\.375px/);
});
