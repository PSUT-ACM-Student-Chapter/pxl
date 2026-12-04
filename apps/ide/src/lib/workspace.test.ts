import assert from "node:assert/strict";
import test from "node:test";
import {
  buildFileTree,
  defaultStarterFor,
  moveFileInList,
  normalizeFolder,
  parseStoredTemplates,
  renameFolderPath,
  type IdeFile,
} from "./workspace";

const makeFile = (id: string, name: string, folder?: string): IdeFile => ({
  id,
  name,
  language: "cpp",
  code: "// code",
  input: "",
  expected: "",
  folder,
});

test("normalizeFolder cleans slashes and caps depth", () => {
  assert.equal(normalizeFolder("  /graphs//trees/ "), "graphs/trees");
  assert.equal(normalizeFolder(""), undefined);
  assert.equal(normalizeFolder("a/b/c/d/e"), "a/b/c/d");
});

test("buildFileTree organizes flat files into nested virtual folders preserving order", () => {
  const files = [
    makeFile("1", "main"),
    makeFile("2", "bfs", "graphs"),
    makeFile("3", "dfs", "graphs"),
    makeFile("4", "lca", "graphs/trees"),
    makeFile("5", "knapsack", "dp"),
  ];
  const tree = buildFileTree(files, ["empty-folder"]);
  assert.deepEqual(tree.rootFiles.map((f) => f.id), ["1"]);
  assert.deepEqual(tree.folders.map((f) => f.name), ["dp", "empty-folder", "graphs"]);
  const graphs = tree.folders.find((f) => f.name === "graphs")!;
  assert.deepEqual(graphs.files.map((f) => f.id), ["2", "3"]);
  assert.equal(graphs.children[0].name, "trees");
  assert.deepEqual(graphs.children[0].files.map((f) => f.id), ["4"]);
});

test("moveFileInList reorders and moves across folders", () => {
  const files = [makeFile("1", "a"), makeFile("2", "b", "dp"), makeFile("3", "c", "dp")];
  const moved = moveFileInList(files, "1", "dp", "2");
  assert.deepEqual(moved.map((f) => `${f.id}:${f.folder ?? ""}`), ["1:dp", "2:dp", "3:dp"]);

  const toRoot = moveFileInList(moved, "3", undefined);
  assert.equal(toRoot.find((f) => f.id === "3")?.folder, undefined);
});

test("renameFolderPath rewrites nested folders and files", () => {
  const files = [makeFile("1", "a", "old"), makeFile("2", "b", "old/sub"), makeFile("3", "c", "other")];
  const res = renameFolderPath(files, ["old", "old/sub"], "old", "contest");
  assert.deepEqual(res.files.map((f) => f.folder), ["contest", "contest/sub", "other"]);
  assert.deepEqual(res.folders, ["contest", "contest/sub"]);
});

test("parseStoredTemplates migrates legacy map and reads array format", () => {
  const legacy = parseStoredTemplates(JSON.stringify({ cpp: "int main(){}" }));
  assert.equal(legacy.length, 1);
  assert.equal(legacy[0].isDefault, true);
  assert.equal(defaultStarterFor(legacy, "cpp"), "int main(){}");

  const modern = parseStoredTemplates(
    JSON.stringify([{ id: "t1", name: "SegTree", language: "cpp", code: "// segtree", isDefault: true }]),
  );
  assert.equal(modern[0].name, "SegTree");
  assert.equal(defaultStarterFor(modern, "cpp"), "// segtree");
});
