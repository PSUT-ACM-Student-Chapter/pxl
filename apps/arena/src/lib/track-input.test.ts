import assert from "node:assert/strict";
import { test } from "node:test";
import { ammanDateTime, handleList, linksText, parseLinks, safeUrl, splitLabelled, toAmmanInput } from "./track-input";

test("splitLabelled: splits on last pipe or returns empty label", () => {
  assert.deepEqual(splitLabelled("Slides | https://example.com"), { label: "Slides", value: "https://example.com" });
  assert.deepEqual(splitLabelled("A | B | https://example.com"), { label: "A | B", value: "https://example.com" });
  assert.deepEqual(splitLabelled("  https://example.com  "), { label: "", value: "https://example.com" });
  assert.deepEqual(splitLabelled("| 1950A"), { label: "", value: "1950A" });
});

test("only http(s) links get through", () => {
  assert.equal(safeUrl("https://codeforces.com/group/x"), "https://codeforces.com/group/x");
  assert.equal(safeUrl("javascript:alert(1)"), null);
  assert.equal(safeUrl("data:text/html,hi"), null);
  assert.equal(safeUrl("not a link"), null);
});

test("links: 'Label | url' or a bare url, one per line", () => {
  const r = parseLinks("Slides | https://docs.google.com/presentation/d/1\n\nhttps://www.youtube.com/watch?v=abc\n");
  assert.ok("links" in r);
  assert.deepEqual(r.links, [
    { label: "Slides", url: "https://docs.google.com/presentation/d/1" },
    { label: "youtube.com", url: "https://www.youtube.com/watch?v=abc" },
  ]);
  assert.equal(linksText(r.links), "Slides | https://docs.google.com/presentation/d/1\nyoutube.com | https://www.youtube.com/watch?v=abc");
  assert.ok("error" in parseLinks("Evil | javascript:alert(1)"));
  assert.ok("error" in parseLinks(Array.from({ length: 13 }, (_, i) => `https://e.com/${i}`).join("\n")));
  assert.deepEqual(parseLinks(""), { links: [] });
});

test("lecture times are Amman time, both ways", () => {
  // Jordan is UTC+3 all year.
  assert.equal(ammanDateTime("2026-11-07T18:30")?.toISOString(), "2026-11-07T15:30:00.000Z");
  assert.equal(toAmmanInput(new Date("2026-11-07T15:30:00Z")), "2026-11-07T18:30");
  assert.equal(ammanDateTime(""), null);
  assert.equal(ammanDateTime("2026-11-07T25:00"), null);
});

test("handle lists", () => {
  assert.deepEqual(handleList("Tourist, barakat.  tourist;Dark"), ["tourist", "barakat.", "dark"]);
});

test("semester names and slugs", async () => {
  const { nextSemesterName, semesterSlug } = await import("./track-input");
  assert.equal(semesterSlug("Fall 2026"), "fall-2026");
  assert.equal(semesterSlug("  Summer 2027 (short)! "), "summer-2027-short");
  assert.equal(nextSemesterName("Fall 2026"), "Spring 2027");
  assert.equal(nextSemesterName("Spring 2027"), "Summer 2027");
  assert.equal(nextSemesterName("summer 2027"), "Fall 2027");
  assert.equal(nextSemesterName("Marathon"), "");
});

