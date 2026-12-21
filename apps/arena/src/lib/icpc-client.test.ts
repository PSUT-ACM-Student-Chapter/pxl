import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  analyzeTimeLimitImpact,
  buildContestYaml,
  describeDomjudgeConfigError,
  DomjudgeApiError,
  DomjudgeClient,
  encodeSegment,
  evaluateModelSolutions,
  formatDomjudgeTeamLocation,
  formatDurationHms,
  getMissingDomjudgeEnvVars,
  groupSubmissionsByTeam,
  IcpcFanoutCache,
  latestJudgementsBySubmission,
} from "./icpc-client";

describe("encodeSegment", () => {
  it("encodes normal IDs and rejects traversal or empty segments", () => {
    assert.equal(encodeSegment("contest-1"), "contest-1");
    assert.throws(() => encodeSegment(""), RangeError);
    assert.throws(() => encodeSegment("."), RangeError);
    assert.throws(() => encodeSegment(".."), RangeError);
    assert.throws(() => encodeSegment("../judgehosts"), RangeError);
    assert.throws(() => encodeSegment("a\\b"), RangeError);
  });
});

describe("analyzeTimeLimitImpact", () => {
  it("classifies AC->TLE flips, near-limit ACs, unknown runtimes, ignores valid:false / current:false, and only flags TLEs when raising TL", () => {
    const lowering = analyzeTimeLimitImpact(
      [
        { submissionId: "s1", teamId: "t1", judgementTypeId: "AC", maxRunTimeSec: 0.4 },
        { submissionId: "s2", teamId: "t2", judgementTypeId: "AC", maxRunTimeSec: 1.42 }, // >= 1.35
        { submissionId: "s3", teamId: "t3", judgementTypeId: "AC", maxRunTimeSec: 1.75 }, // > 1.5
        { submissionId: "s4", teamId: "t4", judgementTypeId: "TLE", maxRunTimeSec: 2.0 }, // NOT flagged when lowering
        { submissionId: "s5", teamId: "t5", judgementTypeId: "AC", maxRunTimeSec: null }, // unknown runtime
        { submissionId: "s6", teamId: "t6", judgementTypeId: "AC", maxRunTimeSec: 0.1, valid: false }, // superseded (DOMjudge)
        { submissionId: "s7", teamId: "t7", judgementTypeId: "AC", maxRunTimeSec: 0.1, current: false }, // superseded (CCS 2026-01)
      ],
      1.5,
      { oldTimeLimitSec: 2.0, marginRatio: 0.1 },
    );

    assert.equal(lowering.totalJudged, 5);
    assert.equal(lowering.safeAcCount, 1);
    assert.deepEqual(lowering.acNearLimit.map((x) => x.submissionId), ["s2"]);
    assert.deepEqual(lowering.acToTle.map((x) => x.submissionId), ["s3"]);
    assert.deepEqual(lowering.unknownRuntimeAc.map((x) => x.submissionId), ["s5"]);
    assert.deepEqual(lowering.tleMayPass, []);

    const raising = analyzeTimeLimitImpact(
      [{ submissionId: "s4", teamId: "t4", judgementTypeId: "TLE", maxRunTimeSec: 2.0 }],
      3.0,
      { oldTimeLimitSec: 2.0 },
    );
    assert.deepEqual(raising.tleMayPass.map((x) => x.submissionId), ["s4"]);

    assert.throws(() => analyzeTimeLimitImpact([], 0), RangeError);
    assert.throws(() => analyzeTimeLimitImpact([], Number.NaN), RangeError);
  });
});

describe("latestJudgementsBySubmission", () => {
  it("ignores superseded valid:false and CCS 2026-01 current:false judgements", () => {
    const map = latestJudgementsBySubmission([
      {
        id: "j1",
        submission_id: "s1",
        judgement_type_id: "AC",
        start_time: "2026-12-11T09:05:00Z",
        end_time: "2026-12-11T09:05:01Z",
        max_run_time: 0.1,
        current: true,
      },
      {
        id: "j2",
        submission_id: "s1",
        judgement_type_id: "WA",
        start_time: "2026-12-11T09:06:00Z",
        end_time: "2026-12-11T09:06:01Z",
        max_run_time: 0.2,
        current: false,
      },
      {
        id: "j3",
        submission_id: "s2",
        judgement_type_id: "TLE",
        start_time: "2026-12-11T09:07:00Z",
        end_time: "2026-12-11T09:07:02Z",
        max_run_time: 2.0,
        valid: false,
      },
    ]);
    assert.equal(map.get("s1")?.verdict, "AC");
    assert.equal(map.has("s2"), false);
  });
});

