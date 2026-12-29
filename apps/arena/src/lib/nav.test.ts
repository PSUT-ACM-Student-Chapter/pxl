import assert from "node:assert/strict";
import { test } from "node:test";
import { ADMIN_GROUPS, ADMIN_TABS, COACHING_TABS, CONTEST_TABS, GIT_GUD_SECTIONS, LEADERBOARD_VIEWS, MANAGE_TABS, MINIDIV_TABS, PAIR_MENU, PROFILE_TABS } from "@/components/sections";
import { accountItems, accountSections, isStaffRoute, loadsPage, matchPages, navGroups, searchEntries, staffGroup, type Viewer } from "./nav";

const member: Viewer = {
  signedIn: true,
  handle: "tourist",
  adminSections: [],
  adminLabel: null,
  training: { semester: "Fall 2026", studies: [{ slug: "beginner", name: "Beginner" }], trains: [], head: false },
  coaching: { hasCoach: true, trainees: [], manager: false },
  gifts: { show: false, open: false, daysLeft: 0 },
  live: [],
  incoming: 0,
  replies: 0,
  dailyDot: false,
  reviewsUrl: "https://reviews.example/",
  ideUrl: "https://ide.example",
};
const allSections = ADMIN_GROUPS.flatMap((g) => g.items.map((s) => s.id));
const admin: Viewer = { ...member, adminSections: allSections, adminLabel: "committee tools", coaching: { hasCoach: true, trainees: ["petr"], manager: true } };
const hrefs = (v: Viewer) => new Set(searchEntries(v).map((e) => e.href));

test("search lists every menu item, external apps, and allowed staff portals", () => {
  for (const v of [member, admin, { ...member, signedIn: false, handle: null }]) {
    const found = hrefs(v);
    for (const item of [
      ...navGroups(v).flatMap((g) => g.items),
      ...(staffGroup(v)?.items ?? []),
      ...(staffGroup(v)?.drawer?.items ?? []),
      ...accountItems(v),
    ]) {
      assert.ok(found.has(item.href), `${item.label} (${item.href}) is missing from search`);
    }
    assert.ok(found.has("https://psutacm.com/"), "PSUT ACM Site is indexed in command palette");
    assert.ok(found.has(v.reviewsUrl), "Review a lecture is indexed in command palette");
    assert.ok(found.has(v.signedIn ? "/api/ide/launch" : v.ideUrl), "PXL IDE is indexed in command palette");
  }
});

test("search lists every tab of every page, for someone who may open them all", () => {
  const labels = searchEntries(admin).map((e) => e.label);
  const has = (label: string) => assert.ok(labels.some((l) => l.endsWith(`· ${label}`)), `tab ${label} is missing`);
  for (const t of [...GIT_GUD_SECTIONS, ...Object.values(CONTEST_TABS), ...Object.values(MINIDIV_TABS), ...Object.values(LEADERBOARD_VIEWS), ...PROFILE_TABS, ...Object.values(COACHING_TABS), ...Object.values(MANAGE_TABS), ...ADMIN_GROUPS.flatMap((g) => g.items), ...Object.values(ADMIN_TABS).flat()]) has(t.label);
  for (const g of PAIR_MENU)
    for (const t of g.items) {
      assert.ok(hrefs(admin).has(`/coach/petr?tab=${t.id}`), `trainee tab ${t.id} is missing`);
      assert.ok(hrefs(admin).has(`/coach/tourist?tab=${t.id}`), `own plan tab ${t.id} is missing`);
    }
});

