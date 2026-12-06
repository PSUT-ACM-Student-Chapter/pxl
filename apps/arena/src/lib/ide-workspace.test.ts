import assert from "node:assert/strict";
import { test } from "node:test";
import { IDE_WORKSPACE_LIMITS, normalizeFolderPath, parseWorkspacePayload } from "./ide-workspace";

test("parseWorkspacePayload sanitizes files, folders, templates, and deduplicates IDs", () => {
  const res = parseWorkspacePayload({
    files: [
      { id: "f1", name: "main.cpp", language: "cpp", code: "int main(){}", input: "1", expected: "1", folder: "/dp//trees/" },
      { id: "f1", name: "dup.cpp", language: "cpp", code: "" },
      { id: "f2", name: "sol.py", language: "unknown", code: "print(1)", input: "", expected: "" },
    ],
    folders: [" /graphs/ ", "graphs", ".."],
    templates: [{ id: "t1", name: "Fast IO", language: "cpp", code: "// fast", isDefault: true }],
    expectedVersion: 3,
  });
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.data.files.length, 2);
  assert.equal(res.data.files[0].folder, "dp/trees");
  assert.equal(res.data.files[1].language, "cpp");
  assert.deepEqual(res.data.folders, ["graphs"]);
  assert.equal(res.data.templates.length, 1);
  assert.equal(res.data.expectedVersion, 3);
});

test("parseWorkspacePayload enforces file count and total size limits", () => {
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

test("normalizeFolderPath strips leading/trailing slashes and dot-only segments", () => {
  assert.equal(normalizeFolderPath("/a//b/"), "a/b");
  assert.equal(normalizeFolderPath("..."), undefined);
  assert.equal(normalizeFolderPath(""), undefined);
});
