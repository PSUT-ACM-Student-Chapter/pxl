import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseReviewsTestConfig, REVIEWS_TEST_TEMPLATES } from "./test-presets";

describe("reviews test-presets", () => {
  it("provides valid prefilled templates", () => {
    assert.ok(REVIEWS_TEST_TEMPLATES.length >= 4);
    for (const t of REVIEWS_TEST_TEMPLATES) {
      assert.ok(t.config.ttlMinutes >= 15 && t.config.ttlMinutes <= 1440);
    }
  });

  it("clamps FormData values and zeroes trainer-only fields for admin role", () => {
    const fd = new FormData();
    fd.set("role", "trainer");
    fd.set("name", "  Demo Trainer ");
    fd.set("ttlMinutes", "5000");
    fd.set("lectureCount", "50");
    fd.set("openLectures", "5");
    fd.set("reviewsPerLecture", "100");
    const cfg = parseReviewsTestConfig(fd);
    assert.equal(cfg.name, "Demo Trainer");
    assert.equal(cfg.ttlMinutes, 1440);
    assert.equal(cfg.lectureCount, 8);
    assert.equal(cfg.openLectures, 2);
    assert.equal(cfg.reviewsPerLecture, 20);

    const fdAdmin = new FormData();
    fdAdmin.set("role", "admin");
    fdAdmin.set("lectureCount", "5");
    const adminCfg = parseReviewsTestConfig(fdAdmin);
    assert.equal(adminCfg.role, "admin");
    assert.equal(adminCfg.lectureCount, 0);
  });
});
