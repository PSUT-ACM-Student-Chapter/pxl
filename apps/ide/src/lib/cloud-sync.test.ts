import assert from "node:assert/strict";
import { test } from "node:test";
import { gunzipSync } from "node:zlib";
import { TEMPLATES } from "./ide";
import {
  buildEncodedJsonBody,
  computeWorkspacePatch,
  indexSyncedWorkspace,
  isDefaultBlankWorkspace,
  mergeWorkspaces,
  pruneWorkspaceToBudget,
} from "./cloud-sync";
import {
  applyLineDelta,
  AUTO_SNAPSHOT_INTERVAL_MS,
  compactHistory,
  computeLineDelta,
  materializeHistory,
  MAX_REVISIONS_PER_FILE,
  mergeHistories,
  recordRevision,
  shouldAutoSnapshot,
  type IdeFile,
} from "./workspace";

const blankFile: IdeFile = {
  id: "local-1",
  name: "main",
  language: "cpp",
  code: TEMPLATES.cpp,
  input: "",
  expected: "",
};

const cloudFile: IdeFile = {
  id: "cloud-1",
  name: "dp.cpp",
  language: "cpp",
  code: "// dp solution",
  input: "5",
  expected: "10",
  folder: "dp",
  updatedAt: 2000,
};

test("isDefaultBlankWorkspace detects untouched initial starter workspace", () => {
  assert.equal(isDefaultBlankWorkspace([blankFile], [], []), true);
  assert.equal(isDefaultBlankWorkspace([{ ...blankFile, name: "main.cpp" }], [], []), true);
  assert.equal(isDefaultBlankWorkspace([{ ...blankFile, code: "// edited" }], [], []), false);
  assert.equal(isDefaultBlankWorkspace([blankFile], ["graphs"], []), false);
  assert.equal(
    isDefaultBlankWorkspace([{ ...blankFile, history: [{ id: "r1", at: 100, code: "// old", language: "cpp" }] }], [], []),
    false,
  );
});

test("mergeWorkspaces pulls cloud files cleanly onto a blank second device", () => {
  const merged = mergeWorkspaces(
    { files: [blankFile], folders: [], templates: [] },
    { files: [cloudFile], folders: ["dp"], templates: [], version: 2 },
  );
  assert.deepEqual(merged.files, [cloudFile]);
  assert.deepEqual(merged.folders, ["dp"]);
  assert.equal(merged.needsUpload, false);
  assert.equal(merged.conflictCount, 0);
});

test("mergeWorkspaces preserves local-only work on first sign-in and schedules upload", () => {
  const localWork: IdeFile = { id: "local-2", name: "trees.cpp", language: "cpp", code: "// local", input: "", expected: "" };
  const merged = mergeWorkspaces(
    { files: [localWork], folders: ["trees"], templates: [] },
    { files: [cloudFile], folders: ["dp"], templates: [], version: 2 },
  );
  assert.deepEqual(
    merged.files.map((f) => f.id),
    ["cloud-1", "local-2"],
  );
  assert.deepEqual(merged.folders, ["dp", "trees"]);
  assert.equal(merged.needsUpload, true);
  assert.equal(merged.conflictCount, 0);
});

test("mergeWorkspaces uploads local files when cloud workspace is empty", () => {
  const localWork: IdeFile = { id: "local-2", name: "trees.cpp", language: "cpp", code: "// local", input: "", expected: "" };
  const merged = mergeWorkspaces({ files: [localWork], folders: [], templates: [] }, null);
  assert.deepEqual(merged.files, [localWork]);
  assert.equal(merged.needsUpload, true);
  assert.equal(merged.conflictCount, 0);
});

test("mergeWorkspaces keeps newer local edits and preserves older cloud code as a conflict revision", () => {
  const localNewer: IdeFile = {
    id: "local-dup",
    name: "dp.cpp",
    language: "cpp",
    code: "// newer local dp",
    input: "5",
    expected: "10",
    folder: "dp",
    updatedAt: 5000,
  };
  const merged = mergeWorkspaces(
    { files: [localNewer], folders: ["dp"], templates: [] },
    { files: [cloudFile], folders: ["dp"], templates: [], version: 2 },
    6000,
  );
  assert.equal(merged.files.length, 1);
  assert.equal(merged.files[0].id, "cloud-1");
  assert.equal(merged.files[0].code, "// newer local dp");
  assert.equal(merged.files[0].history?.length, 1);
  assert.equal(merged.files[0].history?.[0].code, "// dp solution");
  assert.equal(merged.files[0].history?.[0].reason, "conflict");
  assert.equal(merged.conflictCount, 1);
  assert.equal(merged.needsUpload, true);
});

