import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { buildClicsAwards } from "./lib/awards.mjs";
import {
  buildDemoContestData,
  computeResolverDataset,
  createResolverState,
  parseClicsNdjson,
  parseClicsRelTimeSec,
  parseContestFile,
  parseGhostDat,
  stepResolverState,
} from "./lib/clics-parser.mjs";
import { renderStageHtml } from "./lib/stage-html.mjs";
import { parseArgs, resolveSafeMediaFile } from "./pxl-resolver.mjs";

describe("parseClicsRelTimeSec", () => {
  it("parses H:MM:SS.mmm, MM:SS, and negative times", () => {
    assert.equal(parseClicsRelTimeSec("5:00:00.000"), 18000);
    assert.equal(parseClicsRelTimeSec("0:14:23.500"), 863.5);
    assert.equal(parseClicsRelTimeSec("12:30"), 750);
    assert.equal(parseClicsRelTimeSec("-0:00:05.000"), -5);
    assert.equal(parseClicsRelTimeSec("bad"), null);
  });
});

describe("CLICS NDJSON parsing, frozen/final math, and bottom-to-top resolver", () => {
  const sampleNdjson = [
    JSON.stringify({
      type: "contest",
      id: null,
      data: { id: "c1", name: "PSUT Test", duration: "5:00:00.000", scoreboard_freeze_duration: "1:00:00.000", penalty_time: 20 },
    }),
    JSON.stringify({ type: "judgement-types", id: "AC", data: { id: "AC", solved: true, penalty: false } }),
    JSON.stringify({ type: "judgement-types", id: "WA", data: { id: "WA", solved: false, penalty: true } }),
    JSON.stringify({ type: "judgement-types", id: "CE", data: { id: "CE", solved: false, penalty: false } }),
    JSON.stringify({ type: "groups", id: "official", data: { id: "official", name: "Official", hidden: false } }),
    JSON.stringify({ type: "groups", id: "unofficial", data: { id: "unofficial", name: "Unofficial", hidden: false } }),
    JSON.stringify({ type: "organizations", id: "o1", data: { id: "o1", name: "PSUT" } }),
    JSON.stringify({ type: "problems", id: "pA", data: { id: "pA", label: "A", name: "Alpha", ordinal: 1, rgb: "#ef4444" } }),
    JSON.stringify({ type: "problems", id: "pB", data: { id: "pB", label: "B", name: "Beta", ordinal: 2, rgb: "#3b82f6" } }),
    JSON.stringify({ type: "teams", id: "t1", data: { id: "t1", name: "Alpha Team", organization_id: "o1", group_ids: ["official"] } }),
    JSON.stringify({ type: "teams", id: "t2", data: { id: "t2", name: "Comeback Team", organization_id: "o1", group_ids: ["official"] } }),
    JSON.stringify({ type: "teams", id: "t3", data: { id: "t3", name: "Unofficial Guest", organization_id: "o1", group_ids: ["unofficial"] } }),
    // t1 solves A at 10m (pre-freeze) with 1 CE (no penalty) + 1 WA (+20m penalty)
    JSON.stringify({ type: "submissions", id: "s1", data: { id: "s1", team_id: "t1", problem_id: "pA", contest_time: "0:05:00.000" } }),
    JSON.stringify({ type: "judgements", id: "j1", data: { id: "j1", submission_id: "s1", judgement_type_id: "CE", valid: true } }),
    JSON.stringify({ type: "submissions", id: "s2", data: { id: "s2", team_id: "t1", problem_id: "pA", contest_time: "0:08:00.000" } }),
    JSON.stringify({ type: "judgements", id: "j2", data: { id: "j2", submission_id: "s2", judgement_type_id: "WA", valid: true } }),
    JSON.stringify({ type: "submissions", id: "s3", data: { id: "s3", team_id: "t1", problem_id: "pA", contest_time: "0:10:00.000" } }),
    JSON.stringify({ type: "judgements", id: "j3", data: { id: "j3", submission_id: "s3", judgement_type_id: "AC", valid: true } }),
    // t3 (unofficial) solves A earlier at 2m — must NOT steal official FTS or medals even with --include-unofficial!
    JSON.stringify({ type: "submissions", id: "sU", data: { id: "sU", team_id: "t3", problem_id: "pA", contest_time: "0:02:00.000" } }),
    JSON.stringify({ type: "judgements", id: "jU", data: { id: "jU", submission_id: "sU", judgement_type_id: "AC", valid: true } }),
    // t2 solves A at 250m (during freeze) and B at 260m (during freeze) -> climbs from #2 to #1!
    JSON.stringify({ type: "submissions", id: "s4", data: { id: "s4", team_id: "t2", problem_id: "pA", contest_time: "4:10:00.000" } }),
    JSON.stringify({ type: "judgements", id: "j4", data: { id: "j4", submission_id: "s4", judgement_type_id: "AC", valid: true } }),
    JSON.stringify({ type: "submissions", id: "s5", data: { id: "s5", team_id: "t2", problem_id: "pB", contest_time: "4:20:00.000" } }),
    JSON.stringify({ type: "judgements", id: "j5", data: { id: "j5", submission_id: "s5", judgement_type_id: "AC", valid: true } }),
  ].join("\n");

  it("computes exact frozen vs final standings and resolves bottom-to-top to match finalRows", () => {
    const parsed = parseClicsNdjson("\uFEFF" + sampleNdjson);
    const dataset = computeResolverDataset(parsed);

    // Excludes unofficial by default
    assert.equal(dataset.frozenRows.length, 2);
    // Before unfreeze: t1 is #1 (1 solved, 30 pen: 10 + 20; CE ignored), t2 is #2 (0 solved, 2 pending)
    assert.equal(dataset.frozenRows[0].teamId, "t1");
    assert.equal(dataset.frozenRows[0].solved, 1);
    assert.equal(dataset.frozenRows[0].penalty, 30);
    assert.equal(dataset.frozenRows[1].teamId, "t2");
    assert.equal(dataset.frozenRows[1].problems[0].pending, 1);
    assert.equal(dataset.frozenRows[1].problems[1].pending, 1);

    // Final standings: t2 wins with 2 solved
    assert.equal(dataset.finalRows[0].teamId, "t2");
    assert.equal(dataset.finalRows[0].solved, 2);

    // Step through resolver completely
    let state = createResolverState(dataset);
    let guard = 0;
    while (!state.done && guard < 100) {
      state = stepResolverState(state);
      guard += 1;
    }
    assert.equal(state.done, true);
    assert.equal(state.rows[0].teamId, "t2");
    assert.equal(state.rows[0].solved, 2);
    assert.equal(state.rows[1].teamId, "t1");
    assert.equal(state.rows[1].penalty, 30);
    assert.ok(state.rows.every((r) => r.finalized));

    // Awards
    const awards = buildClicsAwards(dataset, { gold: 1, silver: 1, bronze: 0 });
    assert.deepEqual(awards.find((a) => a.id === "winner")?.team_ids, ["t2"]);
    assert.deepEqual(awards.find((a) => a.id === "gold-medal")?.team_ids, ["t2"]);
    assert.deepEqual(awards.find((a) => a.id === "silver-medal")?.team_ids, ["t1"]);
    assert.deepEqual(awards.find((a) => a.id === "first-to-solve-pA")?.team_ids, ["t1"]);
    assert.deepEqual(awards.find((a) => a.id === "first-to-solve-pB")?.team_ids, ["t2"]);
  });

  it("keeps unofficial teams unranked (rank 0) and prevents them from stealing medals or FTS", () => {
    const parsed = parseClicsNdjson(sampleNdjson);
    const dataset = computeResolverDataset(parsed, { includeUnofficial: true });
    assert.equal(dataset.finalRows.length, 3);
    const guest = dataset.finalRows.find((r) => r.teamId === "t3");
    const t2 = dataset.finalRows.find((r) => r.teamId === "t2");
    const t1 = dataset.finalRows.find((r) => r.teamId === "t1");
    assert.equal(guest?.rank, 0);
    assert.equal(t2?.rank, 1);
    assert.equal(t1?.rank, 2);
    assert.equal(guest?.problems[0].firstToSolve, false);
    assert.equal(t1?.problems[0].firstToSolve, true);

    const awards = buildClicsAwards(dataset, { gold: 1, silver: 1, bronze: 0 });
    assert.deepEqual(awards.find((a) => a.id === "winner")?.team_ids, ["t2"]);
    assert.deepEqual(awards.find((a) => a.id === "silver-medal")?.team_ids, ["t1"]);
    assert.deepEqual(awards.find((a) => a.id === "first-to-solve-pA")?.team_ids, ["t1"]);
  });

  it("handles CLICS 2020-03 envelope IDs, invalidated judgements, rejudges, and maxAcMin tie-breaks", () => {
    const ndjson = [
      // CLICS 2020-03 style: event envelope `id` is event sequence, `data.id` is entity ID
      JSON.stringify({ type: "contest", id: "ev-1", data: { id: "c1", name: "2020-03 Feed", duration: "5:00:00.000", penalty_time: 20 } }),
      JSON.stringify({ type: "problems", id: "ev-2", data: { id: "pA", label: "A", name: "A", ordinal: 1 } }),
      JSON.stringify({ type: "problems", id: "ev-3", data: { id: "pB", label: "B", name: "B", ordinal: 2 } }),
      JSON.stringify({ type: "teams", id: "ev-4", data: { id: "t1", name: "Team One" } }),
      JSON.stringify({ type: "teams", id: "ev-5", data: { id: "t2", name: "Team Two" } }),
      // t1 solves A at 30m and B at 30m -> solved=2, penalty=60, maxAcMin=30
      JSON.stringify({ type: "submissions", id: "ev-6", data: { id: "s1", team_id: "t1", problem_id: "pA", contest_time: "0:30:00.000" } }),
      JSON.stringify({ type: "judgements", id: "ev-7", data: { id: "j1", submission_id: "s1", judgement_type_id: "AC", valid: true } }),
      JSON.stringify({ type: "submissions", id: "ev-8", data: { id: "s2", team_id: "t1", problem_id: "pB", contest_time: "0:30:00.000" } }),
      // First judged WA (j2), then invalidated (valid: false), then rejudged AC (j2b)
      JSON.stringify({ type: "judgements", id: "ev-9", data: { id: "j2", submission_id: "s2", judgement_type_id: "WA", valid: true } }),
      JSON.stringify({ type: "judgements", id: "ev-10", data: { id: "j2", submission_id: "s2", judgement_type_id: "WA", valid: false } }),
      JSON.stringify({ type: "judgements", id: "ev-11", data: { id: "j2b", submission_id: "s2", judgement_type_id: "AC", valid: true } }),
      // t2 solves A at 10m and B at 50m -> solved=2, penalty=60, maxAcMin=50 (loses tie-break to t1!)
      JSON.stringify({ type: "submissions", id: "ev-12", data: { id: "s3", team_id: "t2", problem_id: "pA", contest_time: "0:10:00.000" } }),
      JSON.stringify({ type: "judgements", id: "ev-13", data: { id: "j3", submission_id: "s3", judgement_type_id: "AC", valid: true } }),
      JSON.stringify({ type: "submissions", id: "ev-14", data: { id: "s4", team_id: "t2", problem_id: "pB", contest_time: "0:50:00.000" } }),
      JSON.stringify({ type: "judgements", id: "ev-15", data: { id: "j4", submission_id: "s4", judgement_type_id: "AC", valid: true } }),
    ].join("\n");

    const parsed = parseClicsNdjson(ndjson);
    const ds = computeResolverDataset(parsed);
    assert.equal(ds.contest.freezeMinutes, 0);
    assert.equal(ds.finalRows[0].teamId, "t1");
    assert.equal(ds.finalRows[0].rank, 1);
    assert.equal(ds.finalRows[1].teamId, "t2");
    assert.equal(ds.finalRows[1].rank, 2); // distinct rank because maxAcMin 30 < 50
  });
});

