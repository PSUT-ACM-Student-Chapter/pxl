import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyWorkspaceFilePatch,
  IDE_WORKSPACE_LIMITS,
  LEGACY_ARCHIVE_FOLDER,
  mergeLegacyArenaData,
  normalizeFolderPath,
  parseWorkspacePatchPayload,
  parseWorkspacePayload,
} from "./ide-workspace";

test("parseWorkspacePayload sanitizes files, folders, templates, history, and deduplicates IDs", () => {
  const res = parseWorkspacePayload({
    files: [
      {
        id: "f1",
        name: "main.cpp",
        language: "cpp",
        code: "int main(){}",
        input: "1",
        expected: "1",
        folder: "/dp//trees/",
        updatedAt: 1_700_000_000_000.9,
        history: [
          { id: "r1", at: 1_699_999_000_000, code: "// v1", language: "cpp", reason: "run" },
          { id: "r1", at: 1_699_999_500_000, code: "// dup", language: "cpp", reason: "auto" },
          { id: "r2", at: 1_699_998_000_000, code: "// v0", language: "bad", reason: "invalid" },
          { id: "", at: 1_699_997_000_000, code: "// missing id" },
        ],
      },
      { id: "f1", name: "dup.cpp", language: "cpp", code: "" },
      { id: "f2", name: "sol.py", language: "unknown", code: "print(1)", input: "", expected: "", updatedAt: -5 },
    ],
    folders: [" /graphs/ ", "graphs", ".."],
    templates: [{ id: "t1", name: "Fast IO", language: "cpp", code: "// fast", isDefault: true }],
    expectedVersion: 3,
  });
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.data.files.length, 2);
  assert.equal(res.data.files[0].folder, "dp/trees");
  assert.equal(res.data.files[0].updatedAt, 1_700_000_000_000);
  assert.equal(res.data.files[0].history?.length, 2);
  assert.equal(res.data.files[0].history?.[0].reason, "run");
  assert.equal(res.data.files[0].history?.[1].language, "cpp");
  assert.equal(res.data.files[0].history?.[1].reason, undefined);
  assert.equal(res.data.files[1].language, "cpp");
  assert.equal(res.data.files[1].updatedAt, undefined);
  assert.deepEqual(res.data.folders, ["graphs"]);
  assert.equal(res.data.templates.length, 1);
  assert.equal(res.data.expectedVersion, 3);
});

test("parseWorkspacePayload caps history per file and enforces file count and total size limits", () => {
  const manyRevs = Array.from({ length: IDE_WORKSPACE_LIMITS.maxRevisionsPerFile + 5 }, (_, i) => ({
    id: `r${i}`,
    at: 1_700_000_000_000 - i * 1000,
    code: `// rev ${i}`,
    language: "cpp",
    reason: "auto",
  }));
  const revRes = parseWorkspacePayload({
    files: [{ id: "f1", name: "main", language: "cpp", code: "// now", history: manyRevs }],
  });
  assert.equal(revRes.ok, true);
  if (revRes.ok) {
    assert.equal(revRes.data.files[0].history?.length, IDE_WORKSPACE_LIMITS.maxRevisionsPerFile);
  }

  const tooMany = Array.from({ length: IDE_WORKSPACE_LIMITS.maxFiles + 1 }, (_, i) => ({
    id: `f${i}`,
    name: `f${i}.cpp`,
    language: "cpp",
    code: "",
  }));
  assert.equal(parseWorkspacePayload({ files: tooMany }).ok, false);

  const huge = {
    files: [{ id: "f1", name: "huge.cpp", language: "cpp", code: "x".repeat(IDE_WORKSPACE_LIMITS.maxTotalBytes + 100) }],
  };
  assert.equal(parseWorkspacePayload(huge).ok, false);
});

