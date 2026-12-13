import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_CEREMONY_CONFIG,
  ceremonyConfigKvKey,
  parseCeremonyConfig,
  validateCeremonyConfig,
} from "./icpc-ceremony";

describe("icpc-ceremony", () => {
  it("builds a scoped kv key per contest", () => {
    assert.equal(ceremonyConfigKvKey("abc-123"), "icpc:ceremony:abc-123");
  });

  it("returns default config when raw kv value is null or malformed", () => {
    const def = parseCeremonyConfig(null);
    assert.deepEqual(def.medals, DEFAULT_CEREMONY_CONFIG.medals);
    assert.equal(def.showMedalSlides, true);
    assert.equal(def.showSpecialPrizeSlides, true);
    assert.equal(def.specialPrizes.length, 1);
    assert.equal(def.specialPrizes[0].kind, "first_blood");

    const bad = parseCeremonyConfig("{not valid json");
    assert.deepEqual(bad, def);
  });

  it("validates, clamps medal counts, and normalizes special prizes", () => {
    const res = validateCeremonyConfig({
      medals: { enabled: true, gold: 999, silver: -5, bronze: 3.9 },
      showMedalSlides: true,
      showSpecialPrizeSlides: true,
      specialPrizes: [
        {
          id: "fb",
          title: "  First Blood  ",
          subtitle: "Earliest AC",
          kind: "first_blood",
          accent: "rose",
        },
        {
          id: "fts-d",
          title: "Fastest D",
          kind: "first_to_solve",
          problemLetter: "d",
          accent: "sky",
        },
        {
          id: "freshman",
          title: "Best Freshman",
          kind: "custom",
          teamId: "team-1",
          winnerName: "Fallback Name",
          accent: "emerald",
        },
      ],
    });
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.deepEqual(res.config.medals, { enabled: true, gold: 50, silver: 0, bronze: 3 });
    assert.equal(res.config.specialPrizes[0].title, "First Blood");
    assert.equal(res.config.specialPrizes[1].problemLetter, "D");
    assert.equal(res.config.specialPrizes[2].teamId, "team-1");
  });

  it("rejects empty special prize titles", () => {
    const res = validateCeremonyConfig({
      medals: { enabled: true, gold: 1, silver: 2, bronze: 3 },
      specialPrizes: [{ id: "x", title: "   ", kind: "custom" }],
    });
    assert.equal(res.ok, false);
  });
});