test("parses CF public, gym, private group and external problem URLs", async () => {
  const { parseProblemUrl, parseProblemsBulk, parseTopics, parseHints, embedForUrl } = await import("./track-input");

  const pub = parseProblemUrl("https://codeforces.com/problemset/problem/1754/A");
  assert.equal(pub?.kind, "cf");
  assert.equal(pub?.problemKey, "1754-A");
  assert.equal(pub?.contestId, 1754);

  const contest = parseProblemUrl("https://codeforces.com/contest/1900/problem/c");
  assert.equal(contest?.kind, "cf");
  assert.equal(contest?.problemKey, "1900-C");

  const gym = parseProblemUrl("https://codeforces.com/gym/104000/problem/B");
  assert.equal(gym?.kind, "gym");
  assert.equal(gym?.problemKey, "104000-B");

  const grp = parseProblemUrl("https://codeforces.com/group/MWSDmqGsZm/contest/219158/problem/D");
  assert.equal(grp?.kind, "group");
  assert.equal(grp?.groupCode, "MWSDmqGsZm");
  assert.equal(grp?.problemKey, "219158-D");

  const ext = parseProblemUrl("https://cses.fi/problemset/task/1640");
  assert.equal(ext?.kind, "external");
  assert.equal(ext?.problemKey, null);

  assert.equal(parseProblemUrl("javascript:alert(1)"), null);

  const bulk = parseProblemsBulk([
    "https://codeforces.com/problemset/problem/1754/A",
    "in_class | Two Pointers Demo | https://codeforces.com/group/abc/contest/500001/problem/A",
    "Bonus Problem | https://codeforces.com/gym/104000/problem/C",
  ].join("\n"));
  assert.ok("problems" in bulk);
  assert.equal(bulk.problems.length, 3);
  assert.equal(bulk.problems[0].role, "homework");
  assert.equal(bulk.problems[1].role, "in_class");
  assert.equal(bulk.problems[1].customTitle, "Two Pointers Demo");
  assert.equal(bulk.problems[2].customTitle, "Bonus Problem");

  assert.deepEqual(parseTopics("Binary Search, two pointers, binary search"), ["binary search", "two pointers"]);
  assert.deepEqual(parseHints("Try sorting\n---\nUse two pointers"), ["Try sorting", "Use two pointers"]);

  assert.equal(embedForUrl("https://youtu.be/dQw4w9WgXcQ")?.kind, "youtube");
  assert.equal(embedForUrl("https://docs.google.com/presentation/d/1AbCdEfGh/edit")?.kind, "slides");
  assert.equal(embedForUrl("https://codeforces.com/contest/1/problem/A"), null);
});

test("gamified training XP, full-clear bonus, rank titles and training role alias", async () => {
  const { lectureXp, parseProblemsBulk, trackRank } = await import("./track-input");

  const bulk = parseProblemsBulk("training | Practice A | https://codeforces.com/problemset/problem/1754/A");
  assert.ok("problems" in bulk);
  assert.equal(bulk.problems[0].role, "homework");

  const partial = lectureXp([
    { role: "in_class", solved: true },
    { role: "homework", solved: false },
  ]);
  assert.equal(partial.earned, 25);
  assert.equal(partial.possible, 175); // 25 + 50 + 100 clear bonus
  assert.equal(partial.cleared, false);

  const full = lectureXp([
    { role: "in_class", solved: true },
    { role: "homework", solved: true },
  ]);
  assert.equal(full.earned, 175);
  assert.equal(full.cleared, true);

  assert.equal(trackRank(0, 10).label, "ROOKIE");
  assert.equal(trackRank(3, 10).label, "EXPLORER");
  assert.equal(trackRank(5, 10).label, "CHALLENGER");
  assert.equal(trackRank(8, 10).label, "MASTER");
  assert.equal(trackRank(10, 10).label, "LEGEND ★");
});

test("parseProblemUrl accepts CF/Gym shorthand IDs and enforces safe contestId bounds", async () => {
  const { parseProblemUrl, parseProblemsBulk } = await import("./track-input");
  const cfShort = parseProblemUrl("1950C");
  assert.equal(cfShort?.kind, "cf");
  assert.equal(cfShort?.problemKey, "1950-C");
  assert.equal(cfShort?.url, "https://codeforces.com/problemset/problem/1950/C");

  const gymShort = parseProblemUrl("104114-K");
  assert.equal(gymShort?.kind, "gym");
  assert.equal(gymShort?.problemKey, "104114-K");
  assert.equal(gymShort?.url, "https://codeforces.com/gym/104114/problem/K");

  assert.equal(parseProblemUrl("https://codeforces.com/group/abc/contest/1950/problem/A"), null);
  assert.equal(parseProblemUrl("https://codeforces.com/gym/1950/problem/A"), null);
  assert.equal(parseProblemUrl("https://codeforces.com/contest/999999999999/problem/A"), null);

  const bulk = parseProblemsBulk("1950C\nWarmup | 104114K");
  assert.ok("problems" in bulk);
  assert.equal(bulk.problems.length, 2);
  assert.equal(bulk.problems[1].customTitle, "Warmup");
});
