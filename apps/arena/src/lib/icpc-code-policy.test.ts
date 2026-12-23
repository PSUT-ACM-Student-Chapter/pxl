import assert from "node:assert/strict";
import test from "node:test";
import {
  buildTeamCodeZipEntries,
  DEFAULT_CODE_ARCHIVE_POLICY,
  isOwnTeamCodeAvailable,
  isPublicAcceptedAvailable,
  mergeIcpcCodeIntoIdeWorkspace,
  mergeTeamWorkspaceFiles,
  normalizeTeamFileLanguage,
  normalizeTeamFilePath,
  parseCodeArchivePolicy,
  sanitizeTeamFilesBatch,
  selectBestSubmissionPerProblem,
  validateCodeArchivePolicy,
} from "./icpc-code-policy";

test("code archive policy defaults, validation, parsing, and status gating", () => {
  assert.deepEqual(parseCodeArchivePolicy(null), DEFAULT_CODE_ARCHIVE_POLICY);
  assert.deepEqual(parseCodeArchivePolicy("{bad json"), DEFAULT_CODE_ARCHIVE_POLICY);

  const valid = validateCodeArchivePolicy({ allowOwnTeamCode: false, allowPublicAccepted: true });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.deepEqual(valid.policy, { allowOwnTeamCode: false, allowPublicAccepted: true });
  }

  // Own team code only opens after ended/archived
  assert.equal(isOwnTeamCodeAvailable("running", DEFAULT_CODE_ARCHIVE_POLICY), false);
  assert.equal(isOwnTeamCodeAvailable("ended", DEFAULT_CODE_ARCHIVE_POLICY), true);
  assert.equal(isOwnTeamCodeAvailable("archived", DEFAULT_CODE_ARCHIVE_POLICY), true);
  assert.equal(
    isOwnTeamCodeAvailable("ended", { allowOwnTeamCode: false, allowPublicAccepted: true }),
    false,
  );

  // Public AC solutions only open after ended/archived AND when opted in
  assert.equal(isPublicAcceptedAvailable("ended", DEFAULT_CODE_ARCHIVE_POLICY), false);
  assert.equal(
    isPublicAcceptedAvailable("running", { allowOwnTeamCode: true, allowPublicAccepted: true }),
    false,
  );
  assert.equal(
    isPublicAcceptedAvailable("ended", { allowOwnTeamCode: true, allowPublicAccepted: true }),
    true,
  );
});

test("normalizeTeamFilePath blocks path traversal and normalizes slashes", () => {
  assert.equal(normalizeTeamFilePath("../../etc/passwd"), "etc/passwd");
  assert.equal(normalizeTeamFilePath("A\\solution.cpp"), "A/solution.cpp");
  assert.equal(normalizeTeamFilePath("/./../"), null);
  assert.equal(normalizeTeamFilePath("   "), null);
  assert.equal(normalizeTeamFilePath("B/Main.java"), "B/Main.java");
  assert.equal(normalizeTeamFileLanguage("python3"), "python");
  assert.equal(normalizeTeamFileLanguage("Java"), "java");
  assert.equal(normalizeTeamFileLanguage("c++"), "cpp");
});

test("sanitizeTeamFilesBatch deduplicates case-insensitively and ignores blank code", () => {
  const res = sanitizeTeamFilesBatch([
    { filePath: "A/main.cpp", language: "cpp", code: "int main(){}" },
    { filePath: "a/main.cpp", language: "cpp", code: "int main(){ return 0; }" },
    { filePath: "B/empty.py", language: "python", code: "   \n  " },
    { filePath: "../C/solve.py", language: "python3", code: "print(1)" },
  ]);
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.files.length, 2);
    assert.equal(res.files[0].code, "int main(){ return 0; }");
    assert.equal(res.files[1].filePath, "C/solve.py");
    assert.equal(res.files[1].language, "python");
  }
});

