import assert from "node:assert/strict";
import test from "node:test";
import type { NavGroup } from "./nav";
import {
  buildAllowedNavMap,
  computeUnifiedQuickItems,
  createNavPrefsRateLimiter,
  isAllowedNavPrefHref,
  isDoubleSidebarRoute,
  isNavLayoutVariant,
  isNavMruVariant,
  isPublicStaticNavHref,
  isSafeRelativeHref,
  MAX_PINNED_FAVORITES,
  matchVisitedNavHref,
  navPrefsEqual,
  parseNavPrefsRequestJson,
  PUBLIC_STATIC_NAV_HREFS,
  readScopedNavPrefs,
  recordGroupActivity,
  recordNavVisit,
  resolveEffectiveOpenGroups,
  sanitizeNavPrefs,
  sanitizeNavTarget,
  serializeScopedNavPrefs,
  shortNavLabel,
  toggleOpenGroup,
  togglePinnedHref,
} from "./nav-quick-access";

const SAMPLE_GROUPS: NavGroup[] = [
  {
    label: "practice",
    icon: "▶",
    match: ["/daily", "/gitgud"],
    items: [
      { href: "/daily", label: "Daily Gud", hint: "4 problems a day", dot: true },
      { href: "/gitgud", label: "Gitgud", hint: "picked for you" },
      { href: "https://ide.psutacm.com", label: "PXL IDE ↗", external: true },
    ],
  },
  {
    label: "learn",
    icon: "📚",
    match: ["/training", "/coach"],
    items: [
      { href: "/training/level-2", label: "My track: Level 2" },
      { href: "/training", label: "Training tracks" },
      { href: "/coach", label: "Coaching", match: "exact" },
    ],
  },
  {
    label: "compete",
    icon: "⚔",
    match: ["/contests", "/duels"],
    items: [
      { href: "/contests", label: "● Rounds (Live)", dot: true },
      { href: "/duels", label: "Duels", badge: 2 },
    ],
  },
];

const SAMPLE_STAFF: NavGroup = {
  label: "manage",
  icon: "⚙",
  match: ["/admin"],
  items: [{ href: "/admin", label: "Admin panel", icon: "🛡" }],
};

test("isNavLayoutVariant and isNavMruVariant validate allowed keys strictly", () => {
  for (const v of ["control", "rail", "sidebar", "drawer", "hybrid"]) {
    assert.equal(isNavLayoutVariant(v), true);
  }
  assert.equal(isNavLayoutVariant("unknown"), false);
  assert.equal(isNavLayoutVariant(undefined), false);

  assert.equal(isNavMruVariant("off"), true);
  assert.equal(isNavMruVariant("mru_3"), true);
  assert.equal(isNavMruVariant("mru_5"), false);
});

test("sanitizeNavTarget preserves #events and external hostnames and blocks unsafe schemes", () => {
  assert.equal(sanitizeNavTarget("/daily?tab=1#top"), "/daily");
  assert.equal(sanitizeNavTarget("#tour"), "#tour");
  assert.equal(sanitizeNavTarget("https://ide.psutacm.com/r/abc?secret=1"), "external:ide.psutacm.com");
  assert.equal(sanitizeNavTarget("javascript:alert(1)"), "/");
  assert.equal(sanitizeNavTarget("//evil.com/phish"), "/");
  assert.equal(sanitizeNavTarget(""), "/");
});

test("shortNavLabel strips prefixes/emojis and truncates long labels cleanly", () => {
  assert.equal(shortNavLabel({ href: "/contests", label: "● Rounds (Live)", dot: true }), "Live");
  assert.equal(shortNavLabel({ href: "/training/intro/manage", label: "Trainer panel: Algorithms 101" }), "Algorithms 101");
  assert.equal(shortNavLabel({ href: "/custom", label: "✨ Very Long Custom Page Label" }), "Very Long Cus…");
});