describe("formatDomjudgeTeamLocation", () => {
  it("joins lab and seat or returns undefined when both are empty", () => {
    assert.deepEqual(formatDomjudgeTeamLocation("Lab 3", "PC-12"), { description: "Lab 3 · PC-12" });
    assert.deepEqual(formatDomjudgeTeamLocation("Lab 3", null), { description: "Lab 3" });
    assert.equal(formatDomjudgeTeamLocation("  ", undefined), undefined);
  });
});

describe("evaluateModelSolutions", () => {
  it("requires at least one solution, flags mismatches and tight AC headroom (>50% of TL)", () => {
    const empty = evaluateModelSolutions([], 2000);
    assert.equal(empty.allPassed, false);

    assert.throws(() => evaluateModelSolutions([], 0), RangeError);

    const check = evaluateModelSolutions(
      [
        { id: "1", name: "main_ac.cpp", expectedVerdict: "AC", actualVerdict: "AC", maxRunTimeMs: 420 },
        { id: "2", name: "slow_ac.cpp", expectedVerdict: "AC", actualVerdict: "AC", maxRunTimeMs: 1350 },
        { id: "3", name: "brute_tle.cpp", expectedVerdict: "TLE", actualVerdict: "TLE", maxRunTimeMs: 2000 },
        { id: "4", name: "broken_tle.cpp", expectedVerdict: "TLE", actualVerdict: "AC", maxRunTimeMs: 900 },
      ],
      2000,
    );

    assert.equal(check.allPassed, false);
    assert.equal(check.hasWarnings, true);
    assert.equal(check.results[0].ok, true);
    assert.equal(check.results[0].tightHeadroom, false);
    assert.equal(check.results[1].ok, true);
    assert.equal(check.results[1].tightHeadroom, true);
    assert.equal(check.results[2].ok, true);
    assert.equal(check.results[3].ok, false);
  });
});

describe("IcpcFanoutCache", () => {
  it("deduplicates concurrent calls, prevents stale writeback on invalidation, and caps size", async () => {
    const clock = 1000;
    const cache = new IcpcFanoutCache({ now: () => clock, maxEntries: 2 });
    let calls = 0;

    const loader = async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 15));
      return { calls, at: clock };
    };

    const [a, b] = await Promise.all([
      cache.getOrLoad("k1", 5000, loader),
      cache.getOrLoad("k1", 5000, loader),
    ]);
    assert.equal(calls, 1);
    assert.deepEqual(a, b);

    // Stale in-flight race: invalidate while request is still in-flight
    let resolveSlow!: (v: string) => void;
    const slowP = cache.getOrLoad("race", 5000, () => new Promise<string>((r) => { resolveSlow = r; }));
    cache.invalidatePrefix("race");
    resolveSlow("stale");
    assert.equal(await slowP, "stale");
    // Next call must NOT see "stale" cached
    const fresh = await cache.getOrLoad("race", 5000, async () => "fresh");
    assert.equal(fresh, "fresh");

    // Bounded size eviction (maxEntries = 2)
    await cache.getOrLoad("m1", 5000, async () => 1);
    await cache.getOrLoad("m2", 5000, async () => 2);
    await cache.getOrLoad("m3", 5000, async () => 3);
    assert.ok(cache.size <= 2);

    // ttlMs <= 0 bypasses cache completely
    let zeroCalls = 0;
    await cache.getOrLoad("z", 0, async () => ++zeroCalls);
    await cache.getOrLoad("z", 0, async () => ++zeroCalls);
    assert.equal(zeroCalls, 2);
  });
});