test("mergeWorkspaces keeps newer cloud edits and preserves older local code as a conflict revision", () => {
  const localOlder: IdeFile = {
    id: "cloud-1",
    name: "dp.cpp",
    language: "cpp",
    code: "// older local dp",
    input: "5",
    expected: "10",
    folder: "dp",
    updatedAt: 1000,
  };
  const merged = mergeWorkspaces(
    { files: [localOlder], folders: ["dp"], templates: [] },
    { files: [cloudFile], folders: ["dp"], templates: [], version: 2 },
    6000,
  );
  assert.equal(merged.files.length, 1);
  assert.equal(merged.files[0].code, "// dp solution");
  assert.equal(merged.files[0].history?.length, 1);
  assert.equal(merged.files[0].history?.[0].code, "// older local dp");
  assert.equal(merged.files[0].history?.[0].reason, "conflict");
  assert.equal(merged.conflictCount, 1);
  assert.equal(merged.needsUpload, true);
});

test("mergeWorkspaces lets real local code beat an untouched cloud starter without creating a conflict", () => {
  const cloudStarter: IdeFile = { id: "c-main", name: "main", language: "cpp", code: TEMPLATES.cpp, input: "", expected: "", updatedAt: 9000 };
  const localReal: IdeFile = { id: "l-main", name: "main", language: "cpp", code: "// solved", input: "", expected: "", updatedAt: 1000 };
  const merged = mergeWorkspaces(
    { files: [localReal], folders: [], templates: [] },
    { files: [cloudStarter], folders: [], templates: [], version: 1 },
    10_000,
  );
  assert.equal(merged.files[0].code, "// solved");
  assert.equal(merged.conflictCount, 0);
  assert.equal(merged.needsUpload, true);
});

test("recordRevision, shouldAutoSnapshot, and mergeHistories deduplicate and cap revisions", () => {
  let f: IdeFile = { id: "f1", name: "main", language: "cpp", code: "// v1", input: "", expected: "" };
  assert.equal(shouldAutoSnapshot(f, 1000), true);
  f = recordRevision(f, "auto", 1000, "r1");
  assert.equal(f.history?.length, 1);
  // Same code does not duplicate.
  assert.equal(recordRevision(f, "run", 2000, "r2").history?.length, 1);
  assert.equal(shouldAutoSnapshot(f, 2000), false);

  // Changed code before interval does not trigger auto snapshot, after interval does.
  f = { ...f, code: "// v2" };
  assert.equal(shouldAutoSnapshot(f, 1000 + AUTO_SNAPSHOT_INTERVAL_MS - 1), false);
  assert.equal(shouldAutoSnapshot(f, 1000 + AUTO_SNAPSHOT_INTERVAL_MS), true);

  const manyA = Array.from({ length: 12 }, (_, i) => ({ id: `a${i}`, at: 10_000 + i * 100, code: `// a${i}`, language: "cpp" as const }));
  const manyB = Array.from({ length: 12 }, (_, i) => ({ id: `b${i}`, at: 10_050 + i * 100, code: `// b${i}`, language: "cpp" as const }));
  const merged = mergeHistories(manyA, manyB);
  assert.equal(merged?.length, MAX_REVISIONS_PER_FILE);
  assert.equal(merged?.[0].at, 11_150);
});

test("pruneWorkspaceToBudget trims oldest history snapshots while preserving active file code", () => {
  const f: IdeFile = {
    id: "f1",
    name: "main",
    language: "cpp",
    code: "// active code",
    input: "",
    expected: "",
    history: [
      { id: "newest", at: 3000, code: "n".repeat(400), language: "cpp", reason: "run" },
      { id: "middle", at: 2000, code: "m".repeat(400), language: "cpp", reason: "auto" },
      { id: "oldest", at: 1000, code: "o".repeat(400), language: "cpp", reason: "auto" },
    ],
  };
  const pruned = pruneWorkspaceToBudget({ files: [f], folders: [], templates: [], trash: [] }, 700);
  assert.equal(pruned.files[0].code, "// active code");
  assert.equal(pruned.files[0].history?.length, 1);
  assert.equal(pruned.files[0].history?.[0].id, "newest");
});

