import assert from "node:assert/strict";
import test from "node:test";
import type { NavGroup } from "./nav";
import {
  buildAllowedNavMap,
  computeHybridTopItems,
  computeTopMruItems,
  isDoubleSidebarRoute,
  isNavLayoutVariant,
  isNavMruVariant,
  isSafeRelativeHref,
  matchVisitedNavHref,
  parseStoredHrefList,
  readScopedNavPrefs,
  recordNavVisit,
  sanitizeNavTarget,
  serializeScopedNavPrefs,
  shortNavLabel,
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

test("computeTopMruItems backfills cold-start defaults and strips revoked pages", () => {
  const studentMap = buildAllowedNavMap(SAMPLE_GROUPS, null);
  const cold = computeTopMruItems({ recentHrefs: [], allowedMap: studentMap, hasLiveContest: true, maxItems: 3 });
  assert.deepEqual(
    cold.map((i) => i.href),
    ["/contests", "/daily", "/training"],
  );
  assert.equal(cold.every((i) => !i.isRecent), true);

  const mixed = computeTopMruItems({
    recentHrefs: ["/admin", "/duels"],
    allowedMap: studentMap,
    hasLiveContest: false,
    maxItems: 3,
  });
  assert.deepEqual(
    mixed.map((i) => i.href),
    ["/duels", "/daily", "/contests"],
  );
  assert.equal(mixed[0].isRecent, true);
  assert.equal(mixed[1].isRecent, false);
});

test("togglePinnedHref enforces maxPins cap and computeHybridTopItems prioritizes pins", () => {
  const map = buildAllowedNavMap(SAMPLE_GROUPS, SAMPLE_STAFF);
  let pins = togglePinnedHref([], "/duels", map, 2);
  pins = togglePinnedHref(pins, "/gitgud", map, 2);
  pins = togglePinnedHref(pins, "/daily", map, 2);
  assert.deepEqual(pins, ["/duels", "/gitgud"]);

  const top = computeHybridTopItems({ pinnedHrefs: pins, allowedMap: map, maxItems: 3 });
  assert.deepEqual(
    top.map((i) => i.href),
    ["/duels", "/gitgud", "/daily"],
  );
  assert.equal(top[0].isPinned, true);
  assert.equal(top[2].isPinned, false);

  pins = togglePinnedHref(pins, "/duels", map, 2);
  assert.deepEqual(pins, ["/gitgud"]);
});

test("parseStoredHrefList and isSafeRelativeHref reject protocol-relative, backslash, and control-char redirects", () => {
  assert.equal(isSafeRelativeHref("/daily"), true);
  assert.equal(isSafeRelativeHref("//evil.com"), false);
  assert.equal(isSafeRelativeHref("/\\evil.com"), false);
  assert.equal(isSafeRelativeHref("/daily\r\nSet-Cookie: a=1"), false);

  assert.deepEqual(
    parseStoredHrefList('["/daily","//evil.com","/\\\\evil.com","https://evil.com","javascript:alert(1)","/duels"]'),
    ["/daily", "/duels"],
  );
  assert.deepEqual(parseStoredHrefList("{broken"), []);
  assert.deepEqual(parseStoredHrefList(null), []);
});

test("readScopedNavPrefs flags scope mismatch on logout/account switch for shared lab PC hygiene", () => {
  const blob = serializeScopedNavPrefs("user-a", {
    recent: ["/admin", "/daily"],
    pins: ["/gitgud"],
    collapsed: true,
    feedbackDone: true,
  });

  const sameUser = readScopedNavPrefs(blob, "user-a");
  assert.equal(sameUser.mismatch, false);
  assert.deepEqual(sameUser.prefs.recent, ["/admin", "/daily"]);
  assert.equal(sameUser.prefs.collapsed, true);

  // Switching to another student or logging out (`anon`) flags mismatch and returns clean empty prefs.
  const loggedOut = readScopedNavPrefs(blob, "anon");
  assert.equal(loggedOut.mismatch, true);
  assert.deepEqual(loggedOut.prefs.recent, []);
  assert.deepEqual(loggedOut.prefs.pins, []);
  assert.equal(loggedOut.prefs.collapsed, false);
});