test("search only offers what the viewer can open (including per-tab adminTabs gating)", () => {
  const found = [...hrefs(member)];
  assert.ok(!found.some((h) => h.startsWith("/admin")), "a member gets no admin sections");
  assert.ok(!found.some((h) => h.startsWith("/coach/manage")), "a member gets no coaching manager");
  const dev = [...hrefs({ ...member, adminSections: ["overview", "system"], adminTabs: { overview: ["summary", "growth", "links"], system: ["ide", "log"] }, adminLabel: "developer tools" })].filter((h) => h.startsWith("/admin?"));
  assert.ok(dev.includes("/admin?section=overview"));
  assert.ok(dev.includes("/admin?section=overview&tab=growth"));
  assert.ok(dev.includes("/admin?section=system"));
  assert.ok(dev.includes("/admin?section=system&tab=ide"));
  assert.ok(dev.includes("/admin?section=system&tab=log"));
  assert.ok(!dev.includes("/admin?section=system&tab=data"), "per-tab gating excludes ungranted system tabs");
  assert.ok(!dev.some((h) => h.includes("section=people")), "developer cannot see people section");
  const out = [...hrefs({ ...member, signedIn: false, handle: null, coaching: { hasCoach: false, trainees: [], manager: false } })];
  assert.ok(!out.some((h) => h.startsWith("/coach")), "signed out: no coaching");
  assert.ok(out.includes("/login"));
  assert.ok(out.includes("#tour"), "anyone can start the tour from search");
  assert.ok(!hrefs({ ...member, icpcStaff: true, icpcManager: false }).has("/icpc?tab=seat-maps"), "non-manager ICPC staff cannot open seat maps");
  assert.ok(hrefs({ ...member, icpcStaff: true, icpcManager: true }).has("/icpc?tab=seat-maps"), "ICPC manager can open seat maps");
});

test("LEARN includes student/coach Coaching without staff manager clutter", () => {
  assert.deepEqual(navGroups(member).map((g) => g.label), ["practice", "learn", "compete", "community"]);
  assert.deepEqual(navGroups({ ...member, signedIn: false }).map((g) => g.label), ["practice", "learn", "compete", "community"]);
  const learnAdmin = navGroups(admin).find((g) => g.label === "learn")!;
  assert.deepEqual(
    learnAdmin.items.filter((i) => i.href.startsWith("/coach")).map((i) => i.href),
    ["/coach", "/coach/tourist", "/coach/petr"],
  );
  assert.ok(learnAdmin.match.includes("/coach"), "LEARN lights up on /coach pages");
  const learnOut = navGroups({ ...member, signedIn: false }).find((g) => g.label === "learn")!;
  assert.ok(!learnOut.items.some((i) => i.href.startsWith("/coach")), "signed out: no coaching in LEARN");
  const many = navGroups({ ...member, coaching: { hasCoach: false, trainees: ["a", "b", "c"], manager: false, pending: 2 } }).find((g) => g.label === "learn")!;
  assert.equal(many.items.find((i) => i.href === "/coach")?.badge, 2);
  assert.ok(many.items.some((i) => i.href === "/coach?tab=coach" && i.label === "My trainees (3)"), "3+ trainees collapse to one link");
});

test("search has no duplicates", () => {
  const list = searchEntries(admin).map((e) => e.href);
  assert.equal(new Set(list).size, list.length);
});

test("matchPages: every word must match; name matches before hint matches; empty shows the first few", () => {
  const list = searchEntries(admin);
  assert.deepEqual(matchPages(list, "").map((e) => e.href), list.slice(0, 10).map((e) => e.href));
  assert.deepEqual(matchPages(list, "petr notes").map((e) => e.href), ["/coach/petr?tab=notes"]);
  const upsolve = matchPages(list, "upsolve").map((e) => e.href);
  assert.equal(upsolve[0], "/gitgud?tab=upsolve", "the tab named UPSOLVE comes before the Gitgud menu item that only mentions it");
  assert.ok(upsolve.includes("/gitgud"));
  assert.ok(matchPages(list, "coach").length > 6, "a broad word isn't cut to six");
  assert.ok(matchPages(list, "coach").length <= 12);
});

test("loadsPage: only same-site links to another page or query start the loading bar", () => {
  const here = "https://arena.psutacm.com/coach/tourist?tab=next";
  assert.equal(loadsPage("https://arena.psutacm.com/daily", here), true);
  assert.equal(loadsPage("https://arena.psutacm.com/coach/tourist?tab=topics", here), true);
  assert.equal(loadsPage("https://arena.psutacm.com/coach/tourist?tab=next", here), false);
  assert.equal(loadsPage("https://arena.psutacm.com/coach/tourist?tab=next#sheet", here), false);
  assert.equal(loadsPage("https://reviews.psutacm.com/", here), false);
  assert.equal(loadsPage("mailto:acm@psut.edu.jo", here), false);
  assert.equal(loadsPage("https://arena.psutacm.com/api/contests.ics?id=1", here), false);
});