test("mergeWorkspaces syncs per-file timers, merges trash, and does not resurrect files deleted in cloud", () => {
  const now = 1_700_000_000_000;
  const localFile: IdeFile = { ...cloudFile, timer: { ms: 60_000, since: null } };
  const deletedOnOtherDevice: IdeFile = { id: "del-cloud", name: "gone.cpp", language: "cpp", code: "// gone", input: "", expected: "", updatedAt: now - 5000 };
  const cloudWithSmallerTimer: IdeFile = { ...cloudFile, timer: { ms: 10_000, since: null } };
  const merged = mergeWorkspaces(
    {
      files: [localFile, deletedOnOtherDevice],
      folders: ["dp"],
      templates: [],
      trash: [
        { kind: "file", id: "del-local", name: "old.cpp", language: "cpp", code: "// del", input: "", expected: "", deletedAt: now - 5000 },
        { kind: "file", id: "cloud-1", name: "dp.cpp", language: "cpp", code: "// stale", input: "", expected: "", deletedAt: now - 1000 },
      ],
    },
    {
      files: [cloudWithSmallerTimer],
      folders: ["dp"],
      templates: [],
      trash: [{ kind: "file", id: "del-cloud", name: "gone.cpp", language: "cpp", code: "// gone", input: "", expected: "", deletedAt: now - 2000 }],
      version: 3,
    },
    now,
  );
  assert.equal(merged.files.length, 1);
  assert.equal(merged.files[0].id, "cloud-1");
  assert.deepEqual(merged.files[0].timer, { ms: 60_000, since: null });
  assert.deepEqual(
    merged.trash.map((t) => t.id),
    ["del-cloud", "del-local"],
  );
  assert.equal(merged.needsUpload, true);
});

test("exportWorkspaceBackup and parseWorkspaceBackup round-trip files, folders, templates, timers, and trash", async () => {
  const { exportWorkspaceBackup, parseWorkspaceBackup } = await import("./workspace");
  const now = 1_700_000_000_000;
  const raw = exportWorkspaceBackup(
    {
      files: [{ ...cloudFile, timer: { ms: 90_000, since: null } }],
      folders: ["dp"],
      templates: [{ id: "t1", name: "Fast", language: "cpp", code: "// fast", isDefault: true }],
      trash: [{ kind: "file", id: "tr1", name: "old", language: "cpp", code: "// old", input: "", expected: "", deletedAt: now - 1000 }],
    },
    now,
  );
  const parsed = parseWorkspaceBackup(raw, now);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.data.files.length, 1);
  assert.deepEqual(parsed.data.files[0].timer, { ms: 90_000, since: null });
  assert.deepEqual(parsed.data.folders, ["dp"]);
  assert.equal(parsed.data.templates.length, 1);
  assert.equal(parsed.data.trash.length, 1);

  assert.equal(parseWorkspaceBackup("not json").ok, false);
  assert.equal(parseWorkspaceBackup("{}").ok, false);
});

test("mergeWorkspaces syncs trash across devices and does not resurrect restored items", () => {
  const now = 1_750_000_000_000;
  const localTrash = [
    { kind: "file" as const, ...cloudFile, deletedAt: now - 4000 }, // already active in cloud -> should not resurrect into trash
    { kind: "template" as const, id: "tpl-local", name: "DSU", language: "cpp" as const, code: "// dsu", deletedAt: now - 2000 },
  ];
  const cloudTrash = [
    { kind: "room" as const, id: "room-1", title: "Practice", files: [], deletedAt: now - 1000 },
  ];

  // Blank second device pulls cloud trash without triggering upload
  const onBlank = mergeWorkspaces(
    { files: [blankFile], folders: [], templates: [], trash: [] },
    { files: [cloudFile], folders: ["dp"], templates: [], trash: cloudTrash, version: 3 },
    now,
  );
  assert.equal(onBlank.trash.length, 1);
  assert.equal(onBlank.trash[0].id, "room-1");
  assert.equal(onBlank.needsUpload, false);

  // Device with local trash merges non-conflicting items and schedules upload
  const merged = mergeWorkspaces(
    { files: [blankFile], folders: [], templates: [], trash: localTrash },
    { files: [cloudFile], folders: ["dp"], templates: [], trash: cloudTrash, version: 3 },
    now,
  );
  assert.deepEqual(
    merged.trash.map((t) => t.id),
    ["room-1", "tpl-local"],
  );
  assert.equal(merged.needsUpload, true);
});

