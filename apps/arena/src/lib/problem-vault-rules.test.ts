import assert from "node:assert/strict";
import { test } from "node:test";
import {
  defaultJudgingModeForSource,
  judgingModeBadge,
  MAX_VAULT_TOPICS,
  normalizeExternalProblemUrl,
  normalizeVaultDifficulty,
  normalizeVaultSourceKind,
  normalizeVaultTopics,
  parseVaultOrTournamentProblemLink,
  vaultDifficultyBadge,
} from "./problem-vault-rules";

test("normalizers and judging mode defaults behave safely", () => {
  assert.equal(normalizeVaultDifficulty("HARD"), "hard");
  assert.equal(normalizeVaultDifficulty("bad", "easy"), "easy");
  assert.equal(normalizeVaultSourceKind("polygon"), "polygon");
  assert.equal(normalizeVaultSourceKind("other", "link"), "link");
  assert.equal(defaultJudgingModeForSource("polygon"), "native");
  assert.equal(defaultJudgingModeForSource("codeforces"), "cf_poll");
  assert.equal(defaultJudgingModeForSource("link"), "manual");
  assert.equal(judgingModeBadge("native").label, "Native Worker");
  assert.equal(vaultDifficultyBadge("easy").label, "Easy");
});

test("normalizeVaultTopics deduplicates, lowercases, and caps topic count", () => {
  assert.deepEqual(normalizeVaultTopics("DP, Graphs, dp,  Greedy ; trees"), ["dp", "graphs", "greedy", "trees"]);
  const many = Array.from({ length: 20 }, (_, i) => `tag-${i}`);
  assert.equal(normalizeVaultTopics(many).length, MAX_VAULT_TOPICS);
});

test("normalizeExternalProblemUrl accepts public http/https and rejects unsafe protocols, credentials, or private/IPv6 hosts", () => {
  const ok = normalizeExternalProblemUrl("https://cses.fi/problemset/task/1068");
  assert.ok(ok);
  assert.equal(ok.host, "cses.fi");
  assert.equal(normalizeExternalProblemUrl("javascript:alert(1)"), null);
  assert.equal(normalizeExternalProblemUrl("http://localhost:3000/secret"), null);
  assert.equal(normalizeExternalProblemUrl("http://127.0.0.1/admin"), null);
  assert.equal(normalizeExternalProblemUrl("http://192.168.1.5/internal"), null);
  assert.equal(normalizeExternalProblemUrl("http://169.254.169.254/latest/meta-data"), null);
  assert.equal(normalizeExternalProblemUrl("http://100.64.0.1/cgnat"), null);
  assert.equal(normalizeExternalProblemUrl("http://[::1]/loopback"), null);
  assert.equal(normalizeExternalProblemUrl("http://[fc00::1]/ula"), null);
  assert.equal(normalizeExternalProblemUrl("http://[fe80::1]/linklocal"), null);
  assert.equal(normalizeExternalProblemUrl("http://[::ffff:127.0.0.1]/mapped"), null);
  assert.equal(normalizeExternalProblemUrl("https://user:pass@cses.fi/problemset/task/1068"), null);
});

test("parseVaultOrTournamentProblemLink classifies Codeforces vs external links, handles malformed escapes, and produces unique keys", () => {
  const cf = parseVaultOrTournamentProblemLink("1950C");
  assert.ok(cf);
  assert.equal(cf.kind, "codeforces");
  assert.equal(cf.judgingMode, "cf_poll");
  assert.equal(cf.problemKey, "1950-C");

  const atcoder = parseVaultOrTournamentProblemLink("https://atcoder.jp/contests/abc350/tasks/abc350_c");
  assert.ok(atcoder);
  assert.equal(atcoder.kind, "link");
  assert.equal(atcoder.judgingMode, "manual");
  assert.equal(atcoder.contestId, 0);

  const malformed = parseVaultOrTournamentProblemLink("https://example.org/problems/%E0%A4%A");
  assert.ok(malformed);
  assert.equal(malformed.kind, "link");

  const longA = parseVaultOrTournamentProblemLink(
    "https://example.org/contests/very-long-contest-slug-2026-division-one/problems/alpha-query-hard-version",
  );
  const longB = parseVaultOrTournamentProblemLink(
    "https://example.org/contests/very-long-contest-slug-2026-division-one/problems/alpha-query-hard-version-2",
  );
  assert.ok(longA && longB);
  assert.notEqual(longA.problemKey, longB.problemKey);
  assert.ok(longA.problemKey.length <= 64);
  assert.ok(longB.problemKey.length <= 64);
});
