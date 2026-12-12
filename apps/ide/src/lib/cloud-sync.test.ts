import assert from "node:assert/strict";
import { test } from "node:test";
import { TEMPLATES } from "./ide";
import { isDefaultBlankWorkspace, mergeWorkspaces } from "./cloud-sync";
import type { IdeFile } from "./workspace";

const blankFile: IdeFile = {
  id: "local-1",
  name: "main.cpp",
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
};

test("isDefaultBlankWorkspace detects untouched initial starter workspace", () => {
  assert.equal(isDefaultBlankWorkspace([blankFile], [], []), true);
  assert.equal(isDefaultBlankWorkspace([{ ...blankFile, code: "// edited" }], [], []), false);
  assert.equal(isDefaultBlankWorkspace([blankFile], ["graphs"], []), false);
});

test("mergeWorkspaces pulls cloud files cleanly onto a blank second device", () => {
  const merged = mergeWorkspaces(
    { files: [blankFile], folders: [], templates: [] },
    { files: [cloudFile], folders: ["dp"], templates: [], version: 2 },
  );
  assert.deepEqual(merged.files, [cloudFile]);
  assert.deepEqual(merged.folders, ["dp"]);
  assert.equal(merged.needsUpload, false);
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
});

test("mergeWorkspaces uploads local files when cloud workspace is empty", () => {
  const localWork: IdeFile = { id: "local-2", name: "trees.cpp", language: "cpp", code: "// local", input: "", expected: "" };
  const merged = mergeWorkspaces({ files: [localWork], folders: [], templates: [] }, null);
  assert.deepEqual(merged.files, [localWork]);
  assert.equal(merged.needsUpload, true);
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