test("isDoubleSidebarRoute identifies all routes that already mount a page-level sidebar", () => {
  assert.equal(isDoubleSidebarRoute("/admin"), true);
  assert.equal(isDoubleSidebarRoute("/admin?section=policy"), true);
  assert.equal(isDoubleSidebarRoute("/gitgud"), true);
  assert.equal(isDoubleSidebarRoute("/todo"), true);
  assert.equal(isDoubleSidebarRoute("/todo/exam-1"), true);
  assert.equal(isDoubleSidebarRoute("/coach/manage"), true);
  assert.equal(isDoubleSidebarRoute("/coach/tourist"), true);
  assert.equal(isDoubleSidebarRoute("/coach/teams/psut-1"), true);
  assert.equal(isDoubleSidebarRoute("/icpc/spring-2026/admin"), true);

  assert.equal(isDoubleSidebarRoute("/"), false);
  assert.equal(isDoubleSidebarRoute("/daily"), false);
  assert.equal(isDoubleSidebarRoute("/coach"), false);
  assert.equal(isDoubleSidebarRoute("/icpc/spring-2026"), false);
});

test("buildAllowedNavMap excludes external links, respects policy groups, and preserves match semantics", () => {
  const map = buildAllowedNavMap(SAMPLE_GROUPS, null);
  assert.equal(map.has("/daily"), true);
  assert.equal(map.has("/admin"), false);
  assert.equal(map.has("https://ide.psutacm.com"), false);
  assert.equal(map.get("/contests")?.shortLabel, "Live");
  assert.equal(map.get("/training/level-2")?.shortLabel, "Level 2");
  assert.equal(map.get("/coach")?.match, "exact");

  const staffMap = buildAllowedNavMap(SAMPLE_GROUPS, SAMPLE_STAFF);
  assert.equal(staffMap.has("/admin"), true);
});

test("matchVisitedNavHref compares base lengths and recordNavVisit evicts/prunes cleanly", () => {
  const map = buildAllowedNavMap(SAMPLE_GROUPS, SAMPLE_STAFF);
  assert.equal(matchVisitedNavHref("/training/level-2/lecture/5", map), "/training/level-2");
  assert.equal(matchVisitedNavHref("/training/level-1", map), "/training");
  assert.equal(matchVisitedNavHref("/", map), null);

  // Query string on a shorter base path must NOT beat a longer base path.
  const queryMap = new Map([
    ["/contests?tab=live&sort=newest", { href: "/contests?tab=live&sort=newest", label: "Live", shortLabel: "Live" }],
    ["/contests/round-1", { href: "/contests/round-1", label: "Round 1", shortLabel: "Round 1" }],
  ]);
  assert.equal(matchVisitedNavHref("/contests/round-1/standings", queryMap), "/contests/round-1");

  // Deduplication and maxStored eviction.
  let recents = recordNavVisit([], "/daily", map, 2);
  recents = recordNavVisit(recents, "/duels/abc", map, 2);
  recents = recordNavVisit(recents, "/gitgud", map, 2);
  assert.deepEqual(recents, ["/gitgud", "/duels"]);

  // Revoked routes are pruned even when visiting an untracked route (`/`).
  const studentMap = buildAllowedNavMap(SAMPLE_GROUPS, null);
  assert.deepEqual(recordNavVisit(["/admin", "/daily"], "/", studentMap, 6), ["/daily"]);
});

test("togglePinnedHref enforces maxPins cap and toggles cleanly", () => {
  const map = buildAllowedNavMap(SAMPLE_GROUPS, SAMPLE_STAFF);
  let pins = togglePinnedHref([], "/duels", map, 2);
  pins = togglePinnedHref(pins, "/gitgud", map, 2);
  pins = togglePinnedHref(pins, "/daily", map, 2);
  assert.deepEqual(pins, ["/duels", "/gitgud"]);

  pins = togglePinnedHref(pins, "/duels", map, 2);
  assert.deepEqual(pins, ["/gitgud"]);
});