describe("DomjudgeClient", () => {
  it("sends Basic auth, reads /info for ping, upserts teams with location, caches scoreboard, and caps error bodies", async () => {
    const requests: Array<{ url: string; method: string; auth: string | null }> = [];
    const fakeFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const headers = new Headers(init?.headers);
      requests.push({
        url,
        method: init?.method ?? "GET",
        auth: headers.get("Authorization"),
      });

      if (url.endsWith("/info")) {
        return new Response(
          JSON.stringify({
            version: "2023-06",
            provider: { name: "DOMjudge", version: "9.0.2" },
            domjudge: { apiversion: 4, domjudge_version: "9.0.2" },
          }),
          { status: 200 },
        );
      }
      if (url.includes("/scoreboard")) {
        return new Response(
          JSON.stringify({ time: "2026-12-10T09:00:00Z", contest_time: "0:10:00", rows: [] }),
          { status: 200 },
        );
      }
      if (url.endsWith("/problems") && init?.method === "POST") {
        return new Response(JSON.stringify({ problem_id: "prob-1" }), { status: 200 });
      }
      if (url.endsWith("/teams") && init?.method === "POST") {
        const parsed = JSON.parse(String(init.body ?? "{}")) as {
          id?: string;
          name?: string;
          location?: { description?: string };
        };
        assert.ok(parsed.id && parsed.id.length > 0, "DOMjudge 9.0 requires non-empty team id");
        return new Response(JSON.stringify({ id: parsed.id, name: parsed.name, location: parsed.location }), {
          status: 200,
        });
      }
      return new Response("x".repeat(5000), { status: 404 });
    };

    const client = new DomjudgeClient(
      { baseUrl: "http://pxl-domserver/api/v4/", username: "admin", password: "secret" },
      { fetchFn: fakeFetch },
    );

    const ping = await client.ping();
    assert.equal(ping.ok, true);
    assert.equal(ping.apiVersion, "4");
    assert.equal(ping.domjudgeVersion, "9.0.2");
    assert.equal(ping.ccsVersion, "2023-06");
    assert.equal(requests[0].auth, `Basic ${Buffer.from("admin:secret").toString("base64")}`);

    await Promise.all([
      client.getScoreboardCached("c1", { publicOnly: true, ttlMs: 10_000 }),
      client.getScoreboardCached("c1", { publicOnly: true, ttlMs: 10_000 }),
    ]);
    assert.equal(requests.filter((r) => r.url.includes("/scoreboard")).length, 1);

    const created = await client.upsertTeam("c1", { name: "New Team", location: { description: "Lab 1 · PC-4" } });
    assert.equal(created.id, "new-team");
    assert.deepEqual(created.location, { description: "Lab 1 · PC-4" });
    const updated = await client.upsertTeam("c1", { id: "t-1", name: "Updated Team" });
    assert.equal(updated.id, "t-1");

    const uploaded = await client.uploadProblemZip("c1", new Uint8Array([80, 75, 3, 4]), { filename: "a.zip" });
    assert.equal(uploaded.problem_id, "prob-1");

    await assert.rejects(
      () => client.getContest("missing"),
      (err: unknown) => err instanceof DomjudgeApiError && err.status === 404 && err.body.length <= 2050,
    );

    await assert.rejects(() => client.getContest(".."), RangeError);
  });

  it("builds safe contest.yaml and creates a contest via POST /contests", async () => {
    assert.equal(formatDurationHms(5 * 3600_000), "5:00:00");
    assert.equal(formatDurationHms(30_000), "0:01:00");

    const yaml = buildContestYaml({
      id: "PSUT Winter: 2026!",
      name: 'PSUT "Winter": 2026\nInjected: true',
      startsAt: new Date("2026-12-11T09:00:00.000Z"),
      endsAt: new Date("2026-12-11T14:00:00.000Z"),
      freezeBeforeEndMs: 3600_000,
      penaltyTimeMin: 20,
    });
    assert.match(yaml, /^id: psut-winter-2026$/m);
    assert.match(yaml, /^name: "PSUT \\"Winter\\": 2026 Injected: true"$/m);
    assert.match(yaml, /^start_time: "2026-12-11T09:00:00\+00:00"$/m);
    assert.match(yaml, /^duration: 5:00:00$/m);
    assert.match(yaml, /^scoreboard_freeze_duration: 1:00:00$/m);
    assert.match(yaml, /^penalty_time: 20$/m);

    let capturedYaml = "";
    const client = new DomjudgeClient(
      { baseUrl: "http://domserver/api/v4", username: "admin", password: "pw" },
      {
        fetchFn: async (input, init) => {
          const url = String(input);
          assert.equal(url, "http://domserver/api/v4/contests");
          assert.equal(init?.method, "POST");
          const fd = init?.body as FormData;
          const file = fd.get("yaml") as Blob;
          capturedYaml = await file.text();
          return new Response(JSON.stringify("psut-winter-2026"), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        },
      },
    );

    const createdId = await client.createContest({
      id: "psut-winter-2026",
      name: "PSUT Winter 2026",
      startsAt: new Date("2026-12-11T09:00:00.000Z"),
      endsAt: new Date("2026-12-11T14:00:00.000Z"),
    });
    assert.equal(createdId, "psut-winter-2026");
    assert.match(capturedYaml, /id: psut-winter-2026/);
  });

  it("supports judgehost toggle, contest start/thaw PATCH, problem unlink, languages, and submission inspection", async () => {
    const requests: Array<{ url: string; method: string; contentType: string | null; body: string | null }> = [];
    const client = new DomjudgeClient(
      { baseUrl: "http://domserver/api/v4", username: "admin", password: "pw" },
      {
        fetchFn: async (input, init) => {
          const url = String(input);
          const method = init?.method ?? "GET";
          const headers = new Headers(init?.headers);
          const body = typeof init?.body === "string" ? init.body : null;
          requests.push({ url, method, contentType: headers.get("content-type"), body });

          if (url.endsWith("/judgehosts/pxl-judgehost-1") && method === "PUT") {
            return new Response(JSON.stringify([{ hostname: "pxl-judgehost-1", enabled: false, polltime: 123 }]), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            });
          }
          if (url.endsWith("/contests/c1") && method === "PATCH") {
            return new Response(null, { status: 204 });
          }
          if (url.endsWith("/contests/c1/state")) {
            return new Response(JSON.stringify({ started: "2026-12-11T09:00:00Z", frozen: null, thawed: null }), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            });
          }
          if (url.endsWith("/contests/c1/languages")) {
            return new Response(JSON.stringify([{ id: "cpp", name: "C++", extensions: ["cpp"] }]), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            });
          }
          if (url.endsWith("/contests/c1/problems/p1") && method === "DELETE") {
            return new Response(null, { status: 204 });
          }
          if (url.endsWith("/contests/c1/submissions/s42/source-code")) {
            const b64 = Buffer.from("#include <iostream>\nint main(){}\n", "utf8").toString("base64");
            return new Response(
              JSON.stringify([{ id: "1", submission_id: "s42", filename: "main.cpp", source: b64 }]),
              { status: 200, headers: { "Content-Type": "application/json" } },
            );
          }
          if (url.endsWith("/contests/c1/judgements?submission_id=s42")) {
            return new Response(
              JSON.stringify([
                {
                  id: "j99",
                  submission_id: "s42",
                  judgement_type_id: "WA",
                  start_time: "2026-12-11T09:05:00Z",
                  end_time: "2026-12-11T09:05:01Z",
                  max_run_time: 0.12,
                  valid: true,
                },
              ]),
              { status: 200, headers: { "Content-Type": "application/json" } },
            );
          }
          if (url.endsWith("/contests/c1/runs?judging_id=j99")) {
            return new Response(
              JSON.stringify([
                {
                  id: "r1",
                  judgement_id: "j99",
                  ordinal: 1,
                  judgement_type_id: "AC",
                  time: "2026-12-11T09:05:00Z",
                  contest_time: "0:05:00.000",
                  run_time: 0.015,
                },
                {
                  id: "r2",
                  judgement_id: "j99",
                  ordinal: 2,
                  judgement_type_id: "WA",
                  time: "2026-12-11T09:05:01Z",
                  contest_time: "0:05:01.000",
                  run_time: 0.12,
                },
              ]),
              { status: 200, headers: { "Content-Type": "application/json" } },
            );
          }
          if (url.endsWith("/contests/c1/submissions/s42")) {
            return new Response(
              JSON.stringify({
                id: "s42",
                language_id: "cpp",
                problem_id: "p1",
                team_id: "t1",
                time: "2026-12-11T09:05:00Z",
                contest_time: "0:05:00.000",
              }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            );
          }
          if (url.endsWith("/contests/c1/event-feed?stream=false&strict=true")) {
            return new Response('{"type":"contest","id":null,"data":{"id":"c1"}}\n', {
              status: 200,
              headers: { "Content-Type": "application/x-ndjson" },
            });
          }
          if (url.endsWith("/contests/c1/event-feed?stream=false")) {
            return new Response('{"type":"contest","id":null,"data":{"id":"c1"},"time":"2026-12-11T09:00:00Z"}\n', {
              status: 200,
              headers: { "Content-Type": "application/x-ndjson" },
            });
          }
          return new Response("Not found", { status: 404 });
        },
      },
    );

    const toggled = await client.setJudgehostEnabled("pxl-judgehost-1", false);
    assert.equal(toggled[0].enabled, false);
    assert.equal(requests[0].contentType, "application/x-www-form-urlencoded");
    assert.equal(requests[0].body, "enabled=false");

    await client.updateContestStartTime("c1", "2026-12-11T10:00:00.000Z", { force: true });
    assert.equal(requests[1].method, "PATCH");
    assert.equal(requests[1].contentType, "application/x-www-form-urlencoded");
    const p1 = new URLSearchParams(requests[1].body ?? "");
    assert.equal(p1.get("id"), "c1");
    assert.equal(p1.get("start_time"), "2026-12-11T10:00:00.000Z");
    assert.equal(p1.get("force"), "true");

    await client.thawContestScoreboard("c1", "2026-12-11T14:00:00.000Z", { force: true });
    const p2 = new URLSearchParams(requests[2].body ?? "");
    assert.equal(p2.get("id"), "c1");
    assert.equal(p2.get("scoreboard_thaw_time"), "2026-12-11T14:00:00.000Z");
    assert.equal(p2.get("start_time"), null);

    const state = await client.getContestState("c1");
    assert.equal(state.started, "2026-12-11T09:00:00Z");

    const langs = await client.listLanguages("c1");
    assert.equal(langs[0].id, "cpp");

    await client.unlinkProblem("c1", "p1");

    const sub = await client.getSubmission("c1", "s42");
    assert.equal(sub.id, "s42");
    assert.equal(sub.team_id, "t1");

    const files = await client.getSubmissionSourceCode("c1", "s42");
    assert.equal(files.length, 1);
    assert.equal(files[0].filename, "main.cpp");
    assert.match(files[0].source, /#include <iostream>/);

    const judgs = await client.listJudgementsForSubmission("c1", "s42");
    assert.equal(judgs[0].id, "j99");

    const runs = await client.listRunsForJudgement("c1", "j99");
    assert.equal(runs.length, 2);
    assert.equal(runs[1].judgement_type_id, "WA");

    const strictFeed = await client.getEventFeedSnapshot("c1");
    assert.match(strictFeed, /"type":"contest"/);
    const nonStrictFeed = await client.getEventFeedSnapshot("c1", { strict: false });
    assert.match(nonStrictFeed, /"time":/);
  });
});