test("mergeLegacyArenaData imports legacy code_files into Arena Archive and preserves existing workspace", () => {
  const existing = {
    files: [{ id: "cur-1", name: "main", language: "cpp" as const, code: "// current", input: "", expected: "" }],
    folders: ["dp"],
    templates: [{ id: "t1", name: "My C++", language: "cpp" as const, code: "// my cpp", isDefault: true }],
  };
  const legacyFiles = [
    {
      id: "uuid-1",
      title: "1900A Cover in Water",
      language: "cpp" as const,
      code: "// old ac",
      stdin: "",
      tests: [{ input: "3\n...", expected: "2" }],
      updatedAt: new Date("2026-11-20T12:00:00Z"),
    },
    {
      id: "uuid-2",
      title: "   ",
      language: "python" as const,
      code: "print(42)",
      stdin: "10",
      tests: [],
      updatedAt: new Date("2026-11-19T12:00:00Z"),
    },
  ];
  const merged = mergeLegacyArenaData(existing, legacyFiles, {
    cpp: "// old cpp starter",
    python: "# old py starter",
  });

  assert.equal(merged.importedFilesCount, 2);
  assert.equal(merged.importedTemplatesCount, 2);
  assert.equal(merged.files.length, 3);
  assert.equal(merged.files[1].id, "legacy-uuid-1");
  assert.equal(merged.files[1].folder, LEGACY_ARCHIVE_FOLDER);
  assert.equal(merged.files[1].input, "3\n...");
  assert.equal(merged.files[1].expected, "2");
  assert.equal(merged.files[2].name, "Untitled");
  assert.equal(merged.files[2].input, "10");
  assert.deepEqual(merged.folders, ["dp", LEGACY_ARCHIVE_FOLDER]);

  // C++ already had a default template, so imported legacy C++ template is NOT default; Python IS default.
  const legacyCppTpl = merged.templates.find((t) => t.id === "legacy-arena-cpp");
  const legacyPyTpl = merged.templates.find((t) => t.id === "legacy-arena-python");
  assert.equal(legacyCppTpl?.isDefault, undefined);
  assert.equal(legacyPyTpl?.isDefault, true);

  // Re-running with already-imported data is a no-op.
  const rerun = mergeLegacyArenaData(
    { files: merged.files, folders: merged.folders, templates: merged.templates },
    legacyFiles,
    { cpp: "// old cpp starter", python: "# old py starter" },
  );
  assert.equal(rerun.importedFilesCount, 0);
  assert.equal(rerun.importedTemplatesCount, 0);
});

test("parseWorkspacePayload sanitizes file timers and trash entries", () => {
  const now = Date.now();
  const res = parseWorkspacePayload({
    files: [
      { id: "f1", name: "main", language: "cpp", code: "// hi", timer: { ms: 12_345.9, since: now - 5000 } },
      { id: "f2", name: "zero", language: "cpp", code: "// hi", timer: { ms: 0, since: null } },
    ],
    trash: [
      { id: "t1", name: "deleted.cpp", language: "cpp", code: "// old", deletedAt: now - 1000, timer: { ms: 5000, since: null } },
      { id: "t-old", name: "expired.cpp", language: "cpp", code: "// gone", deletedAt: now - 31 * 86_400_000 },
    ],
  });
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.deepEqual(res.data.files[0].timer, { ms: 12_345, since: Math.floor(now - 5000) });
  assert.equal(res.data.files[1].timer, undefined);
  assert.equal(res.data.trash?.length, 1);
  const firstTrash = res.data.trash?.[0];
  assert.equal(firstTrash?.kind, "file");
  if (firstTrash?.kind === "file") {
    assert.equal(firstTrash.id, "t1");
    assert.deepEqual(firstTrash.timer, { ms: 5000, since: null });
  }
});

test("createWorkspaceRateLimiter enforces per-key window limits and recovers after window expires", async () => {
  const { createWorkspaceRateLimiter } = await import("./ide-workspace");
  const check = createWorkspaceRateLimiter(10);
  const t0 = 1_700_000_000_000;
  assert.equal(check("u1", 2, 60_000, t0).allowed, true);
  assert.equal(check("u1", 2, 60_000, t0 + 1000).allowed, true);
  const blocked = check("u1", 2, 60_000, t0 + 2000);
  assert.equal(blocked.allowed, false);
  if (!blocked.allowed) assert.equal(blocked.retryAfterSeconds, 58);
  // Different key is unaffected.
  assert.equal(check("u2", 2, 60_000, t0 + 2000).allowed, true);
  // After window passes, key is allowed again.
  assert.equal(check("u1", 2, 60_000, t0 + 60_001).allowed, true);
});