test("isSafeRelativeHref and isAllowedNavPrefHref block unsafe, dot-segment, query-token, and arbitrary paths", () => {
  assert.equal(isSafeRelativeHref("/daily"), true);
  assert.equal(isSafeRelativeHref("//evil.com"), false);
  assert.equal(isSafeRelativeHref("/\\evil.com"), false);
  assert.equal(isSafeRelativeHref("/daily\r\nSet-Cookie: a=1"), false);

  assert.equal(isAllowedNavPrefHref("/daily"), true);
  assert.equal(isAllowedNavPrefHref("/coach?tab=coach"), true);
  assert.equal(isAllowedNavPrefHref("/training/level-2"), true);
  assert.equal(isAllowedNavPrefHref("/training/level-2/manage"), true);
  assert.equal(isAllowedNavPrefHref("/coach/tourist"), true);
  assert.equal(isAllowedNavPrefHref("/coach/."), false);
  assert.equal(isAllowedNavPrefHref("/coach/.."), false);
  assert.equal(isAllowedNavPrefHref("/daily?token=secret"), false);
  assert.equal(isAllowedNavPrefHref("/daily#frag"), false);
  assert.equal(isAllowedNavPrefHref("/u/tourist"), false);
  assert.equal(isAllowedNavPrefHref("/arbitrary/path"), false);

  assert.equal(isPublicStaticNavHref("/daily"), true);
  assert.equal(isPublicStaticNavHref("/coach/tourist"), false);
  assert.equal(PUBLIC_STATIC_NAV_HREFS.includes("/daily"), true);
  assert.equal(PUBLIC_STATIC_NAV_HREFS.includes("/coach/tourist"), false);
});

test("readScopedNavPrefs flags scope mismatch on logout/account switch for shared lab PC hygiene", () => {
  const blob = serializeScopedNavPrefs("user-a", {
    recent: ["/admin", "/daily"],
    pins: ["/gitgud"],
    openGroups: ["learn", "practice"],
    hasCustomOpenGroups: true,
    collapsed: true,
    feedbackDone: true,
  });

  const sameUser = readScopedNavPrefs(blob, "user-a");
  assert.equal(sameUser.mismatch, false);
  assert.deepEqual(sameUser.prefs.recent, ["/admin", "/daily"]);
  assert.deepEqual(sameUser.prefs.openGroups, ["practice", "learn"]);
  assert.equal(sameUser.prefs.hasCustomOpenGroups, true);
  assert.equal(sameUser.prefs.collapsed, true);

  // Switching to another student or logging out (`anon`) flags mismatch and returns clean empty prefs.
  const loggedOut = readScopedNavPrefs(blob, "anon");
  assert.equal(loggedOut.mismatch, true);
  assert.deepEqual(loggedOut.prefs.recent, []);
  assert.deepEqual(loggedOut.prefs.pins, []);
  assert.deepEqual(loggedOut.prefs.openGroups, []);
  assert.equal(loggedOut.prefs.hasCustomOpenGroups, false);
  assert.equal(loggedOut.prefs.collapsed, false);
});

test("computeUnifiedQuickItems prioritizes up to 3 favorites and fills remaining slots with recent then defaults", () => {
  const map = buildAllowedNavMap(SAMPLE_GROUPS, SAMPLE_STAFF);
  const unified = computeUnifiedQuickItems({
    pinnedHrefs: ["/duels", "/gitgud"],
    recentHrefs: ["/gitgud", "/training", "/daily"],
    allowedMap: map,
    maxItems: 3,
  });
  assert.deepEqual(
    unified.map((i) => ({ href: i.href, isPinned: i.isPinned, isRecent: i.isRecent })),
    [
      { href: "/duels", isPinned: true, isRecent: false },
      { href: "/gitgud", isPinned: true, isRecent: true },
      { href: "/training", isPinned: false, isRecent: true },
    ],
  );

  // With 0 pins and 1 recent, backfills defaults cleanly and strips revoked routes.
  const studentMap = buildAllowedNavMap(SAMPLE_GROUPS, null);
  const coldMixed = computeUnifiedQuickItems({
    pinnedHrefs: ["/admin"],
    recentHrefs: ["/admin", "/duels"],
    allowedMap: studentMap,
    hasLiveContest: true,
    maxItems: 3,
  });
  assert.deepEqual(
    coldMixed.map((i) => i.href),
    ["/duels", "/contests", "/daily"],
  );
  assert.equal(coldMixed[0].isRecent, true);
  assert.equal(coldMixed[1].isRecent, false);
});

