import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildDistinctBalloonAssignments,
  DEFAULT_BALLOON_PALETTE,
  findDuplicateBalloons,
  isLightBalloonHex,
  VALID_BALLOON_HEX_RE,
} from "./icpc-balloon-palette";

describe("icpc-balloon-palette", () => {
  it("provides 20 distinct high-contrast colors and names for 13+ problem contests", () => {
    assert.equal(DEFAULT_BALLOON_PALETTE.length, 20);
    const colors = new Set(DEFAULT_BALLOON_PALETTE.map(([hex]) => hex.toUpperCase()));
    const labels = new Set(DEFAULT_BALLOON_PALETTE.map(([, label]) => label.toLowerCase()));
    assert.equal(colors.size, 20);
    assert.equal(labels.size, 20);
    for (const [hex] of DEFAULT_BALLOON_PALETTE) {
      assert.match(hex, VALID_BALLOON_HEX_RE);
    }
  });

  it("detects duplicate colors and labels case-insensitively and auto-assigns distinct colors for 15 problems", () => {
    const dups = findDuplicateBalloons([
      { id: "1", letter: "A", balloonColor: "#ef4444", balloonLabel: "Red" },
      { id: "2", letter: "B", balloonColor: "#3B82F6", balloonLabel: "Blue" },
      { id: "3", letter: "M", balloonColor: "#EF4444", balloonLabel: " red " },
    ]);
    assert.equal(dups.duplicateColors.has("#EF4444"), true);
    assert.equal(dups.duplicateLabels.has("red"), true);
    assert.deepEqual(dups.colorGroups, [{ color: "#EF4444", letters: ["A", "M"] }]);

    const fifteen = Array.from({ length: 15 }, (_, i) => ({
      id: `p-${i}`,
      letter: String.fromCharCode(65 + i),
    }));
    const assigned = buildDistinctBalloonAssignments(fifteen);
    const report = findDuplicateBalloons(
      assigned.map((a, idx) => ({
        id: a.problemId,
        letter: fifteen[idx].letter,
        balloonColor: a.balloonColor,
        balloonLabel: a.balloonLabel,
      })),
    );
    assert.equal(report.duplicateColors.size, 0);
    assert.equal(report.duplicateLabels.size, 0);
  });

  it("classifies light vs dark balloon hex colors for accessible badge contrast", () => {
    assert.equal(isLightBalloonHex("#FFFFFF"), true);
    assert.equal(isLightBalloonHex(" #facc15 "), true);
    assert.equal(isLightBalloonHex("#84CC16"), true);
    assert.equal(isLightBalloonHex("#F59E0B"), true);
    assert.equal(isLightBalloonHex("#EF4444"), false);
    assert.equal(isLightBalloonHex("#3B82F6"), false);
    assert.equal(isLightBalloonHex("#111827"), false);
    assert.equal(isLightBalloonHex("invalid"), false);
  });
});
