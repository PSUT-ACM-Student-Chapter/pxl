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
