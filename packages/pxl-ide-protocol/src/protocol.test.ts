import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  CLOUD_PUT_BUDGET_BYTES,
  DEFAULT_IDE_CONTEST_RESTRICTIONS,
  IDE_CONTEST_EVENT_TYPES,
  IDE_RESTRICTION_OPTIONS,
  IDE_REVISION_REASONS,
  IDE_SNAPSHOT_REASONS,
  IDE_WORKSPACE_LIMITS,
  isIdeRevisionReason,
  MAX_CLOUD_FILES,
  mergeIdeRestrictions,
  NO_IDE_RESTRICTIONS,
  normalizeFolderPath,
  normalizeIdeRestrictions,
} from "./index";

test("normalizeIdeRestrictions preserves Arena contest defaults and explicit booleans", () => {
  assert.deepEqual(normalizeIdeRestrictions(undefined), DEFAULT_IDE_CONTEST_RESTRICTIONS);
  assert.deepEqual(normalizeIdeRestrictions(null), DEFAULT_IDE_CONTEST_RESTRICTIONS);
  assert.deepEqual(
    normalizeIdeRestrictions({ disableShare: false, disableExternalPaste: true, disablePresent: true }),
    {
      disableShare: false,
      disableUpload: true,
      disableDownload: false,
      disableTemplates: false,
      disableExternalPaste: true,
      disablePresent: true,
    },
  );
});

test("mergeIdeRestrictions combines zero or more restriction sets with logical OR", () => {
  assert.deepEqual(mergeIdeRestrictions(), NO_IDE_RESTRICTIONS);
  assert.deepEqual(mergeIdeRestrictions(null, undefined), NO_IDE_RESTRICTIONS);
  assert.deepEqual(
    mergeIdeRestrictions(
      { disableShare: true, disableUpload: false },
      { disableDownload: true, disableTemplates: true },
      { disableExternalPaste: true, disablePresent: false },
    ),
    {
      disableShare: true,
      disableUpload: false,
      disableDownload: true,
      disableTemplates: true,
      disableExternalPaste: true,
      disablePresent: false,
    },
  );
});

test("IDE restriction options and enum tuples are complete and duplicate-free", () => {
  const keys = IDE_RESTRICTION_OPTIONS.map((o) => o.key).sort();
  const expected = Object.keys(NO_IDE_RESTRICTIONS).sort();
  assert.deepEqual(keys, expected);
  assert.equal(new Set(IDE_CONTEST_EVENT_TYPES).size, IDE_CONTEST_EVENT_TYPES.length);
  assert.equal(new Set(IDE_SNAPSHOT_REASONS).size, IDE_SNAPSHOT_REASONS.length);
  assert.equal(new Set(IDE_REVISION_REASONS).size, IDE_REVISION_REASONS.length);
  for (const r of IDE_REVISION_REASONS) assert.equal(isIdeRevisionReason(r), true);
  assert.equal(isIdeRevisionReason("unknown"), false);
  assert.equal(isIdeRevisionReason("toString"), false);
});

test("normalizeFolderPath cleans slashes, dot segments, and depth limits consistently", () => {
  assert.equal(normalizeFolderPath(" /dp//trees/ "), "dp/trees");
  assert.equal(normalizeFolderPath("a\\b\\..\\c/d/e/f"), "a/b/c/d");
  assert.equal(normalizeFolderPath("..."), undefined);
  assert.equal(normalizeFolderPath(""), undefined);
  assert.equal(normalizeFolderPath(null), undefined);
  assert.equal(normalizeFolderPath(123), undefined);
});

test("cloud workspace budget invariants stay aligned with server limits", () => {
  assert.equal(MAX_CLOUD_FILES, IDE_WORKSPACE_LIMITS.maxFiles);
  assert.ok(CLOUD_PUT_BUDGET_BYTES < IDE_WORKSPACE_LIMITS.maxTotalBytes);
});

test("@pxl/ide-protocol maintains zero-dependency, sideEffects-free purity", () => {
  const pkgDir = path.resolve(import.meta.dirname, "..");
  const pkgJson = JSON.parse(readFileSync(path.join(pkgDir, "package.json"), "utf8")) as {
    sideEffects?: boolean;
    dependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
  };
  assert.equal(pkgJson.sideEffects, false);
  assert.equal(pkgJson.dependencies, undefined);
  assert.equal(pkgJson.peerDependencies, undefined);

  const srcDir = import.meta.dirname;
  const runtimeFiles = readdirSync(srcDir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
  assert.ok(runtimeFiles.length >= 4);
  for (const file of runtimeFiles) {
    const content = readFileSync(path.join(srcDir, file), "utf8");
    const imports = [...content.matchAll(/^\s*(?:import|export)\s+(?:type\s+)?[\s\S]*?\s+from\s+["']([^"']+)["']/gm)].map(
      (m) => m[1],
    );
    for (const spec of imports) {
      assert.ok(spec.startsWith("./"), `${file} must only import local relative modules, found "${spec}"`);
    }
    const codeOnly = content.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, "");
  assert.equal(
      /\b(localStorage|sessionStorage|window|document|process|Buffer)\b/.test(codeOnly),
      false,
      `${file} must stay runtime-agnostic`,
    );
  }
});