describe("DOMjudge config diagnostics", () => {
  it("reports only the missing runtime env vars", () => {
    const prev = {
      url: process.env.DOMJUDGE_API_URL,
      user: process.env.DOMJUDGE_API_USER,
      pass: process.env.DOMJUDGE_API_PASS,
    };
    try {
      delete process.env.DOMJUDGE_API_URL;
      process.env.DOMJUDGE_API_USER = "admin";
      process.env.DOMJUDGE_API_PASS = "   ";

      assert.deepEqual(getMissingDomjudgeEnvVars(), ["DOMJUDGE_API_URL", "DOMJUDGE_API_PASS"]);
      const msg = describeDomjudgeConfigError();
      assert.match(msg, /DOMJUDGE_API_URL, DOMJUDGE_API_PASS/);
      assert.doesNotMatch(msg, /DOMJUDGE_API_USER/);

      process.env.DOMJUDGE_API_URL = "http://domserver/api/v4";
      process.env.DOMJUDGE_API_PASS = "secret";
      assert.deepEqual(getMissingDomjudgeEnvVars(), []);
    } finally {
      if (prev.url === undefined) delete process.env.DOMJUDGE_API_URL;
      else process.env.DOMJUDGE_API_URL = prev.url;
      if (prev.user === undefined) delete process.env.DOMJUDGE_API_USER;
      else process.env.DOMJUDGE_API_USER = prev.user;
      if (prev.pass === undefined) delete process.env.DOMJUDGE_API_PASS;
      else process.env.DOMJUDGE_API_PASS = prev.pass;
    }
  });
});

