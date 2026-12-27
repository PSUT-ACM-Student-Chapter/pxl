import assert from "node:assert/strict";
import { test } from "node:test";
import {
  contestKindBadge,
  contestMetaBadges,
  defaultDeliveryModeFor,
  defaultProblemSourceFor,
  deliveryBadge,
  filterUnifiedClubContests,
  MAX_VENUE_LEN,
  normalizeClubDeliveryFilter,
  normalizeClubKindFilter,
  normalizeClubScopeFilter,
  normalizeDeliveryMode,
  normalizeProblemSource,
  normalizeVenue,
  parseAmmanDate,
  problemSourceBadge,
  shouldShowProblemSourceBadge,
  sortUnifiedClubContests,
  type UnifiedClubContest,
} from "./contests-unified-rules";

test("normalizers handle valid, uppercase, and invalid values safely", () => {
  assert.equal(normalizeDeliveryMode("ONSITE"), "onsite");
  assert.equal(normalizeDeliveryMode("hybrid"), "hybrid");
  assert.equal(normalizeDeliveryMode("bogus", "onsite"), "onsite");
  assert.equal(normalizeProblemSource("Polygon"), "polygon");
  assert.equal(normalizeProblemSource("links"), "links");
  assert.equal(normalizeProblemSource("nope", "mixed"), "mixed");
  assert.equal(defaultDeliveryModeFor("icpc"), "onsite");
  assert.equal(defaultDeliveryModeFor("minidiv"), "online");
  assert.equal(defaultProblemSourceFor("icpc"), "polygon");
  assert.equal(defaultProblemSourceFor("tournament"), "codeforces");
});

test("normalizeVenue clears online venues, collapses whitespace, and caps length", () => {
  assert.equal(normalizeVenue("Lab 302", "online"), null);
  assert.equal(normalizeVenue("  Lab   302  ", "onsite"), "Lab 302");
  assert.equal(normalizeVenue("   ", "hybrid"), null);
  const long = "A".repeat(MAX_VENUE_LEN + 25);
  assert.equal(normalizeVenue(long, "onsite")?.length, MAX_VENUE_LEN);
});

test("parseAmmanDate treats naive datetime-local as +03:00, preserves offsets, and flags invalid input", () => {
  assert.deepEqual(parseAmmanDate(""), { provided: false, date: null });
  assert.deepEqual(parseAmmanDate(null), { provided: false, date: null });

  const naive = parseAmmanDate("2026-12-27T18:00");
  assert.equal(naive.provided, true);
  assert.equal(naive.date?.toISOString(), "2026-12-27T15:00:00.000Z");

  const withOffset = parseAmmanDate("2026-12-27T18:00:00Z");
  assert.equal(withOffset.provided, true);
  assert.equal(withOffset.date?.toISOString(), "2026-12-27T18:00:00.000Z");

  const invalid = parseAmmanDate("not-a-date");
  assert.deepEqual(invalid, { provided: true, date: null });
});

test("badges produce concise human-readable labels, truncate long venues, and omit default sources", () => {
  assert.equal(contestKindBadge("icpc").label, "ICPC");
  assert.equal(deliveryBadge("onsite", "Lab 302").label, "Onsite · Lab 302");
  assert.equal(deliveryBadge("onsite", null).label, "Onsite");
  assert.equal(deliveryBadge("online", "Lab 302").label, "Online");
  const longVenueBadge = deliveryBadge("onsite", "King Hussein School of Computing Lab 302");
  assert.ok(longVenueBadge.label.endsWith("…"));
  assert.ok(longVenueBadge.label.length <= 35);
  assert.equal(problemSourceBadge("polygon").label, "Polygon");
  assert.equal(shouldShowProblemSourceBadge("icpc", "polygon"), false);
  assert.equal(shouldShowProblemSourceBadge("icpc", "mixed"), true);
  assert.equal(shouldShowProblemSourceBadge("tournament", "codeforces"), false);
  assert.equal(shouldShowProblemSourceBadge("tournament", "polygon"), true);
  assert.deepEqual(
    contestMetaBadges("icpc", "onsite", "Lab 1", "polygon").map((b) => b.label),
    ["Onsite · Lab 1"],
  );
  assert.deepEqual(
    contestMetaBadges("tournament", "hybrid", "Hall A", "polygon").map((b) => b.label),
    ["Hybrid · Hall A", "Polygon"],
  );
});

