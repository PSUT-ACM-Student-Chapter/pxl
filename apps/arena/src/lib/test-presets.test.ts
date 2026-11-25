import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildRatingCurve,
  cfRankForRating,
  mulberry32,
  parseTestConfig,
  TEST_TEMPLATES,
} from "./test-presets";

describe("test-presets", () => {
  it("provides valid prefilled templates with bounded TTLs", () => {
    assert.ok(TEST_TEMPLATES.length >= 5);
    for (const t of TEST_TEMPLATES) {
      assert.ok(t.id.length > 0);
      assert.ok(t.config.ttlMinutes >= 15 && t.config.ttlMinutes <= 1440);
    }
  });

  it("builds deterministic rating curves ending at targetRating", () => {
    const c1 = buildRatingCurve(1650, 6, "rising", mulberry32(42));
    const c2 = buildRatingCurve(1650, 6, "rising", mulberry32(42));
    assert.deepEqual(c1, c2);
    assert.equal(c1.length, 6);
    assert.equal(c1[c1.length - 1].newRating, 1650);
  });

  it("maps ratings to Codeforces rank labels", () => {
    assert.equal(cfRankForRating(null), null);
    assert.equal(cfRankForRating(950), "newbie");
    assert.equal(cfRankForRating(1300), "pupil");
    assert.equal(cfRankForRating(1500), "specialist");
    assert.equal(cfRankForRating(1750), "expert");
    assert.equal(cfRankForRating(2000), "candidate master");
  });

  it("parses and clamps FormData config safely", () => {
    const fd = new FormData();
    fd.set("name", "  Sandbox Dev  ");
    fd.set("ttlMinutes", "99999");
    fd.set("kind", "trainer");
    fd.set("isAdmin", "on");
    fd.set("isDeveloper", "on");
    fd.set("cfVerified", "on");
    fd.set("cfRating", "1800");
    fd.set("solveCount", "500");
    fd.set("lectureCount", "20");
    fd.append("trackSlugs", "beginner");
    fd.append("trackSlugs", "intermediate");

    const cfg = parseTestConfig(fd);
    assert.equal(cfg.name, "Sandbox Dev");
    assert.equal(cfg.ttlMinutes, 1440);
    assert.equal(cfg.isAdmin, true);
    assert.equal(cfg.isDeveloper, true);
    assert.equal(cfg.cfRating, 1800);
    assert.equal(cfg.solveCount, 150);
    assert.equal(cfg.lectureCount, 8);
    assert.deepEqual(cfg.trackSlugs, ["beginner", "intermediate"]);
  });

  it("zeros out CF-dependent packs when cfVerified is off", () => {
    const fd = new FormData();
    fd.set("solveCount", "50");
    fd.set("coachingRole", "trainee");
    fd.set("duelCount", "3");
    const cfg = parseTestConfig(fd);
    assert.equal(cfg.cfVerified, false);
    assert.equal(cfg.cfRating, null);
    assert.equal(cfg.solveCount, 0);
    assert.equal(cfg.coachingRole, "none");
    assert.equal(cfg.duelCount, 0);
  });
});
