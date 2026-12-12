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