const sample: UnifiedClubContest[] = [
  {
    key: "icpc-1",
    kind: "icpc",
    id: "1",
    title: "PSUT Regional Warmup",
    status: "running",
    isLive: true,
    isActive: true,
    deliveryMode: "onsite",
    venue: "Lab 302",
    problemSource: "polygon",
    startsAtMs: 2000,
    sortTimeMs: 2000,
    meta: "3h · Team",
    href: "/icpc/warmup",
    primaryCta: "Enter ▶",
    primaryVariant: "primary",
  },
  {
    key: "tourney-1",
    kind: "tournament",
    id: "2",
    title: "Spring Knockout",
    status: "registration",
    isLive: false,
    isActive: true,
    deliveryMode: "hybrid",
    venue: "Auditorium",
    problemSource: "mixed",
    startsAtMs: 1500,
    sortTimeMs: 1500,
    meta: "Knockout · 8/16",
    href: "/tournaments/2",
    primaryCta: "Register →",
    primaryVariant: "primary",
  },
  {
    key: "minidiv-1",
    kind: "minidiv",
    id: "3",
    title: "Friday Div 2",
    status: "lobby",
    isLive: false,
    isActive: true,
    deliveryMode: "online",
    venue: null,
    problemSource: "codeforces",
    startsAtMs: 1000,
    sortTimeMs: 1000,
    meta: "5 problems · 90m",
    href: "/minidiv/3",
    primaryCta: "Join ▶",
    primaryVariant: "primary",
  },
  {
    key: "minidiv-old",
    kind: "minidiv",
    id: "4",
    title: "Old Mashup",
    status: "finished",
    isLive: false,
    isActive: false,
    deliveryMode: "online",
    venue: null,
    problemSource: "codeforces",
    startsAtMs: 500,
    sortTimeMs: 500,
    meta: "4 problems · 60m",
    href: "/minidiv/4",
    primaryCta: "Results",
    primaryVariant: "secondary",
  },
];

test("filterUnifiedClubContests filters by scope, kind, and delivery (hybrid matches both)", () => {
  assert.equal(normalizeClubKindFilter("tournament"), "tournament");
  assert.equal(normalizeClubKindFilter("bad"), "all");
  assert.equal(normalizeClubDeliveryFilter("onsite"), "onsite");
  assert.equal(normalizeClubScopeFilter("past"), "past");

  const activeOnsite = filterUnifiedClubContests(sample, { kind: "all", delivery: "onsite", scope: "active" });
  assert.deepEqual(activeOnsite.map((i) => i.key), ["icpc-1", "tourney-1"]);

  const activeOnline = filterUnifiedClubContests(sample, { kind: "all", delivery: "online", scope: "active" });
  assert.deepEqual(activeOnline.map((i) => i.key), ["tourney-1", "minidiv-1"]);

  const pastAll = filterUnifiedClubContests(sample, { kind: "all", delivery: "all", scope: "past" });
  assert.deepEqual(pastAll.map((i) => i.key), ["minidiv-old"]);
});

test("sortUnifiedClubContests puts live first, soonest active next, null starts after scheduled (newest first), and newest first for past", () => {
  const active = [
    ...filterUnifiedClubContests(sample, { kind: "all", delivery: "all", scope: "active" }),
    { ...sample[1], key: "tba-older", startsAtMs: null, sortTimeMs: 100 },
    { ...sample[1], key: "tba-newer", startsAtMs: null, sortTimeMs: 900 },
  ];
  assert.deepEqual(
    sortUnifiedClubContests(active, "active").map((i) => i.key),
    ["icpc-1", "minidiv-1", "tourney-1", "tba-newer", "tba-older"],
  );
  const pastTwo: UnifiedClubContest[] = [
    sample[3],
    { ...sample[3], key: "newer", sortTimeMs: 900 },
  ];
  assert.deepEqual(
    sortUnifiedClubContests(pastTwo, "past").map((i) => i.key),
    ["newer", "minidiv-old"],
  );
});
