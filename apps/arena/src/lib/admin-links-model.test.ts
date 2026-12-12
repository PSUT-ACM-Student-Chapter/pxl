import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_ADMIN_LINKS,
  adminLinkHost,
  filterAdminLinksForViewer,
  makeAdminLinkId,
  moveAdminLink,
  normalizeAdminLinks,
  parseAdminLinks,
  sanitizeAdminLinkUrl,
} from "./admin-links-model";

describe("admin-links-model", () => {
  it("sanitizes http, https, and relative URLs while rejecting dangerous protocols", () => {
    assert.equal(sanitizeAdminLinkUrl("https://eu.posthog.com/project/123"), "https://eu.posthog.com/project/123");
    assert.equal(sanitizeAdminLinkUrl("http://localhost:8000/panel"), "http://localhost:8000/panel");
    assert.equal(sanitizeAdminLinkUrl("/admin?section=overview&tab=growth"), "/admin?section=overview&tab=growth");

    assert.equal(sanitizeAdminLinkUrl("javascript:alert(1)"), null);
    assert.equal(sanitizeAdminLinkUrl("data:text/html,<h1>hi</h1>"), null);
    assert.equal(sanitizeAdminLinkUrl("//evil.example/phish"), null);
    assert.equal(sanitizeAdminLinkUrl("/\\evil.example/phish"), null);
    assert.equal(sanitizeAdminLinkUrl("   "), null);
    assert.equal(sanitizeAdminLinkUrl("not a url"), null);
  });

  it("falls back to DEFAULT_ADMIN_LINKS when KV value is empty or corrupted", () => {
    assert.deepEqual(parseAdminLinks(null), [...DEFAULT_ADMIN_LINKS]);
    assert.deepEqual(parseAdminLinks("not-json"), [...DEFAULT_ADMIN_LINKS]);
    assert.deepEqual(parseAdminLinks('{"not":"array"}'), [...DEFAULT_ADMIN_LINKS]);
    // Explicitly saved empty array stays empty (user cleared all links).
    assert.deepEqual(parseAdminLinks("[]"), []);
  });

  it("normalizes entries, deduplicates IDs, and drops invalid URLs", () => {
    const out = normalizeAdminLinks([
      { id: "ph", label: "PostHog", url: "https://eu.posthog.com", category: "analytics", pinned: true, audience: "staff" },
      { id: "ph", label: "PostHog 2", url: "https://eu.posthog.com/dashboard/2", category: "unknown", pinned: false, audience: "invalid" },
      { id: "bad", label: "XSS", url: "javascript:void(0)", category: "other" },
    ]);
    assert.equal(out.length, 2);
    assert.equal(out[0].id, "ph");
    assert.notEqual(out[1].id, "ph");
    assert.equal(out[1].category, "other");
    assert.equal(out[1].audience, "staff");
  });

  it("filters admin-only links for non-super staff", () => {
    const staffLinks = filterAdminLinksForViewer(DEFAULT_ADMIN_LINKS, false);
    assert.ok(staffLinks.every((l) => l.audience === "staff"));
    assert.ok(staffLinks.length < DEFAULT_ADMIN_LINKS.length);

    const adminLinks = filterAdminLinksForViewer(DEFAULT_ADMIN_LINKS, true);
    assert.equal(adminLinks.length, DEFAULT_ADMIN_LINKS.length);
  });

  it("reorders links within the same category and respects category boundaries", () => {
    const appsBefore = DEFAULT_ADMIN_LINKS.filter((l) => l.category === "apps").map((l) => l.id);
    assert.ok(appsBefore.length >= 2);
    // Moving the first item in a category up is a no-op.
    assert.deepEqual(
      moveAdminLink(DEFAULT_ADMIN_LINKS, appsBefore[0], "up")
        .filter((l) => l.category === "apps")
        .map((l) => l.id),
      appsBefore,
    );
    // Moving the first item in `apps` down swaps it with the second `apps` item even across other categories.
    const moved = moveAdminLink(DEFAULT_ADMIN_LINKS, appsBefore[0], "down")
      .filter((l) => l.category === "apps")
      .map((l) => l.id);
    assert.equal(moved[0], appsBefore[1]);
    assert.equal(moved[1], appsBefore[0]);
  });

  it("generates unique slug IDs and formats display hosts", () => {
    const used = new Set(["coolify-panel"]);
    assert.equal(makeAdminLinkId("Coolify Panel", used), "coolify-panel-2");
    assert.equal(adminLinkHost("https://eu.posthog.com/"), "eu.posthog.com");
    assert.equal(adminLinkHost("https://reviews.psutacm.com/admin"), "reviews.psutacm.com/admin");
    assert.equal(adminLinkHost("/admin?section=system"), "/admin?section=system");
  });
});