describe("PXL JSON & Ghost DAT auto-detection", () => {
  it("parses real Arena buildJsonContestExport schema cleanly", () => {
    const json = JSON.stringify({
      contest: { slug: "test", title: "JSON Contest", durationMinutes: 180, freezeMinutes: 60 },
      problems: [{ letter: "A", title: "Sum", balloonColor: "#ef4444" }],
      teams: [{ id: "t1", number: 1, name: "Falcons", affiliation: "PSUT", category: "official", isDisqualified: false }],
      submissions: [{ id: "s1", teamKey: "t1", teamNumber: 1, problem: "A", timeSec: 600, verdict: "AC" }],
    });
    const parsed = parseContestFile(json, "test-contest.json");
    assert.equal(parsed.format, "pxl-json");
    assert.equal(parsed.contest.durationSec, 180 * 60);
    const ds = computeResolverDataset(parsed);
    assert.equal(ds.contest.durationMin, 180);
    assert.equal(ds.finalRows[0].solved, 1);
    assert.equal(ds.finalRows[0].penalty, 10);
  });

  it("parses Ghost DAT export with \\x1a prefix cleanly", () => {
    const dat = [
      '\x1a@contest "Ghost Cup"',
      "@contlen 300",
      "@p A,Alpha,20,0",
      "@t 1,0,1,PSUT Alpha",
      "@s 1,A,1,1200,OK",
    ].join("\n");
    const parsed = parseGhostDat(dat);
    assert.equal(parsed.contest.title, "Ghost Cup");
    const ds = computeResolverDataset(parsed);
    assert.equal(ds.finalRows[0].teamName, "PSUT Alpha");
    assert.equal(ds.finalRows[0].solved, 1);
    assert.equal(ds.finalRows[0].penalty, 20);
  });

  it("rejects empty or invalid contest feeds with a clear error", () => {
    assert.throws(() => parseContestFile("   \n  ", "empty.ndjson"), /empty/i);
    assert.throws(() => parseContestFile("not-json-at-all\nstill-bad", "bad.ndjson"), /valid CLICS/i);
  });
});