import {
  analyticsProblemKey,
  buildArenaIdeLaunchPath,
  buildIdeProblemHashParams,
  IDE_PROBLEM_SOURCES,
  ideProblemFilename,
  isPrivateCodeforcesContestId,
  normalizeIdeProblemContext,
  parseIdeProblemHashParams,
  sanitizeIdeProblemUrl,
} from "./problem";

test("problem handoff context round-trips through launch query and hash params cleanly", () => {
  const ctx = normalizeIdeProblemContext({
    source: "gitgud",
    key: "1950C",
    label: "Clock Conversion",
    url: "https://codeforces.com/problemset/problem/1950/C",
  });
  assert.ok(ctx);
  assert.equal(ctx.source, "gitgud");
  assert.equal(ctx.key, "1950C");
  assert.equal(ideProblemFilename(ctx), "1950C");
  assert.equal(analyticsProblemKey(ctx), "1950C");

  const launchPath = buildArenaIdeLaunchPath(ctx);
  assert.ok(launchPath.startsWith("/api/ide/launch?"));
  assert.ok(launchPath.includes("from=gitgud"));
  assert.ok(launchPath.includes("problem=1950C"));

  const hash = `#arena-auth=tok123&${buildIdeProblemHashParams(ctx).join("&")}&arena=default`;
  const parsed = parseIdeProblemHashParams(hash);
  assert.deepEqual(parsed, ctx);
});

test("problem handoff redacts private problems and rejects unsafe or unknown URLs", () => {
  assert.equal(isPrivateCodeforcesContestId(100000), true);
  assert.equal(isPrivateCodeforcesContestId(1950), false);
  assert.equal(sanitizeIdeProblemUrl("javascript:alert(1)"), undefined);
  assert.equal(sanitizeIdeProblemUrl("https://evil.example.com/p/1"), undefined);
  assert.equal(sanitizeIdeProblemUrl("http://127.0.0.1:8080/internal"), undefined);
  assert.equal(
    sanitizeIdeProblemUrl("http://127.0.0.1:3100/p", { allowLocalhost: true }),
    "http://127.0.0.1:3100/p",
  );
  assert.equal(sanitizeIdeProblemUrl("https://user:pass@codeforces.com/problemset/problem/1/A"), undefined);
  assert.equal(
    sanitizeIdeProblemUrl("https://codeforces.com/problemset/problem/1/A"),
    "https://codeforces.com/problemset/problem/1/A",
  );

  // Auto-inferred privacy for coach source, CF gym/group contest IDs >= 100000, and /group/ URLs
  const autoCoach = normalizeIdeProblemContext({
    source: "coach",
    key: "coach-42",
    label: "Secret Sheet #3",
    url: "https://codeforces.com/group/abc/contest/105000/problem/A",
  });
  assert.ok(autoCoach);
  assert.equal(autoCoach.isPrivate, true);
  assert.equal(analyticsProblemKey(autoCoach), "private");
  assert.equal(parseIdeProblemHashParams(`#${buildIdeProblemHashParams(autoCoach).join("&")}`)?.isPrivate, true);
  const privLaunch = buildArenaIdeLaunchPath(autoCoach);
  assert.equal(privLaunch.includes("Secret"), false);
  assert.equal(privLaunch.includes("group"), false);
  assert.equal(privLaunch.includes("private=1"), true);

  const autoGym = normalizeIdeProblemContext({ source: "training", key: "104500A" });
  assert.equal(autoGym?.isPrivate, true);
  assert.equal(analyticsProblemKey(autoGym), "private");

  assert.equal(normalizeIdeProblemContext({ source: "invalid", key: "1950C" }), null);
  assert.equal(normalizeIdeProblemContext({ source: "gitgud", key: "   " }), null);
  assert.equal(new Set(IDE_PROBLEM_SOURCES).size, IDE_PROBLEM_SOURCES.length);
});

test("canonicalCfProblemKey and ideRunAttributionFromContext normalize keys and protect private slugs", async () => {
  const { canonicalCfProblemKey, ideRunAttributionFromContext, isCanonicalCfProblemKey } = await import("./index");
  assert.equal(canonicalCfProblemKey("1950C"), "1950-C");
  assert.equal(canonicalCfProblemKey("1950-c"), "1950-C");
  assert.equal(canonicalCfProblemKey("104500A1"), "104500-A1");
  assert.equal(canonicalCfProblemKey("104500_b2"), "104500-B2");
  assert.equal(canonicalCfProblemKey("   "), null);
  assert.equal(isCanonicalCfProblemKey("1950-C"), true);
  assert.equal(isCanonicalCfProblemKey("104500-A1"), true);
  assert.equal(isCanonicalCfProblemKey("secret-slug"), false);

  assert.deepEqual(
    ideRunAttributionFromContext({ source: "hiit", key: "1950C" }),
    { problemSource: "hiit", problemKey: "1950-C" },
  );
  assert.deepEqual(
    ideRunAttributionFromContext({ source: "hiit", key: "104500A", isPrivate: true }),
    { problemSource: "hiit", problemKey: "104500-A" },
  );
  // Coach or private non-CF problem titles/slugs are never attached to code_runs.
  assert.deepEqual(
    ideRunAttributionFromContext({ source: "coach", key: "secret-drill-1", isPrivate: true }),
    { problemSource: "coach" },
  );
  assert.deepEqual(
    ideRunAttributionFromContext({ source: "hiit", key: "private-internal-slug", isPrivate: true }),
    { problemSource: "hiit" },
  );
  assert.deepEqual(ideRunAttributionFromContext(null), {});
});
