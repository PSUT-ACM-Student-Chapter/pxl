import assert from "node:assert/strict";
import { test } from "node:test";
import { hidesRating, letterPick, matchingPositions, nextVersionAfter, parsePositions, positionLabel, positionsLabel, positionsTag, ratingLabel, ratingRange } from "./gitgud";

test("BY LETTER picks round-trip through the stored topic", () => {
  const picks = [
    { div: "div2", letter: "C" },
    { div: "div3", letter: "E" },
  ] as const;
  assert.equal(positionsTag([...picks]), "@div2:C,div3:E");
  assert.deepEqual(parsePositions("@div2:C,div3:E"), picks);
  // Duplicates collapse; older single-pick gitguds still read.
  assert.equal(positionsTag([picks[0], picks[0]]), "@div2:C");
  assert.deepEqual(parsePositions("@div2:D"), [{ div: "div2", letter: "D" }]);
  assert.equal(positionLabel({ div: "edu", letter: "B" }), "Educational B");
  assert.equal(positionsLabel([...picks, { div: "edu", letter: "D" }]), "Div. 2 C, Div. 3 E or Educational D");
  // Ordinary topics and junk aren't picks.
  assert.equal(parsePositions("greedy"), null);
  assert.equal(parsePositions(null), null);
  assert.equal(parsePositions("@div9:D"), null);
  assert.equal(parsePositions("@div2:C,div2:Z"), null);
  assert.equal(parsePositions(`@${Array(9).fill("div2:A").join(",")}`), null);
});

test("the next harder version of a split problem", () => {
  const v = ["C1", "C2", "C3"].map((index) => ({ key: `2061-${index}`, index }));
  assert.deepEqual(nextVersionAfter(v, "C1", new Set()), { next: v[1], skipped: [] });
  // C2 already solved: C3, and say C2 was skipped.
  assert.deepEqual(nextVersionAfter(v, "C1", new Set(["2061-C2"])), { next: v[2], skipped: ["C2"] });
  // All solved, or already the hardest: nothing.
  assert.deepEqual(nextVersionAfter(v, "C1", new Set(["2061-C2", "2061-C3"])), { next: null, skipped: ["C2", "C3"] });
  assert.deepEqual(nextVersionAfter(v, "C3", new Set()), { next: null, skipped: [] });
  // Never steps down.
  assert.deepEqual(nextVersionAfter(v, "C2", new Set(["2061-C3"])), { next: null, skipped: ["C3"] });
});

test("the bot's div + letter pick", () => {
  assert.deepEqual(letterPick("div2", "D"), [{ div: "div2", letter: "D" }]);
  assert.deepEqual(letterPick(..."edu-B".split("-")), [{ div: "edu", letter: "B" }]);
  // Both are needed, and junk isn't a pick.
  assert.equal(letterPick("div2"), null);
  assert.equal(letterPick(undefined, "D"), null);
  assert.equal(letterPick("div2", "Z"), null);
  assert.equal(letterPick("div2", "D,div3:E"), null);
});

test("which pick a rolled problem came from", () => {
  const picks = parsePositions("@div2:C,div3:E,edu:C")!;
  assert.deepEqual(matchingPositions(picks, "E1"), [{ div: "div3", letter: "E" }]);
  assert.equal(matchingPositions(picks, "C").length, 2);
});

test("BY RATING ranges", () => {
  assert.deepEqual(ratingRange(1400), { from: 1400, to: 1400 });
  assert.deepEqual(ratingRange(1400, 1700), { from: 1400, to: 1700 });
  // "to" below "from" collapses to one rating; out-of-range and odd values are clamped and rounded.
  assert.deepEqual(ratingRange(1700, 1400), { from: 1700, to: 1700 });
  assert.deepEqual(ratingRange(500, 9000), { from: 800, to: 3500 });
  assert.deepEqual(ratingRange(1449, 1651), { from: 1400, to: 1700 });
  assert.equal(ratingLabel(1400), "1400");
  assert.equal(ratingLabel(1400, null), "1400");
  assert.equal(ratingLabel(1400, 1400), "1400");
  assert.equal(ratingLabel(1400, 1700), "1400–1700");
});

test("which gitguds hide their rating", () => {
  // Older quests (no range) and single ratings show it; BY LETTER and ranges don't.
  assert.equal(hidesRating({ chosenTag: null, chosenRatingTo: null }), false);
  assert.equal(hidesRating({ chosenTag: "dp", chosenRatingTo: null }), false);
  assert.equal(hidesRating({ chosenTag: "@div2:D", chosenRatingTo: null }), true);
  assert.equal(hidesRating({ chosenTag: "dp", chosenRatingTo: 1700 }), true);
});