test("normalizeFolderPath strips leading/trailing slashes and dot-only segments", () => {
  assert.equal(normalizeFolderPath("/a//b/"), "a/b");
  assert.equal(normalizeFolderPath("..."), undefined);
  assert.equal(normalizeFolderPath(""), undefined);
});

test("parseWorkspacePayload sanitizes file, folder, template, and room trash items and prunes expired", () => {
  const now = 1_750_000_000_000;
  const expired = now - IDE_WORKSPACE_LIMITS.trashTtlMs - 1000;
  const res = parseWorkspacePayload(
    {
      files: [{ id: "f1", name: "main.cpp", language: "cpp", code: "int main(){}" }],
      trash: [
        // Legacy file trash without kind
        { id: "tf1", name: "old.cpp", language: "cpp", code: "// old", input: "", expected: "", deletedAt: now - 1000 },
        // Folder trash with nested subfolders & files
        {
          kind: "folder",
          id: "folder-1",
          path: "/dp//trees/",
          subfolders: ["dp/trees/lca", "other/dir"],
          files: [{ id: "in1", name: "lca.cpp", language: "cpp", code: "// lca", folder: "dp/trees/lca" }],
          deletedAt: now - 500,
        },
        // Template trash
        { kind: "template", id: "tpl-1", name: "DSU", language: "cpp", code: "struct DSU{};", isDefault: true, deletedAt: now - 200 },
        // Live Room trash
        {
          kind: "room",
          id: "room-abc",
          title: "  ICPC Practice  ",
          files: [{ id: "rf1", name: "a.py", language: "python", code: "print(1)" }],
          deletedAt: now - 100,
        },
        // Expired item should be pruned
        { kind: "file", id: "old", name: "expired.cpp", language: "cpp", code: "", deletedAt: expired },
      ],
    },
    now,
  );
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.ok(Array.isArray(res.data.trash));
  assert.equal(res.data.trash.length, 4);
  // Sorted newest deletedAt first
  assert.equal(res.data.trash[0].kind, "room");
  assert.equal(res.data.trash[0].title, "ICPC Practice");
  assert.equal(res.data.trash[1].kind, "template");
  assert.equal(res.data.trash[2].kind, "folder");
  if (res.data.trash[2].kind === "folder") {
    assert.equal(res.data.trash[2].path, "dp/trees");
    assert.deepEqual(res.data.trash[2].subfolders, ["dp/trees/lca"]);
    assert.equal(res.data.trash[2].files.length, 1);
  }
  assert.equal(res.data.trash[3].kind, "file");
  assert.equal(res.data.trash[3].id, "tf1");
});

test("parseWorkspacePayload omits trash when absent so older IDE clients do not wipe cloud trash", () => {
  const res = parseWorkspacePayload({
    files: [{ id: "f1", name: "main.cpp", language: "cpp", code: "" }],
  });
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.data.trash, undefined);
});

test("parseWorkspacePayload accepts delta-encoded history revisions and enforces unbroken anchor chains", () => {
  const res = parseWorkspacePayload({
    files: [
      {
        id: "f1",
        name: "main.cpp",
        language: "cpp",
        code: "line1\nline2\nline3",
        history: [
          // Delta at index 0 must be rejected (no preceding anchor)
          { id: "r0-bad", at: 1_700_000_003_000, code: "", delta: { s: 0, d: 1, i: ["x"] }, language: "cpp" },
          { id: "r1", at: 1_700_000_002_000, code: "line1\nline2\nline3", language: "cpp", reason: "run" },
          { id: "r2", at: 1_700_000_001_000, code: "", delta: { s: 1, d: 1, i: ["old_line2"] }, language: "cpp" },
          // Malformed delta breaks the chain -> following dependent delta must also be dropped
          { id: "r3-bad", at: 1_700_000_000_500, delta: { s: -1, d: 0, i: ["bad"] }, language: "cpp" },
          { id: "r4-orphan", at: 1_700_000_000_200, code: "", delta: { s: 0, d: 1, i: ["orphan"] }, language: "cpp" },
          // A later full anchor re-establishes the chain
          { id: "r5-anchor", at: 1_700_000_000_100, code: "anchor", language: "cpp" },
        ],
      },
    ],
  });
  assert.equal(res.ok, true);
  if (!res.ok) return;
  const hist = res.data.files[0].history;
  assert.deepEqual(
    hist?.map((r) => r.id),
    ["r1", "r2", "r5-anchor"],
  );
  assert.equal(hist?.[0].code, "line1\nline2\nline3");
  assert.equal(hist?.[0].delta, undefined);
  assert.equal(hist?.[1].code, "");
  assert.deepEqual(hist?.[1].delta, { s: 1, d: 1, i: ["old_line2"] });
  assert.equal(hist?.[2].code, "anchor");
});