test("resolveEffectiveOpenGroups, toggleOpenGroup, and recordGroupActivity keep open tabs persistent across activity", () => {
  const available = ["practice", "learn", "compete", "manage"] as const;

  // First-time user starts calmly with only their active group open (never expands manage unless visited).
  assert.deepEqual(
    resolveEffectiveOpenGroups({
      prefs: { openGroups: [], hasCustomOpenGroups: false },
      activeGroup: "learn",
      availableGroups: available,
    }),
    ["learn"],
  );
  assert.deepEqual(
    resolveEffectiveOpenGroups({
      prefs: { openGroups: [], hasCustomOpenGroups: false },
      activeGroup: null,
      availableGroups: available,
    }),
    ["practice"],
  );

  // Explicit toggle opens a group without closing others, and closing persists empty list when custom.
  const opened = toggleOpenGroup(["practice"], "compete", available);
  assert.equal(opened.open, true);
  assert.deepEqual(opened.openGroups, ["practice", "compete"]);

  const closed = toggleOpenGroup(["practice"], "practice", available);
  assert.equal(closed.open, false);
  assert.deepEqual(closed.openGroups, []);
  assert.deepEqual(
    resolveEffectiveOpenGroups({
      prefs: { openGroups: [], hasCustomOpenGroups: true },
      activeGroup: "learn",
      availableGroups: available,
    }),
    [],
  );

  // Activity-driven expansion adds visited group while preserving existing open groups.
  const afterVisit = recordGroupActivity(["practice"], "manage", available);
  assert.equal(afterVisit.changed, true);
  assert.deepEqual(afterVisit.openGroups, ["practice", "manage"]);

  const repeatVisit = recordGroupActivity(afterVisit.openGroups, "manage", available);
  assert.equal(repeatVisit.changed, false);
});

test("sanitizeNavPrefs and parseNavPrefsRequestJson reject malformed payloads and enforce allowlists", () => {
  assert.equal(parseNavPrefsRequestJson("{broken").ok, false);
  assert.equal(parseNavPrefsRequestJson("[]").ok, false);
  assert.equal(parseNavPrefsRequestJson("null").ok, false);

  const parsed = parseNavPrefsRequestJson(
    JSON.stringify({
      recent: [
        "/daily",
        "//evil.com",
        "/daily?token=secret",
        "/u/tourist",
        "/coach/..",
        "/coach?tab=coach",
        "/training/level-2",
        "/daily",
        "/duels",
        "/gitgud",
        "/training",
        "/contests",
        "/coach",
        "/admin",
      ],
      pins: ["/daily", "/duels", "/u/victim", "/gitgud", "/training", "/daily"],
      openGroups: ["manage", "unknown", "practice", "practice"],
      hasCustomOpenGroups: true,
      collapsed: true,
      feedbackDone: false,
    }),
  );

  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  const clean = parsed.prefs;

  assert.equal(MAX_PINNED_FAVORITES, 3);
  assert.deepEqual(clean.pins, ["/daily", "/duels", "/gitgud"]);
  assert.equal(clean.recent.length, 6);
  assert.equal(clean.recent.includes("//evil.com"), false);
  assert.equal(clean.recent.includes("/daily?token=secret"), false);
  assert.equal(clean.recent.includes("/u/tourist"), false);
  assert.equal(clean.recent.includes("/coach/.."), false);
  assert.equal(clean.recent.includes("/coach?tab=coach"), true);
  assert.equal(clean.recent.includes("/training/level-2"), true);
  assert.deepEqual(clean.openGroups, ["practice", "manage"]);
  assert.equal(clean.hasCustomOpenGroups, true);
  assert.equal(navPrefsEqual(clean, sanitizeNavPrefs(clean)), true);
  assert.equal(navPrefsEqual(clean, { ...clean, collapsed: false }), false);
});

test("createNavPrefsRateLimiter enforces per-user window caps, resets cleanly, and bounds tracked users", () => {
  const allow = createNavPrefsRateLimiter({ windowMs: 1000, maxWrites: 2, maxTrackedUsers: 2 });
  assert.equal(allow("u1", 100), true);
  assert.equal(allow("u1", 200), true);
  assert.equal(allow("u1", 300), false);

  // Other user still allowed; after window expires, u1 resets cleanly.
  assert.equal(allow("u2", 300), true);
  assert.equal(allow("u1", 1200), true);

  // Adding u3 when maxTrackedUsers=2 evicts oldest active key cleanly without throwing.
  assert.equal(allow("u3", 1250), true);
  assert.equal(allow("u1", 1260), true);
});
