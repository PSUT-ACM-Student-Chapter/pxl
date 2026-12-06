import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildAllowlistNote, evaluateInviteStatus, remainingInviteUses, sanitizeInviteCode } from "./invite-rules";

describe("invite-rules", () => {
  const now = new Date("2026-12-06T12:00:00Z");

  it("sanitizes invite codes strictly", () => {
    assert.equal(sanitizeInviteCode("AbC123_x-Y9z"), "AbC123_x-Y9z");
    assert.equal(sanitizeInviteCode("  valid_code99  "), "valid_code99");
    assert.equal(sanitizeInviteCode("short"), null);
    assert.equal(sanitizeInviteCode("../etc/passwd"), null);
    assert.equal(sanitizeInviteCode("bad code!"), null);
    assert.equal(sanitizeInviteCode(null), null);
  });

  it("evaluates active, revoked, expired, and full states in priority order", () => {
    assert.equal(
      evaluateInviteStatus({ revokedAt: null, expiresAt: null, maxUses: null, usesCount: 0 }, now),
      "active",
    );
    assert.equal(
      evaluateInviteStatus(
        { revokedAt: new Date("2026-12-05T00:00:00Z"), expiresAt: new Date("2026-12-01T00:00:00Z"), maxUses: 1, usesCount: 1 },
        now,
      ),
      "revoked",
    );
    assert.equal(
      evaluateInviteStatus({ revokedAt: null, expiresAt: new Date("2026-12-06T12:00:00Z"), maxUses: 5, usesCount: 1 }, now),
      "expired",
    );
    assert.equal(
      evaluateInviteStatus({ revokedAt: null, expiresAt: new Date("2026-12-07T00:00:00Z"), maxUses: 3, usesCount: 3 }, now),
      "full",
    );
    assert.equal(
      evaluateInviteStatus({ revokedAt: null, expiresAt: new Date("2026-12-07T00:00:00Z"), maxUses: 3, usesCount: 2 }, now),
      "active",
    );
  });

  it("computes remaining uses and allowlist notes", () => {
    assert.equal(remainingInviteUses({ maxUses: null, usesCount: 12 }), null);
    assert.equal(remainingInviteUses({ maxUses: 10, usesCount: 3 }), 7);
    assert.equal(remainingInviteUses({ maxUses: 2, usesCount: 5 }), 0);
    assert.equal(buildAllowlistNote("ACPC Guests", null), "Joined via invite: ACPC Guests");
    assert.equal(buildAllowlistNote("ACPC Guests", "JU team"), "JU team (via invite: ACPC Guests)");
  });
});
