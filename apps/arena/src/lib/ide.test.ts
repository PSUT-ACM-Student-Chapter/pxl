import assert from "node:assert/strict";
import { test } from "node:test";
import { downloadName, TEMPLATES } from "./ide";

test("C++ and Python downloads are named after the title", () => {
  assert.equal(downloadName("2275D · Precision Alignment", "cpp", ""), "2275D_Precision_Alignment.cpp");
  assert.equal(downloadName("my/../file", "python", ""), "my_file.py");
  assert.equal(downloadName("···", "cpp", ""), "main.cpp");
});

test("Java downloads are named after the public class", () => {
  assert.equal(downloadName("Anything", "java", TEMPLATES.java), "Main.java");
  assert.equal(downloadName("x", "java", "import java.util.*;\npublic final class Solver {\n}"), "Solver.java");
  assert.equal(downloadName("x", "java", "class A {}"), "Main.java");
});

test("problem keys from Codeforces links", async () => {
  const { problemFromLink } = await import("./ide");
  assert.equal(problemFromLink("https://codeforces.com/problemset/problem/1754/A"), "1754-A");
  assert.equal(problemFromLink("codeforces.com/contest/2275/problem/d"), "2275-D");
  assert.equal(problemFromLink("https://m1.codeforces.com/contest/1900/problem/F2?locale=en"), "1900-F2");
  assert.equal(problemFromLink(" 1754A "), "1754-A");
  assert.equal(problemFromLink("https://codeforces.com/contest/1754"), null);
  assert.equal(problemFromLink("https://example.com/problem/1/A"), null);
  assert.equal(problemFromLink(""), null);
});