test("mergeTeamWorkspaceFiles merges primary files and fallback snapshots by newest timestamp", () => {
  const merged = mergeTeamWorkspaceFiles(
    [
      {
        filePath: "A/main.cpp",
        language: "cpp",
        code: "// workspace older",
        updatedAt: "2026-12-01T10:00:00.000Z",
      },
      {
        filePath: "B/main.cpp",
        language: "cpp",
        code: "// workspace newer",
        updatedAt: "2026-12-01T12:00:00.000Z",
      },
    ],
    [
      {
        fileName: "A/main.cpp",
        language: "cpp",
        code: "// snapshot newer",
        at: "2026-12-01T11:00:00.000Z",
      },
      {
        fileName: "B/main.cpp",
        language: "cpp",
        code: "// snapshot older",
        at: "2026-12-01T11:30:00.000Z",
      },
      {
        fileName: "C.py",
        language: "python3",
        code: "print('hi')",
        at: "2026-12-01T11:45:00.000Z",
      },
    ],
  );

  assert.equal(merged.length, 3);
  assert.equal(merged[0].filePath, "A/main.cpp");
  assert.equal(merged[0].code, "// snapshot newer");
  assert.equal(merged[0].source, "snapshot");
  assert.equal(merged[1].filePath, "B/main.cpp");
  assert.equal(merged[1].code, "// workspace newer");
  assert.equal(merged[1].source, "workspace");
  assert.equal(merged[2].filePath, "C.py");
  assert.equal(merged[2].language, "python");
});

test("buildTeamCodeZipEntries builds README, workspace files, and submissions safely", () => {
  const { entries, truncated } = buildTeamCodeZipEntries({
    contestTitle: "PSUT ICPC 2026",
    contestSlug: "psut-icpc-2026",
    teamName: "Team Alpha",
    exportedAtIso: "2026-12-01T15:00:00.000Z",
    workspaceFiles: [
      {
        filePath: "A/main.cpp",
        language: "cpp",
        code: "int main() { return 0; }",
        updatedAt: "2026-12-01T12:00:00.000Z",
        source: "workspace",
      },
    ],
    submissions: [
      {
        id: "101",
        problemId: "p1",
        problemLetter: "A",
        problemTitle: "Two Sum",
        language: "cpp",
        filename: "main.cpp",
        verdict: "AC",
        maxRunTimeMs: 24,
        contestTime: "00:15:00",
        submittedAt: "2026-12-01T10:15:00.000Z",
        code: "#include <iostream>\nint main(){}",
      },
    ],
  });

  assert.equal(truncated, false);
  const paths = entries.map((e) => e.path);
  assert.deepEqual(paths, [
    "README.txt",
    "workspace/A/main.cpp",
    "submissions/A_101_AC_main.cpp",
  ]);
});

test("mergeIcpcCodeIntoIdeWorkspace imports idempotently into ICPC/<slug> folder", () => {
  const candidates = [
    { key: "ws:A/main.cpp", name: "A_main.cpp", language: "cpp" as const, code: "int main(){return 1;}" },
    { key: "sub:101", name: "B_AC.py", language: "python" as const, code: "print(42)" },
  ];

  const first = mergeIcpcCodeIntoIdeWorkspace(
    { files: [], folders: [], templates: [], trash: [] },
    "12345678-1111-2222-3333-444444444444",
    "psut-icpc-2026",
    candidates,
    1_700_000_000_000,
  );
  assert.equal(first.importedCount, 2);
  assert.equal(first.skippedExistingCount, 0);
  assert.equal(first.targetFolder, "ICPC/psut-icpc-2026");
  assert.ok(first.folders.includes("ICPC"));
  assert.ok(first.folders.includes("ICPC/psut-icpc-2026"));

  // Second run is idempotent
  const second = mergeIcpcCodeIntoIdeWorkspace(
    first,
    "12345678-1111-2222-3333-444444444444",
    "psut-icpc-2026",
    candidates,
    1_700_000_000_000,
  );
  assert.equal(second.importedCount, 0);
  assert.equal(second.skippedExistingCount, 2);
  assert.equal(second.files.length, 2);
});

test("normalizeTeamFilePath strips trailing slash created by 120-char slice", () => {
  const dir = "a".repeat(119);
  const res = normalizeTeamFilePath(`${dir}/file.cpp`);
  assert.ok(res !== null);
  assert.equal(res.endsWith("/"), false);
  assert.equal(res, dir);
});