test("accountSections is single-column personal and staffGroup unifies role-gated staff tools", () => {
  assert.equal(accountSections({ ...member, signedIn: false }), null);
  assert.equal(staffGroup(member), null, "regular student sees no Manage staff menu");
  assert.equal(staffGroup({ ...admin, signedIn: false }), null, "signed out sees no Manage staff menu");

  const regular = accountSections(member)!;
  assert.equal(regular.profile.href, "/u/tourist");
  assert.deepEqual(
    regular.personal.map((i) => i.href),
    ["/me", "/trash", "/help", "/screensaver", "#tour"],
  );
  const community = navGroups(member).find((g) => g.label === "community")!;
  assert.ok(!community.items.some((i) => i.href === "/trash"), "Trash is not in the community dropdown");
  assert.ok(!community.match.includes("/trash"), "community tab does not highlight on /trash");
  assert.ok(!community.items.some((i) => i.href === "/screensaver"), "Screensaver is not in the community dropdown");
  assert.ok(hrefs(member).has("/trash"), "Trash stays searchable via command palette");
  assert.ok(!hrefs({ ...member, signedIn: false, handle: null }).has("/trash"), "signed out: no Trash in search");
  assert.ok(hrefs({ ...member, signedIn: false, handle: null }).has("/screensaver"), "Screensaver stays searchable");
  assert.ok(hrefs(member).has("/notifications"), "Notifications stays searchable via command palette");

  const staffViewer: Viewer = { ...admin, hiitManager: true, formsManager: true, teamsManager: true, icpcStaff: true, judgeAccess: true, contestModeManager: true, activeContestModes: 2 };
  const staff = staffGroup(staffViewer)!;
  assert.equal(staff.label, "manage");
  assert.deepEqual(
    staff.items.map((i) => i.href),
    ["/admin", "/coach/manage", "/hiit/manage", "/teams/manage", "/forms/new", "/contest-mode"],
  );
  assert.equal(staff.items.find((i) => i.href === "/contest-mode")?.badge, 2);
  assert.deepEqual(
    accountItems(staffViewer).map((i) => i.href),
    ["/u/tourist", "/me", "/trash", "/help", "/screensaver", "#tour"],
    "staff tools are not duplicated in AccountMenu",
  );
  const practice = navGroups(member).find((g) => g.label === "practice")!;
  assert.ok(practice.items.some((i) => i.href === "/shop"), "Shop sits inside practice beside Gitgud for linked members");
  assert.ok(practice.items.some((i) => i.href === "/todo"), "To-do list sits inside practice for signed-in members");
  assert.ok(practice.match.includes("/shop") && practice.match.includes("/todo"), "practice highlights on /shop and /todo");
  assert.ok(!community.items.some((i) => i.href === "/todo"), "To-do list is no longer in community");
  assert.ok(!community.match.includes("/todo"), "community does not highlight on /todo");

  // Unlinked signed-in users still see To-do list in practice, but not Shop (requires linked CF handle).
  const unlinkedPractice = navGroups({ ...member, handle: null }).find((g) => g.label === "practice")!;
  assert.ok(unlinkedPractice.items.some((i) => i.href === "/todo"));
  assert.ok(!unlinkedPractice.items.some((i) => i.href === "/shop"));

  // ICPC Contests lives consistently in compete for both regular students (when icpc feature is on) and icpcStaff.
  const studentIcpcCompete = navGroups({ ...member, features: { icpc: true } }).find((g) => g.label === "compete")!;
  assert.deepEqual(studentIcpcCompete.items.map((i) => i.href), ["/contests", "/icpc", "/duels", "/teams"]);
  assert.ok(studentIcpcCompete.match.includes("/icpc"));

  const compete = navGroups(staffViewer).find((g) => g.label === "compete")!;
  assert.deepEqual(compete.items.map((i) => i.href), ["/contests", "/icpc", "/duels", "/teams"]);
  assert.ok(compete.match.includes("/icpc"), "compete highlights on /icpc for icpcStaff too");
  assert.ok(!compete.items.some((i) => i.href === "/contest-mode"), "IDE Contest Mode is not duplicated in compete");
  assert.ok(!staff.items.some((i) => i.href === "/icpc"), "ICPC Contests is not duplicated in manage for staff");
  assert.ok(hrefs(member).has("/contests?tab=all"), "Contests tab is searchable");
  assert.ok(hrefs(member).has("/tournaments"), "Tournaments stays searchable via command palette");
  assert.ok(hrefs(member).has("/minidiv"), "Mini Div stays searchable via command palette");
  assert.ok(hrefs(staffViewer).has("/icpc?tab=domjudge"), "DOMjudge tab is searchable for judge staff");
  assert.ok(!hrefs(member).has("/icpc?tab=domjudge"), "regular member does not see DOMjudge tab in search");
  assert.ok(hrefs(staffViewer).has("/icpc?tab=pc2"), "PC² tab is searchable for judge staff");
  assert.ok(!hrefs(member).has("/icpc?tab=pc2"), "regular member does not see PC² tab in search");
});