test("computeLineDelta and applyLineDelta round-trip across edge cases", () => {
  const cases: Array<[string, string]> = [
    ["", ""],
    ["", "hello\nworld"],
    ["hello\nworld", ""],
    ["a\nb\nc\n", "a\nb\nc"],
    ["a\nb\nc", "a\nb\nc\n"],
    ["line1\nline2\nline3\nline4", "line1\nchanged\nline3\nline4"],
    ["a\na\na", "a\na"],
    ["#include <bits/stdc++.h>\nint main() {\n  // مرحبا 🚀\n  return 0;\n}", "#include <bits/stdc++.h>\nint main() {\n  // updated 🚀\n  return 1;\n}"],
  ];
  for (const [base, target] of cases) {
    const delta = computeLineDelta(base, target);
    assert.equal(applyLineDelta(base, delta), target);
  }
});

test("recordRevision stores history[0] as full anchor, delta-encodes older revisions, and survives tail pruning", () => {
  const baseLines = Array.from({ length: 40 }, (_, i) => `int x${i} = ${i};`);
  let f: IdeFile = { ...cloudFile, code: baseLines.join("\n"), history: undefined };

  f = recordRevision(f, "run", 1000, "r1");
  baseLines[20] = "int x20 = 999;";
  f = recordRevision({ ...f, code: baseLines.join("\n") }, "run", 2000, "r2");
  baseLines[21] = "int x21 = 888;";
  f = recordRevision({ ...f, code: baseLines.join("\n") }, "run", 3000, "r3");

  assert.equal(f.history?.length, 3);
  assert.equal(f.history?.[0].delta, undefined);
  assert.ok(f.history?.[1].delta, "second revision should be delta-encoded");
  assert.equal(f.history?.[1].code, "");
  assert.ok(f.history?.[2].delta, "third revision should be delta-encoded");

  const full = materializeHistory(f.history);
  assert.equal(full.length, 3);
  assert.ok(full[0].code.includes("int x21 = 888;"));
  assert.ok(full[1].code.includes("int x20 = 999;") && full[1].code.includes("int x21 = 21;"));
  assert.ok(full[2].code.includes("int x20 = 20;"));

  // Popping the oldest revision must never corrupt the remaining chain.
  const trimmed = materializeHistory(f.history?.slice(0, 2));
  assert.equal(trimmed.length, 2);
  assert.equal(trimmed[0].code, full[0].code);
  assert.equal(trimmed[1].code, full[1].code);
});

test("compactHistory falls back to full code on complete rewrite and mergeHistories handles delta histories", () => {
  const longA = Array.from({ length: 30 }, (_, i) => `// alpha line ${i}`).join("\n");
  const longA2 = longA.replace("// alpha line 15", "// alpha line 15 EDITED");
  const longB = Array.from({ length: 30 }, (_, i) => `// completely different beta ${i}`).join("\n");

  const compacted = compactHistory([
    { id: "r3", at: 3000, code: longB, language: "cpp" },
    { id: "r2", at: 2000, code: longA2, language: "cpp" },
    { id: "r1", at: 1000, code: longA, language: "cpp" },
  ]);
  assert.equal(compacted?.length, 3);
  // Complete rewrite between r3 and r2 -> r2 falls back to full code.
  assert.equal(compacted?.[1].delta, undefined);
  assert.equal(compacted?.[1].code, longA2);
  // Small edit between r2 and r1 -> r1 is delta-encoded.
  assert.ok(compacted?.[2].delta);

  // Merging two delta-encoded histories reconstructs and deduplicates cleanly.
  const merged = mergeHistories(compacted, [
    { id: "r2", at: 2000, code: longA2, language: "cpp" },
    { id: "r4", at: 4000, code: longB + "\n// extra", language: "cpp" },
  ]);
  const full = materializeHistory(merged);
  assert.deepEqual(
    full.map((r) => r.id),
    ["r4", "r3", "r2", "r1"],
  );
  assert.equal(full[3].code, longA);
});

