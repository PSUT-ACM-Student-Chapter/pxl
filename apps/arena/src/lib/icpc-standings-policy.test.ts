import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_STANDINGS_POLICY,
  formatTeamCategorySuffix,
  isEligibleForFirstSolveBonus,
  isUnofficialCategory,
  parseStandingsPolicy,
  parseStandingsScopeParam,
  resolveEffectiveStandingsScope,
  standingsPolicyKvKey,
  validateStandingsPolicy,
} from "./icpc-standings-policy";

describe("icpc-standings-policy", () => {
  it("identifies unofficial and guest categories and formats labels", () => {
    assert.equal(isUnofficialCategory("official"), false);
    assert.equal(isUnofficialCategory(undefined), false);
    assert.equal(isUnofficialCategory(null), false);
    assert.equal(isUnofficialCategory("unofficial"), true);
    assert.equal(isUnofficialCategory("guest"), true);

    assert.equal(isEligibleForFirstSolveBonus("official"), true);
    assert.equal(isEligibleForFirstSolveBonus(undefined), true);
    assert.equal(isEligibleForFirstSolveBonus("unofficial"), false);
    assert.equal(isEligibleForFirstSolveBonus("guest"), false);

    assert.equal(formatTeamCategorySuffix("official"), null);
    assert.equal(formatTeamCategorySuffix(undefined), null);
    assert.equal(formatTeamCategorySuffix("unofficial"), "(unofficial)");
    assert.equal(formatTeamCategorySuffix("guest"), "(guest)");
  });

  it("parses URL scope query params safely", () => {
    assert.equal(parseStandingsScopeParam("official"), "official");
    assert.equal(parseStandingsScopeParam("OFFICIAL"), "official");
    assert.equal(parseStandingsScopeParam("all"), "all");
    assert.equal(parseStandingsScopeParam("unofficial"), "all");
    assert.equal(parseStandingsScopeParam("combined"), "all");
    assert.equal(parseStandingsScopeParam("bogus"), null);
    assert.equal(parseStandingsScopeParam(null), null);
  });

  it("parses and validates standings policy with safe defaults and rejects non-objects", () => {
    assert.deepEqual(parseStandingsPolicy(null), DEFAULT_STANDINGS_POLICY);
    assert.deepEqual(parseStandingsPolicy("{not-json"), DEFAULT_STANDINGS_POLICY);
    assert.equal(validateStandingsPolicy(null).ok, false);
    assert.equal(validateStandingsPolicy("bad").ok, false);

    // Invalid enum values fall back to defaults rather than leaking bogus strings
    const sanitized = validateStandingsPolicy({
      hubDefaultScope: "invalid",
      hubAllowToggle: "yes",
      projectorDefaultScope: 123,
      resolverDefaultScope: "all",
    });
    assert.equal(sanitized.ok, true);
    if (sanitized.ok) {
      assert.deepEqual(sanitized.policy, {
        hubDefaultScope: DEFAULT_STANDINGS_POLICY.hubDefaultScope,
        hubAllowToggle: DEFAULT_STANDINGS_POLICY.hubAllowToggle,
        projectorDefaultScope: DEFAULT_STANDINGS_POLICY.projectorDefaultScope,
        resolverDefaultScope: "all",
      });
    }

    const validated = validateStandingsPolicy({
      hubDefaultScope: "official",
      hubAllowToggle: false,
      projectorDefaultScope: "official",
      resolverDefaultScope: "all",
    });
    assert.equal(validated.ok, true);
    if (validated.ok) {
      assert.deepEqual(validated.policy, {
        hubDefaultScope: "official",
        hubAllowToggle: false,
        projectorDefaultScope: "official",
        resolverDefaultScope: "all",
      });
    }

    assert.equal(standingsPolicyKvKey("abc"), "icpc:standings-policy:abc");
  });

  it("enforces hubAllowToggle for contestants while permitting staff, runners, and projector keys", () => {
    const lockedOfficialPolicy = {
      hubDefaultScope: "official" as const,
      hubAllowToggle: false,
      projectorDefaultScope: "all" as const,
      resolverDefaultScope: "official" as const,
    };

    // Contestant cannot override when hubAllowToggle=false
    assert.equal(
      resolveEffectiveStandingsScope({
        policy: lockedOfficialPolicy,
        requestedScope: "all",
        isStaff: false,
        isVolunteerRunner: false,
        isProjectorKey: false,
      }),
      "official",
    );

    // Staff and balloon runners can still switch scopes
    assert.equal(
      resolveEffectiveStandingsScope({
        policy: lockedOfficialPolicy,
        requestedScope: "all",
        isStaff: true,
        isVolunteerRunner: false,
        isProjectorKey: false,
      }),
      "all",
    );
    assert.equal(
      resolveEffectiveStandingsScope({
        policy: lockedOfficialPolicy,
        requestedScope: "all",
        isStaff: false,
        isVolunteerRunner: true,
        isProjectorKey: false,
      }),
      "all",
    );

    // Projector key defaults to projectorDefaultScope and allows ?scope=official override
    assert.equal(
      resolveEffectiveStandingsScope({
        policy: lockedOfficialPolicy,
        requestedScope: null,
        isStaff: false,
        isVolunteerRunner: false,
        isProjectorKey: true,
      }),
      "all",
    );
    assert.equal(
      resolveEffectiveStandingsScope({
        policy: lockedOfficialPolicy,
        requestedScope: "official",
        isStaff: false,
        isVolunteerRunner: false,
        isProjectorKey: true,
      }),
      "official",
    );
  });
});
