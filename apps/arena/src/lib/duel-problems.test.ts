import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createBoundedRateLimiter,
  duelProblemHref,
  formatDuelProblemBadge,
  formatPriorAttemptError,
  hasProblemAttemptInSubmissions,
  parseDuelProblemInput,
  redactDuelProblemForViewer,
  shouldUseContestStatusPolling,
} from "./duel-problems";

describe("duel-problems", () => {
  it("parses CF problem IDs, problemset/contest URLs, public Gyms, and private CF Groups", () => {
    const short = parseDuelProblemInput("1950c");
    assert.deepEqual(short, {
      problemKey: "1950-C",
      contestId: 1950,
      problemIndex: "C",
      problemUrl: "https://codeforces.com/problemset/problem/1950/C",
      groupCode: null,
      isGym: false,
    });

    // Preserves /contest/ URL for unrated/recent rounds not yet in /problemset/
    const contestUrl = parseDuelProblemInput("https://codeforces.com/contest/2050/problem/B?locale=en");
    assert.equal(contestUrl?.problemKey, "2050-B");
    assert.equal(contestUrl?.isGym, false);
    assert.equal(contestUrl?.problemUrl, "https://codeforces.com/contest/2050/problem/B");
    assert.equal(contestUrl?.explicitContestUrl, true);

    const gymUrl = parseDuelProblemInput("https://codeforces.com/gym/104114/problem/K");
    assert.equal(gymUrl?.problemKey, "104114-K");
    assert.equal(gymUrl?.isGym, true);
    assert.equal(gymUrl?.problemUrl, "https://codeforces.com/gym/104114/problem/K");

    const groupUrl = parseDuelProblemInput("https://codeforces.com/group/abcXYZ123/contest/512345/problem/D1");
    assert.equal(groupUrl?.problemKey, "512345-D1");
    assert.equal(groupUrl?.groupCode, "abcXYZ123");
    assert.equal(groupUrl?.isGym, true);

    // Rejects spoofed /group/ URLs targeting standard contest IDs (< 100000)
    assert.equal(parseDuelProblemInput("https://codeforces.com/group/fake/contest/1950/problem/A"), null);

    assert.equal(parseDuelProblemInput(""), null);
    assert.equal(parseDuelProblemInput("0-A"), null);
    assert.equal(parseDuelProblemInput("not-a-problem"), null);
    assert.equal(parseDuelProblemInput("https://evil.example/problem/1/A"), null);
  });

  it("formats problem badges for rated, unrated, public Gym, and private Group problems", () => {
    assert.deepEqual(formatDuelProblemBadge({ key: "1950-C", rating: 800 }), {
      code: "1950C",
      label: "800",
      isGym: false,
      isGroup: false,
    });
    assert.deepEqual(formatDuelProblemBadge({ key: "2100-A", rating: null }), {
      code: "2100A",
      label: "Unrated",
      isGym: false,
      isGroup: false,
    });
    assert.deepEqual(
      formatDuelProblemBadge({ key: "104114-K", rating: null, url: "https://codeforces.com/gym/104114/problem/K" }),
      {
        code: "104114K",
        label: "Gym",
        isGym: true,
        isGroup: false,
      },
    );
    assert.deepEqual(
      formatDuelProblemBadge({
        key: "512345-D",
        rating: null,
        url: "https://codeforces.com/group/myGrp/contest/512345/problem/D",
      }),
      {
        code: "512345D",
        label: "Group",
        isGym: false,
        isGroup: true,
      },
    );
  });

  it("chooses contest.status polling for public Gyms and private Groups and user.status for standard contests", () => {
    assert.equal(shouldUseContestStatusPolling("1950-C", null), false);
    assert.equal(shouldUseContestStatusPolling("104114-K", null), true);
    assert.equal(shouldUseContestStatusPolling("512345-A", "https://codeforces.com/group/g1/contest/512345/problem/A"), true);
    assert.equal(shouldUseContestStatusPolling("100100-B", "https://codeforces.com/gym/100100/problem/B"), true);
  });

  it("strictly validates duelProblemHref and matches submissions case-insensitively", () => {
    const subs = [
      { contestId: 104114, problem: { contestId: 104114, index: "k" } },
      { contestId: 1950, problem: { contestId: 1950, index: "A" } },
    ];
    assert.equal(hasProblemAttemptInSubmissions(subs, 104114, "K"), true);
    assert.equal(hasProblemAttemptInSubmissions(subs, 104114, "A"), false);
    assert.equal(duelProblemHref("104114-K"), "https://codeforces.com/gym/104114/problem/K");
    assert.equal(duelProblemHref("1950-C"), "https://codeforces.com/problemset/problem/1950/C");
    assert.equal(
      duelProblemHref("1950-C", "https://codeforces.com/profile/evil"),
      "https://codeforces.com/problemset/problem/1950/C",
    );
    assert.equal(
      duelProblemHref("1950-C", "javascript:alert(1)"),
      "https://codeforces.com/problemset/problem/1950/C",
    );
    assert.equal(duelProblemHref("bad-key"), "https://codeforces.com/problemset");
  });

  it("redacts private CF Group URL, key, and problem title from non-participants", () => {
    const priv = {
      key: "512345-A",
      name: "Secret Club Mashup Problem",
      rating: null,
      url: "https://codeforces.com/group/secretCode/contest/512345/problem/A",
    };
    const forSpectator = redactDuelProblemForViewer(priv, false);
    assert.equal(forSpectator.key, "");
    assert.equal(forSpectator.url, null);
    assert.equal(forSpectator.name, "Private Group Problem");
    assert.equal(forSpectator.privateGroup, true);
    assert.deepEqual(formatDuelProblemBadge(forSpectator), {
      code: "GROUP",
      label: "Group",
      isGym: false,
      isGroup: true,
    });

    const forPlayer = redactDuelProblemForViewer(priv, true);
    assert.equal(forPlayer.key, "512345-A");
    assert.equal(forPlayer.url, priv.url);
    assert.equal(forPlayer.name, priv.name);
  });

  it("enforces bounded per-user sliding-window rate limits", () => {
    const allow = createBoundedRateLimiter({ maxPerWindow: 2, windowMs: 1000, maxTracked: 2 });
    assert.equal(allow("u1", 100), true);
    assert.equal(allow("u1", 200), true);
    assert.equal(allow("u1", 300), false);
    assert.equal(allow("u1", 1200), true);
    assert.equal(allow("u2", 1200), true);
    assert.equal(allow("u3", 1200), true); // evicts oldest key without growing unboundedly
  });

  it("formats clear prior-attempt error messages identifying who attempted the problem", () => {
    assert.match(formatPriorAttemptError([{ handle: "alice", isViewer: true }]), /You \(@alice\) have already attempted/);
    assert.match(formatPriorAttemptError([{ handle: "bob" }]), /@bob has already attempted/);
    assert.match(
      formatPriorAttemptError([
        { handle: "alice", isViewer: true },
        { handle: "bob" },
      ]),
      /Both you \(@alice\) and @bob have already attempted/,
    );
  });
});