test("Staff Portals drawer is strictly role-gated, hidden for students/test accounts, and keeps IDE in a single home", () => {
  // Regular student gets no Staff Portals drawer and no staff portals in Command Palette
  assert.equal(staffGroup(member), null);
  assert.ok(!hrefs(member).has("https://reviews.example/admin"));
  assert.ok(!hrefs(member).has("https://reviews.example/trainer"));
  assert.ok(!hrefs(member).has("https://judge.psutacm.com/login?next=%2Fjudge"));

  // Staff with all 3 portal permissions sees all 3 inside manage.drawer (not duplicated in manage.items)
  const fullStaff: Viewer = {
    ...admin,
    reviewsAdminAccess: true,
    reviewsTrainerAccess: true,
    judgeAccess: true,
    judgeUrl: "https://judge.example/",
  };
  const staff = staffGroup(fullStaff)!;
  assert.equal(staff.drawer?.label, "Staff Portals");
  assert.deepEqual(
    staff.drawer?.items.map((i) => i.href),
    ["https://reviews.example/admin", "https://reviews.example/trainer", "https://judge.example/login?next=%2Fjudge"],
  );
  // Single visible home for PXL IDE (practice only, never in manage or manage.drawer)
  const allVisibleItems = [
    ...navGroups(fullStaff).flatMap((g) => g.items),
    ...staff.items,
    ...(staff.drawer?.items ?? []),
  ];
  assert.equal(
    allVisibleItems.filter((i) => i.label.includes("PXL IDE")).length,
    1,
    "PXL IDE appears in exactly one visible menu home (practice)",
  );
  assert.equal(
    allVisibleItems.filter((i) => i.label.includes("Review a lecture")).length,
    1,
    "Review a lecture appears in exactly one visible menu home (learn)",
  );

  // Command Palette indexes the allowed Staff Portals for fullStaff
  const fullSearch = hrefs(fullStaff);
  assert.ok(fullSearch.has("https://reviews.example/admin"));
  assert.ok(fullSearch.has("https://reviews.example/trainer"));
  assert.ok(fullSearch.has("https://judge.example/login?next=%2Fjudge"));

  // Ephemeral test accounts NEVER receive Staff Portals (in menu drawer OR Command Palette)
  const testStaff: Viewer = { ...fullStaff, isTestUser: true };
  assert.equal(staffGroup(testStaff)?.drawer, undefined);
  assert.ok(!hrefs(testStaff).has("https://reviews.example/admin"));
  assert.ok(!hrefs(testStaff).has("https://reviews.example/trainer"));
  assert.ok(!hrefs(testStaff).has("https://judge.example/login?next=%2Fjudge"));

  // Trainer-only viewer sees only Reviews Trainer in Staff Portals
  const trainerOnly: Viewer = { ...member, reviewsTrainerAccess: true };
  assert.deepEqual(
    staffGroup(trainerOnly)?.drawer?.items.map((i) => i.href),
    ["https://reviews.example/trainer"],
  );
});

test("isStaffRoute distinguishes staff management paths from student routes", () => {
  for (const path of ["/admin", "/admin?section=people", "/coach/manage", "/teams/manage", "/hiit/manage", "/training/announce", "/training/beginner/manage", "/training/advanced/manage/lectures", "/contest-mode", "/forms/new"]) {
    assert.equal(isStaffRoute(path), true, `expected ${path} to be a staff route`);
  }
  for (const path of ["/", "/training", "/training/beginner", "/coach", "/coach/tourist", "/teams", "/hiit", "/forms", "/forms/spring-camp", "/icpc", "/icpc/contest-1"]) {
    assert.equal(isStaffRoute(path), false, `expected ${path} NOT to be a staff route`);
  }
});