test("computeWorkspacePatch returns changed/appended files for PATCH and null when full PUT is needed", () => {
  const f1: IdeFile = { ...cloudFile, id: "f1", name: "a.cpp", code: "// a" };
  const f2: IdeFile = { ...cloudFile, id: "f2", name: "b.cpp", code: "// b" };
  const base = { files: [f1, f2], folders: ["dp"], templates: [], trash: [] };
  const idx = indexSyncedWorkspace(base);

  // Single file edit -> PATCH with only f2
  const edited = { ...base, files: [f1, { ...f2, code: "// b edited" }] };
  const patch1 = computeWorkspacePatch(idx, edited);
  assert.deepEqual(
    patch1?.map((f) => f.id),
    ["f2"],
  );

  // Appended new file -> PATCH with only f3
  const f3: IdeFile = { ...cloudFile, id: "f3", name: "c.cpp", code: "// c" };
  const patch2 = computeWorkspacePatch(idx, { ...base, files: [f1, f2, f3] });
  assert.deepEqual(
    patch2?.map((f) => f.id),
    ["f3"],
  );

  // Deletion -> null (full PUT)
  assert.equal(computeWorkspacePatch(idx, { ...base, files: [f1] }), null);

  // Reorder -> null (full PUT)
  assert.equal(computeWorkspacePatch(idx, { ...base, files: [f2, f1] }), null);

  // Folder change -> null (full PUT)
  assert.equal(computeWorkspacePatch(idx, { ...base, folders: ["dp", "graphs"] }), null);
});

test("buildEncodedJsonBody keeps small payloads plain and gzip-compresses large compressible payloads", async () => {
  const small = await buildEncodedJsonBody({ ok: true, n: 1 });
  assert.equal(small.contentEncoding, undefined);
  assert.equal(typeof small.body, "string");

  const largePayload = {
    files: [
      {
        id: "f1",
        code: Array.from({ length: 200 }, (_, i) => `for (int i = 0; i < n; i++) ans += dp[${i}];`).join("\n"),
      },
    ],
  };
  const encoded = await buildEncodedJsonBody(largePayload);
  assert.equal(encoded.contentEncoding, "gzip");
  assert.ok(encoded.body instanceof Uint8Array);
  const rawLen = Buffer.byteLength(JSON.stringify(largePayload), "utf8");
  assert.ok(encoded.byteLength < rawLen / 2, "gzip should cut repetitive code payload by >50%");
  const decoded = JSON.parse(gunzipSync(encoded.body).toString("utf8"));
  assert.deepEqual(decoded, largePayload);
});

test("mergeWorkspaces ignores JSON key-order differences in delta-encoded histories", () => {
  const baseLines = Array.from({ length: 40 }, (_, i) => `int x${i} = ${i};`);
  let f: IdeFile = { ...cloudFile, code: baseLines.join("\n"), history: undefined };
  f = recordRevision(f, "run", 1000, "r1");
  baseLines[10] = "int x10 = 42;";
  f = recordRevision({ ...f, code: baseLines.join("\n") }, "run", 2000, "r2");

  // Simulate Postgres JSONB reordering keys on the cloud copy of the exact same delta history.
  const reorderedCloudHistory = f.history!.map((r) =>
    r.delta
      ? { at: r.at, id: r.id, code: r.code, delta: { d: r.delta.d, i: r.delta.i, s: r.delta.s }, reason: r.reason, language: r.language }
      : { at: r.at, id: r.id, code: r.code, reason: r.reason, language: r.language },
  );
  const merged = mergeWorkspaces(
    { files: [f], folders: ["dp"], templates: [], trash: [] },
    { files: [{ ...f, history: reorderedCloudHistory }], folders: ["dp"], templates: [], trash: [], version: 4 },
  );
  assert.equal(merged.needsUpload, false);
});
