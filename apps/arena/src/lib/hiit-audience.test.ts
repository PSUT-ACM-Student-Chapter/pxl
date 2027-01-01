import assert from "node:assert/strict";
import test from "node:test";
import {
  describeHiitAudience,
  hiitEditionAccess,
  isHiitFeatured,
  isOpenHiitAudience,
  matchesHiitAudience,
  normalizeHiitAudience,
  normalizeHiitPlacement,
  type HiitAudienceViewer,
} from "./hiit-audience";

const ID = "11111111-2222-4333-8444-555555555555";
const viewer = (over: Partial<HiitAudienceViewer> = {}): HiitAudienceViewer => ({
  id: ID,
  kind: "student",
  batch: 2024,
  cfRating: 1500,
  arenaRating: null,
  ...over,
});

test("normalizeHiitAudience drops junk, swaps inverted ranges, and defaults the rating source", () => {
  assert.deepEqual(normalizeHiitAudience(null), {});
  assert.deepEqual(normalizeHiitAudience({ foo: 1, minRating: "abc", batches: [1999, "2024", 2024] }), { batches: [2024] });
  assert.deepEqual(normalizeHiitAudience({ minRating: 1900, maxRating: 1400 }), { minRating: 1400, maxRating: 1900, ratingSource: "cf" });
  assert.deepEqual(normalizeHiitAudience({ maxRating: 1200, ratingSource: "pxl" }), { maxRating: 1200, ratingSource: "pxl" });
  assert.deepEqual(normalizeHiitAudience({ minRating: 0 }), {});
  assert.deepEqual(normalizeHiitAudience({ minRating: 5000 }), {});
  assert.deepEqual(normalizeHiitAudience({ userIds: ["not-a-uuid", ID.toUpperCase(), ID] }), { userIds: [ID] });
});

test("showLocked only survives on restricted audiences", () => {
  assert.deepEqual(normalizeHiitAudience({ showLocked: true }), {});
  assert.deepEqual(normalizeHiitAudience({ showLocked: true, batches: [2023] }), { batches: [2023], showLocked: true });
});

test("open audience matches everyone, including anonymous viewers", () => {
  assert.equal(isOpenHiitAudience({}), true);
  assert.equal(isOpenHiitAudience(undefined), true);
  assert.equal(matchesHiitAudience({}, null), true);
  assert.equal(matchesHiitAudience({ minRating: 1000, ratingSource: "cf" }, null), false);
});

test("rating ranges respect the chosen source and treat unrated members as beginners", () => {
  const min1400 = normalizeHiitAudience({ minRating: 1400 });
  assert.equal(matchesHiitAudience(min1400, viewer()), true);
  assert.equal(matchesHiitAudience(min1400, viewer({ cfRating: 1300 })), false);
  assert.equal(matchesHiitAudience(min1400, viewer({ cfRating: null })), false);
  assert.equal(matchesHiitAudience(min1400, viewer({ cfRating: 0 })), false);

  const upTo1200 = normalizeHiitAudience({ maxRating: 1200 });
  assert.equal(matchesHiitAudience(upTo1200, viewer({ cfRating: null })), true);
  assert.equal(matchesHiitAudience(upTo1200, viewer({ cfRating: 1500 })), false);

  const pxl = normalizeHiitAudience({ minRating: 1400, ratingSource: "pxl" });
  assert.equal(matchesHiitAudience(pxl, viewer({ cfRating: 2000, arenaRating: 1300 })), false);
  assert.equal(matchesHiitAudience(pxl, viewer({ cfRating: 900, arenaRating: 1450 })), true);

  const either = normalizeHiitAudience({ minRating: 1400, ratingSource: "either" });
  assert.equal(matchesHiitAudience(either, viewer({ cfRating: 900, arenaRating: 1450 })), true);
  assert.equal(matchesHiitAudience(either, viewer({ cfRating: 1450, arenaRating: null })), true);
  assert.equal(matchesHiitAudience(either, viewer({ cfRating: 900, arenaRating: 1000 })), false);
});

test("every set criterion must match, but listed people always match", () => {
  const a = normalizeHiitAudience({ minRating: 1200, batches: [2024], memberKinds: ["student"] });
  assert.equal(matchesHiitAudience(a, viewer()), true);
  assert.equal(matchesHiitAudience(a, viewer({ batch: 2023 })), false);
  assert.equal(matchesHiitAudience(a, viewer({ kind: "alumni" })), false);
  assert.equal(matchesHiitAudience(a, viewer({ batch: null })), false);

  const withPerson = normalizeHiitAudience({ batches: [2020], userIds: [ID] });
  assert.equal(matchesHiitAudience(withPerson, viewer({ batch: 2024 })), true);

  const onlyPeople = normalizeHiitAudience({ userIds: [ID] });
  assert.equal(matchesHiitAudience(onlyPeople, viewer()), true);
  assert.equal(matchesHiitAudience(onlyPeople, viewer({ id: "99999999-2222-4333-8444-555555555555" })), false);
});

test("hiitEditionAccess returns open / locked / hidden", () => {
  const restricted = { audience: normalizeHiitAudience({ minRating: 1900 }) };
  const teaser = { audience: normalizeHiitAudience({ minRating: 1900, showLocked: true }) };
  assert.equal(hiitEditionAccess({ audience: {} }, null), "open");
  assert.equal(hiitEditionAccess(restricted, viewer()), "hidden");
  assert.equal(hiitEditionAccess(teaser, viewer()), "locked");
  assert.equal(hiitEditionAccess(teaser, null), "locked");
  assert.equal(hiitEditionAccess(restricted, viewer(), true), "open");
});

test("describeHiitAudience reads like plain English", () => {
  assert.equal(describeHiitAudience({}), "Everyone");
  assert.equal(describeHiitAudience(normalizeHiitAudience({ minRating: 1400 })), "Codeforces rating 1400+");
  assert.equal(describeHiitAudience(normalizeHiitAudience({ maxRating: 1200, ratingSource: "pxl" })), "PXL rating up to 1200");
  assert.equal(
    describeHiitAudience(normalizeHiitAudience({ minRating: 1200, maxRating: 1599, batches: [2024], memberKinds: ["student"], userIds: [ID] }), new Map([["student", "Students"]])),
    "Codeforces rating 1200–1599 and Batch 2024 and Students (plus 1 person picked by name)",
  );
  assert.equal(describeHiitAudience(normalizeHiitAudience({ userIds: [ID] })), "1 person picked by name");
  assert.equal(describeHiitAudience({ batches: [2023] }, undefined, 3), "Batch 2023 (plus 3 people picked by name)");
});

test("placement defaults to featured", () => {
  assert.equal(normalizeHiitPlacement("listed"), "listed");
  assert.equal(normalizeHiitPlacement("bogus"), "featured");
  assert.equal(isHiitFeatured("unlisted"), false);
  assert.equal(isHiitFeatured(undefined), true);
});