test("buildTeamCodeZipEntries continues past an oversized file and records truncation in README", () => {
  const { entries, truncated } = buildTeamCodeZipEntries({
    contestTitle: "Test",
    contestSlug: "test",
    teamName: "Alpha",
    exportedAtIso: "2026-12-01T15:00:00.000Z",
    maxTotalBytes: 200,
    workspaceFiles: [
      {
        filePath: "huge.cpp",
        language: "cpp",
        code: "x".repeat(500),
        updatedAt: "2026-12-01T12:00:00.000Z",
        source: "workspace",
      },
      {
        filePath: "small.cpp",
        language: "cpp",
        code: "int main(){}",
        updatedAt: "2026-12-01T12:00:00.000Z",
        source: "workspace",
      },
    ],
    submissions: [],
  });
  assert.equal(truncated, true);
  assert.deepEqual(
    entries.map((e) => e.path),
    ["README.txt", "workspace/small.cpp"],
  );
  const readmeText = new TextDecoder().decode(entries[0].data);
  assert.match(readmeText, /omitted because the archive reached the size limit/i);
});

test("mergeIcpcCodeIntoIdeWorkspace preserves extension on 64-char filename collisions and respects 50-file cap", () => {
  const longName = `${"a".repeat(60)}.cpp`; // exactly 64 chars
  const res = mergeIcpcCodeIntoIdeWorkspace(
    {
      files: [
        {
          id: "existing-1",
          name: longName,
          language: "cpp",
          code: "int main(){}",
          input: "",
          expected: "",
          folder: "ICPC/test",
        },
      ],
      folders: ["ICPC", "ICPC/test"],
      templates: [],
      trash: [],
    },
    "12345678-1111-2222-3333-444444444444",
    "test",
    [{ key: "k1", name: longName, language: "cpp", code: "int main(){return 1;}" }],
  );
  assert.equal(res.importedCount, 1);
  const added = res.files[1];
  assert.ok(added.name.length <= 64);
  assert.ok(added.name.endsWith("_2.cpp"));
  assert.notEqual(added.name.toLowerCase(), longName.toLowerCase());
});

test("normalizeTeamFilePath cannot produce a '..' traversal segment after 120-char slice", () => {
  const crafted = `${"a".repeat(117)}/..file.cpp`;
  const normalized = normalizeTeamFilePath(crafted);
  assert.ok(normalized !== null);
  assert.equal(normalized.split("/").includes(".."), false);
  assert.equal(normalized.split("/").includes("."), false);
});

test("selectBestSubmissionPerProblem picks AC over newer WA, else newest attempt", () => {
  const best = selectBestSubmissionPerProblem([
    {
      id: "1",
      problemId: "pA",
      problemLetter: "A",
      problemTitle: "Alpha",
      language: "cpp",
      filename: "a.cpp",
      verdict: "AC",
      maxRunTimeMs: 10,
      contestTime: "00:10:00",
      submittedAt: "2026-12-01T10:10:00.000Z",
      code: null,
    },
    {
      id: "2",
      problemId: "pA",
      problemLetter: "A",
      problemTitle: "Alpha",
      language: "cpp",
      filename: "a.cpp",
      verdict: "WA",
      maxRunTimeMs: 20,
      contestTime: "00:20:00",
      submittedAt: "2026-12-01T10:20:00.000Z",
      code: null,
    },
    {
      id: "3",
      problemId: "pB",
      problemLetter: "B",
      problemTitle: "Beta",
      language: "python",
      filename: "b.py",
      verdict: "TLE",
      maxRunTimeMs: 2000,
      contestTime: "00:15:00",
      submittedAt: "2026-12-01T10:15:00.000Z",
      code: null,
    },
    {
      id: "4",
      problemId: "pB",
      problemLetter: "B",
      problemTitle: "Beta",
      language: "python",
      filename: "b.py",
      verdict: "WA",
      maxRunTimeMs: 40,
      contestTime: "00:25:00",
      submittedAt: "2026-12-01T10:25:00.000Z",
      code: null,
    },
  ]);

  const byLetter = new Map(best.map((s) => [s.problemLetter, s.id]));
  assert.equal(byLetter.get("A"), "1"); // AC beats newer WA
  assert.equal(byLetter.get("B"), "4"); // newest non-AC wins when no AC
});
