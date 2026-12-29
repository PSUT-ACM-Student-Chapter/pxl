import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildQuickAccessPages,
  rankPopularHighlights,
  resolveQuickPaletteEntries,
  toggleQuickPin,
  type PopularSignals,
} from "./home-popular-model";
import type { SearchEntry } from "./nav";

const FULL_SIGNALS: PopularSignals = {
  liveIcpc: { slug: "jcpc-2026", title: "JCPC Mock 2026" },
  liveRound: { count: 1, title: "Codeforces Round #999" },
  hiit: { dayNumber: 12, editionName: "HIIT Spring", solversToday: 18 },
  daily: { number: 42, solversToday: 27 },
  tournament: {
    id: "t-1",
    title: "Spring Knockout",
    status: "running",
    currentRound: 2,
    totalRounds: 4,
  },
  openMinidiv: { id: "m-1", title: "Div. 2 Warmup", status: "lobby" },
  openForm: { slug: "spring-reg", title: "Spring Contest Registration" },
  recentLecture: { trackSlug: "level-2", trackName: "Level 2", title: "Segment Trees" },
};

describe("home-popular-model", () => {
  it("auto-promotes running ICPC contest to #1 and caps output to 4 highlights", () => {
    const items = rankPopularHighlights(FULL_SIGNALS, () => true);
    assert.equal(items.length, 4);
    assert.equal(items[0].href, "/icpc/jcpc-2026");
    assert.equal(items[0].live, true);
    assert.equal(items[1].href, "/hiit");
    assert.match(items[1].detail, /18 members solved/);
    assert.equal(items[2].href, "/daily");
    assert.match(items[2].detail, /27 solvers today/);
    assert.equal(items[3].href, "/tournaments/t-1");
    assert.equal(items[3].live, true);
  });

  it("respects @pxl/policy feature visibility and backfills from open forms & recent lectures", () => {
    const visible = new Set(["daily", "forms", "training"]);
    const items = rankPopularHighlights(
      { ...FULL_SIGNALS, liveIcpc: null, liveRound: null },
      (key) => visible.has(key),
    );
    assert.deepEqual(
      items.map((i) => i.href),
      ["/daily", "/forms/spring-reg", "/training/level-2"],
    );
  });

  it("promotes live CF round when no ICPC contest is running", () => {
    const items = rankPopularHighlights(
      { ...FULL_SIGNALS, liveIcpc: null, liveRound: { count: 2, title: "Round A" } },
      () => true,
      2,
    );
    assert.equal(items.length, 2);
    assert.equal(items[0].href, "/live");
    assert.equal(items[0].label, "2 live rounds");
    assert.equal(items[0].live, true);
  });

  it("handles singular/zero solver counts, registration tournaments, running minidivs, and maxItems=0", () => {
    const items = rankPopularHighlights(
      {
        ...FULL_SIGNALS,
        liveIcpc: null,
        liveRound: null,
        hiit: { dayNumber: 1, editionName: "HIIT Fall", solversToday: 1 },
        daily: { number: 7, solversToday: 0 },
        tournament: { id: "t-2", title: "Fall Cup", status: "registration", currentRound: 0, totalRounds: 3 },
      },
      () => true,
    );
    assert.equal(items[0].detail, "1 member solved");
    assert.equal(items[1].detail, "4 unseen problems today");
    assert.equal(items[2].detail, "Lobby open");
    assert.equal(items[2].live, false);

    const runningMd = rankPopularHighlights(
      {
        ...FULL_SIGNALS,
        liveIcpc: null,
        liveRound: null,
        hiit: { dayNumber: 0, editionName: "Upcoming", solversToday: 0 },
        daily: null,
        tournament: null,
        openMinidiv: { id: "m-2", title: "Speed Div", status: "running" },
      },
      () => true,
    );
    assert.equal(runningMd[0].href, "/minidiv/m-2");
    assert.equal(runningMd[0].live, true);
    assert.deepEqual(rankPopularHighlights(FULL_SIGNALS, () => true, 0), []);
  });

  it("resolves Pinned and Recent palette entries strictly filtered by policy-allowed pages", () => {
    const pages: SearchEntry[] = [
      { href: "/daily", label: "Daily Gud", hint: "4 unseen problems" },
      { href: "/gitgud", label: "Gitgud", hint: "Roll a quest" },
      { href: "/duels", label: "1v1 Duels", hint: "Race a friend" },
      { href: "#tour", label: "Take Tour", hint: "Guided tour" },
      { href: "https://ide.psutacm.com", label: "PXL IDE", hint: "External", external: true },
    ];

    const out = resolveQuickPaletteEntries(pages, {
      pins: ["/gitgud", "/gitgud", "#tour", "/admin", "https://ide.psutacm.com"],
      recent: ["/gitgud", "/duels", "/daily", "/revoked-route"],
    });

    assert.deepEqual(
      out.pinned.map((p) => p.href),
      ["/gitgud"],
    );
    assert.deepEqual(
      out.recent.map((r) => r.href),
      ["/duels", "/daily"],
    );
    assert.equal(out.seenHrefs.has("/gitgud"), true);
    assert.equal(out.seenHrefs.has("/duels"), true);
    assert.equal(out.seenHrefs.has("/admin"), false);
    assert.equal(out.seenHrefs.has("#tour"), false);

    assert.deepEqual(resolveQuickPaletteEntries(pages, null), {
      pinned: [],
      recent: [],
      seenHrefs: new Set(),
    });
  });

  it("preserves out-of-strip sidebar pins when toggling pins on Home", () => {
    const allowedOnHome = new Set(["/daily", "/gitgud", "/duels"]);
    // User already pinned a coaching plan and a trainer panel from the sidebar
    const initial = ["/coach/alice", "/training/lvl-2/manage"];
    const added = toggleQuickPin(initial, "/daily", allowedOnHome, 3);
    assert.deepEqual(added, ["/coach/alice", "/training/lvl-2/manage", "/daily"]);

    // Capped at maxPins=3: adding a 4th pin is a no-op and preserves existing pins
    const capped = toggleQuickPin(added, "/gitgud", allowedOnHome, 3);
    assert.deepEqual(capped, ["/coach/alice", "/training/lvl-2/manage", "/daily"]);

    // Unpinning /daily preserves sidebar-only pins intact
    const removed = toggleQuickPin(added, "/daily", allowedOnHome, 3);
    assert.deepEqual(removed, ["/coach/alice", "/training/lvl-2/manage"]);
  });

  it("gates staff, handle-dependent, and policy-hidden routes in buildQuickAccessPages", () => {
    const guestPages = buildQuickAccessPages({
      signedIn: false,
      hasHandle: false,
      isFeatureVisible: (k) => k === "daily" || k === "training",
      can: () => false,
      hasAdminAccess: false,
      tracks: [{ slug: "lvl-1", name: "Level 1" }],
    });
    const guestHrefs = new Set(guestPages.map((p) => p.href));
    assert.equal(guestHrefs.has("/daily"), true);
    assert.equal(guestHrefs.has("/training/lvl-1"), true);
    assert.equal(guestHrefs.has("/gitgud"), false);
    assert.equal(guestHrefs.has("/admin"), false);
    assert.equal(guestHrefs.has("/me"), false);

    const staffPages = buildQuickAccessPages({
      signedIn: true,
      hasHandle: true,
      isFeatureVisible: (k) => k !== "forms",
      can: (cap) => cap === "hiit.manage" || cap === "forms.manage",
      hasAdminAccess: true,
      wrappedYear: 2026,
    });
    const staffHrefs = new Set(staffPages.map((p) => p.href));
    assert.equal(staffHrefs.has("/admin"), true);
    assert.equal(staffHrefs.has("/hiit/manage"), true);
    assert.equal(staffHrefs.has("/forms/new"), false);
    assert.equal(staffHrefs.has("/teams/manage"), false);
    assert.equal(staffHrefs.has("/wrapped"), true);
    assert.equal(staffHrefs.has("/duels"), true);
  });

  it("falls back to liveRound and openMinidiv when icpc or tournaments features are hidden", () => {
    const items = rankPopularHighlights(
      FULL_SIGNALS,
      (key) => key !== "icpc" && key !== "tournaments",
      4,
    );
    assert.deepEqual(
      items.map((i) => i.href),
      ["/live", "/hiit", "/daily", "/minidiv/m-1"],
    );
  });
});