describe("Demo dataset, stage HTML safety, CLI args, and media path containment", () => {
  it("renders XSS-safe offline stage HTML and sanitizes balloonColor", () => {
    const demo = buildDemoContestData();
    demo.contest.title = 'Demo </script><script>alert("xss")</script>';
    demo.problems[0].balloonColor = '#ef4444;background:url(javascript:alert(1))';
    const ds = computeResolverDataset(demo);
    const awards = buildClicsAwards(ds);
    const html = renderStageHtml({
      contest: ds.contest,
      problems: ds.problems,
      frozenRows: ds.frozenRows,
      finalRows: ds.finalRows,
      awards,
      medals: { gold: 1, silver: 2, bronze: 3 },
      hasMedia: false,
    });
    assert.ok(!html.includes('</script><script>alert("xss")'));
    assert.ok(html.includes("\\u003c/script\\u003e"));
    assert.ok(!html.includes("javascript:alert(1)"));
  });

  it("validates strict CLI flags and blocks path traversal and symlinks in resolveSafeMediaFile", () => {
    const opts = parseArgs(["--demo", "--gold=2", "--silver", "3", "--bronze", "4", "--port=9090", "--no-open"]);
    assert.equal(opts.demo, true);
    assert.equal(opts.gold, 2);
    assert.equal(opts.port, 9090);
    assert.equal(opts.openBrowser, false);
    assert.throws(() => parseArgs(["--port", "99999"]));
    assert.throws(() => parseArgs(["--gold", "2x"]));
    assert.throws(() => parseArgs(["--freeze", "-5"]));

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pxl-res-"));
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "pxl-res-out-"));
    try {
      fs.mkdirSync(path.join(tmp, "teams"));
      fs.writeFileSync(path.join(tmp, "teams", "t1.png"), "PNGDATA");
      fs.writeFileSync(path.join(tmp, "secret.png"), "SECRET");
      fs.writeFileSync(path.join(outside, "escape.png"), "OUTSIDE");
      fs.symlinkSync(path.join(outside, "escape.png"), path.join(tmp, "teams", "sym.png"));

      assert.ok(resolveSafeMediaFile(tmp, "teams", "t1")?.filePath.endsWith("t1.png"));
      assert.equal(resolveSafeMediaFile(tmp, "teams", "../secret"), null);
      assert.equal(resolveSafeMediaFile(tmp, "teams", ".."), null);
      assert.equal(resolveSafeMediaFile(tmp, "etc", "passwd"), null);
      assert.equal(resolveSafeMediaFile(tmp, "teams", "sym"), null);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });
});
