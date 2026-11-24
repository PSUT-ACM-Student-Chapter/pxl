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
  assert.ok("error" in parseLinks(Array.from({ length: 9 }, (_, i) => `https://e.com/${i}`).join("\n")));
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