describe("high-concurrency fanout cache, WeakMap indexing, and GET retries", () => {
  it("softExpirePrefix keeps in-flight singleflight coalescing intact while capping writeback TTL", async () => {
    let clock = 1_000;
    const cache = new IcpcFanoutCache({ now: () => clock });
    let upstreamCalls = 0;
    let resolveFirst!: (v: string) => void;

    const p1 = cache.getOrLoad("c:1:submissions", 3_000, () => {
      upstreamCalls++;
      return new Promise<string>((r) => {
        resolveFirst = r;
      });
    });

    // High-frequency contestant write soft-expires submissions while p1 is still in flight
    cache.softExpirePrefix("c:1:submissions", 500);

    // A concurrent poll MUST coalesce onto p1 instead of firing a parallel overlapping DOMjudge fetch
    const p2 = cache.getOrLoad("c:1:submissions", 3_000, async () => {
      upstreamCalls++;
      return "overlapping-bad";
    });
    assert.equal(upstreamCalls, 1);

    resolveFirst("snap-1");
    assert.deepEqual(await Promise.all([p1, p2]), ["snap-1", "snap-1"]);

    // Within 500ms cap it serves cached; past 500ms it refreshes (even though base TTL was 3000ms)
    clock += 300;
    assert.equal(
      await cache.getOrLoad("c:1:submissions", 3_000, async () => {
        upstreamCalls++;
        return "snap-2";
      }),
      "snap-1",
    );
    assert.equal(upstreamCalls, 1);

    clock += 300;
    assert.equal(
      await cache.getOrLoad("c:1:submissions", 3_000, async () => {
        upstreamCalls++;
        return "snap-2";
      }),
      "snap-2",
    );
    assert.equal(upstreamCalls, 2);
  });

  it("softExpirePrefix with minAgeMs clamps fresh entries instead of deleting immediately on bursts", async () => {
    let clock = 5_000;
    const cache = new IcpcFanoutCache({ now: () => clock });
    let upstreamCalls = 0;

    const first = await cache.getOrLoad("c:9:submissions", 3_000, async () => {
      upstreamCalls++;
      return "burst-1";
    });
    assert.equal(first, "burst-1");
    assert.equal(upstreamCalls, 1);

    // Burst write 400ms later: entry is younger than 1500ms minAgeMs, so it stays cached until cachedAt + 1500ms
    clock += 400;
    cache.softExpirePrefix("c:9:submissions", 1_500, 1_500);
    const duringFloor = await cache.getOrLoad("c:9:submissions", 3_000, async () => {
      upstreamCalls++;
      return "burst-2";
    });
    assert.equal(duringFloor, "burst-1");
    assert.equal(upstreamCalls, 1);

    // After crossing cachedAt + 1500ms, the clamped entry expires and refreshes (earlier than base 3000ms TTL)
    clock += 1_200;
    const afterFloor = await cache.getOrLoad("c:9:submissions", 3_000, async () => {
      upstreamCalls++;
      return "burst-2";
    });
    assert.equal(afterFloor, "burst-2");
    assert.equal(upstreamCalls, 2);

    // When entry age is already >= minAgeMs, softExpirePrefix deletes it immediately
    clock += 1_600;
    cache.softExpirePrefix("c:9:submissions", 1_500, 1_500);
    const immediateRefresh = await cache.getOrLoad("c:9:submissions", 3_000, async () => {
      upstreamCalls++;
      return "burst-3";
    });
    assert.equal(immediateRefresh, "burst-3");
    assert.equal(upstreamCalls, 3);
  });

  it("groupSubmissionsByTeam groups chronologically and memoizes by array reference", () => {
    const subs = [
      { id: "s2", team_id: "t1", problem_id: "p1", language_id: "cpp", time: "2026-12-17T10:05:00Z", contest_time: "0:05:00" },
      { id: "s1", team_id: "t1", problem_id: "p1", language_id: "cpp", time: "2026-12-17T10:01:00Z", contest_time: "0:01:00" },
      { id: "s3", team_id: "t2", problem_id: "p2", language_id: "py", time: "2026-12-17T10:02:00Z", contest_time: "0:02:00" },
    ];
    const g1 = groupSubmissionsByTeam(subs);
    const g2 = groupSubmissionsByTeam(subs);
    assert.equal(g1, g2);
    assert.deepEqual(
      g1.get("t1")?.map((s) => s.id),
      ["s1", "s2"],
    );
    assert.deepEqual(
      g1.get("t2")?.map((s) => s.id),
      ["s3"],
    );
  });

  it("DomjudgeClient retries idempotent GET once on transient 503 but never retries POST or 404", async () => {
    let getCalls = 0;
    let postCalls = 0;
    let notFoundCalls = 0;

    const fakeFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.endsWith("/contests/c1/submissions") && method === "GET") {
        getCalls++;
        if (getCalls === 1) return new Response("overload", { status: 503 });
        return new Response(JSON.stringify([{ id: "s1" }]), { status: 200 });
      }
      if (url.endsWith("/contests/c1/submissions") && method === "POST") {
        postCalls++;
        return new Response("overload", { status: 503 });
      }
      if (url.endsWith("/contests/missing/submissions")) {
        notFoundCalls++;
        return new Response("not found", { status: 404 });
      }
      return new Response("[]", { status: 200 });
    };

    const client = new DomjudgeClient(
      { baseUrl: "http://dj.local/api/v4", username: "u", password: "p" },
      { fetchFn: fakeFetch, getRetries: 1, retryBaseDelayMs: 0 },
    );

    const subs = await client.listSubmissions("c1");
    assert.equal(subs.length, 1);
    assert.equal(getCalls, 2);

    await assert.rejects(
      () =>
        client.submitSolution("c1", {
          problemId: "p1",
          languageId: "cpp",
          code: "int main(){}",
          filename: "main.cpp",
        }),
      (err: unknown) => err instanceof DomjudgeApiError && err.status === 503,
    );
    assert.equal(postCalls, 1);

    await assert.rejects(
      () => client.listSubmissions("missing"),
      (err: unknown) => err instanceof DomjudgeApiError && err.status === 404,
    );
    assert.equal(notFoundCalls, 1);
  });

  it("DomjudgeClient does not retry aborted GET timeouts", async () => {
    let timeoutCalls = 0;
    const fakeFetch: typeof fetch = async (_input, init) => {
      timeoutCalls++;
      return await new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("The operation was aborted.", "AbortError"));
        });
      });
    };

    const client = new DomjudgeClient(
      { baseUrl: "http://dj.local/api/v4", username: "u", password: "p", timeoutMs: 20 },
      { fetchFn: fakeFetch, getRetries: 1, retryBaseDelayMs: 0 },
    );

    await assert.rejects(() => client.listSubmissions("c1"));
    assert.equal(timeoutCalls, 1);
  });

  it("uploads a problem zip directly from disk via openAsBlob without copying into heap", async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "pxl-dj-upload-"));
    const zipPath = path.join(tmpDir, "c1-A.zip");
    try {
      await writeFile(zipPath, new Uint8Array([0x50, 0x4b, 0x05, 0x06]));
      let seenUrl = "";
      let seenProblemField: FormDataEntryValue | null = null;
      let seenZipBytes: number[] = [];

      const fakeFetch: typeof fetch = async (input, init) => {
        seenUrl = String(input);
        const body = init?.body;
        assert.ok(body instanceof FormData);
        seenProblemField = body.get("problem");
        const zipFile = body.get("zip");
        assert.ok(zipFile instanceof Blob);
        seenZipBytes = Array.from(new Uint8Array(await zipFile.arrayBuffer()));
        return new Response(JSON.stringify({ problem_id: "c1-A" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      };

      const client = new DomjudgeClient(
        { baseUrl: "http://dj.local/api/v4", username: "admin", password: "pw" },
        { fetchFn: fakeFetch },
      );
      const res = await client.uploadProblemZipFile("c1", zipPath, {
        problemId: "c1-A",
        filename: "c1-A.zip",
      });
      assert.equal(res.problem_id, "c1-A");
      assert.equal(seenUrl, "http://dj.local/api/v4/contests/c1/problems");
      assert.equal(seenProblemField, "c1-A");
      assert.deepEqual(seenZipBytes, [0x50, 0x4b, 0x05, 0x06]);

      // External AbortSignal cancels an in-flight uploadProblemZipFile request.
      const ac = new AbortController();
      const abortClient = new DomjudgeClient(
        { baseUrl: "http://dj.local/api/v4", username: "admin", password: "pw", timeoutMs: 30_000 },
        {
          fetchFn: async (_input, init) =>
            await new Promise<Response>((_resolve, reject) => {
              if (init?.signal?.aborted) {
                reject(new DOMException("Aborted", "AbortError"));
                return;
              }
              init?.signal?.addEventListener("abort", () => {
                reject(new DOMException("Aborted", "AbortError"));
              });
            }),
        },
      );
      setTimeout(() => ac.abort(), 15);
      await assert.rejects(
        () => abortClient.uploadProblemZipFile("c1", zipPath, { signal: ac.signal }),
        (err: unknown) => err instanceof DOMException && err.name === "AbortError",
      );
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});
