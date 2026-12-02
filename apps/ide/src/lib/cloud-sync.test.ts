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