test("parseWorkspacePatchPayload validates upsertFiles and expectedVersion", () => {
  assert.equal(parseWorkspacePatchPayload(null).ok, false);
  assert.equal(parseWorkspacePatchPayload({ upsertFiles: [], expectedVersion: 1 }).ok, false);
  assert.equal(
    parseWorkspacePatchPayload({ upsertFiles: [{ id: "f1", name: "a.cpp", language: "cpp", code: "" }] }).ok,
    false,
  );

  const ok = parseWorkspacePatchPayload({
    upsertFiles: [
      { id: "f1", name: "a.cpp", language: "cpp", code: "int main(){}" },
      { id: "f1", name: "dup.cpp", language: "cpp", code: "ignored" },
    ],
    expectedVersion: 5,
  });
  assert.equal(ok.ok, true);
  if (!ok.ok) return;
  assert.equal(ok.data.expectedVersion, 5);
  assert.equal(ok.data.upsertFiles.length, 1);
  assert.equal(ok.data.upsertFiles[0].name, "a.cpp");
});

test("applyWorkspaceFilePatch updates existing files in-place, appends new files, and enforces maxFiles", () => {
  const existing = [
    { id: "f1", name: "a.cpp", language: "cpp" as const, code: "// v1", input: "", expected: "" },
    { id: "f2", name: "b.cpp", language: "cpp" as const, code: "// b", input: "", expected: "" },
  ];
  const patched = applyWorkspaceFilePatch(existing, [
    { id: "f1", name: "a.cpp", language: "cpp", code: "// v2", input: "1", expected: "2" },
    { id: "f3", name: "c.py", language: "python", code: "print(1)", input: "", expected: "" },
  ]);
  assert.equal(patched.ok, true);
  if (!patched.ok) return;
  assert.equal(patched.files.length, 3);
  assert.equal(patched.files[0].code, "// v2");
  assert.equal(patched.files[1].id, "f2");
  assert.equal(patched.files[2].id, "f3");

  const fullExisting = Array.from({ length: IDE_WORKSPACE_LIMITS.maxFiles }, (_, i) => ({
    id: `f${i}`,
    name: `f${i}.cpp`,
    language: "cpp" as const,
    code: "",
    input: "",
    expected: "",
  }));
  const overflow = applyWorkspaceFilePatch(fullExisting, [
    { id: "overflow", name: "extra.cpp", language: "cpp", code: "", input: "", expected: "" },
  ]);
  assert.equal(overflow.ok, false);
});

test("parseWorkspacePayload preserves valid template updatedAt and strips invalid timestamps", () => {
  const now = 1_700_000_000_000;
  const res = parseWorkspacePayload(
    {
      files: [],
      folders: [],
      templates: [
        { id: "t1", name: "Fast", language: "cpp", code: "// fast", updatedAt: 1_700_000_000_123.9 },
        { id: "t2", name: "BadTs", language: "cpp", code: "// bad", updatedAt: -5 },
      ],
      trash: [
        { kind: "template", id: "t3", name: "Old", language: "cpp", code: "// old", updatedAt: 1_699_999_000_000, deletedAt: now - 1000 },
      ],
    },
    now,
  );
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.data.templates[0].updatedAt, 1_700_000_000_123);
  assert.equal(res.data.templates[1].updatedAt, undefined);
  assert.equal(res.data.trash?.[0].kind, "template");
  if (res.data.trash?.[0].kind === "template") {
    assert.equal(res.data.trash[0].updatedAt, 1_699_999_000_000);
  }
});
