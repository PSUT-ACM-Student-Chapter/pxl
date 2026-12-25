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
