import assert from "node:assert/strict";
import { test } from "node:test";
import type { RunResult } from "./ide";
import { parseDiagnostics } from "./ide-diagnostics";

const run = (compile: string, stderr = "", verdict: "ok" | "runtime-error" | "compile-error" = "ok"): RunResult => ({
  ok: true,
  compile,
  runs: [{ stdout: "", stderr, exitCode: verdict === "ok" ? 0 : 1, ms: 1, verdict, truncated: false }],
});

test("g++ errors and warnings, skipping notes and context lines", () => {
  const log = `main.cpp: In function ‘int main()’:
main.cpp:5:9: warning: unused variable ‘x’ [-Wunused-variable]
    5 |     int x;
      |         ^
main.cpp:6:5: error: ‘y’ was not declared in this scope
main.cpp:2:6: note: declared here
/home/u/main.cpp:1:10: fatal error: foo.h: No such file or directory`;
  assert.deepEqual(parseDiagnostics("cpp", run(log, "", "compile-error")), [
    { line: 5, col: 9, severity: "warning", message: "unused variable ‘x’ [-Wunused-variable]" },
    { line: 6, col: 5, severity: "error", message: "‘y’ was not declared in this scope" },
    { line: 1, col: 10, severity: "error", message: "foo.h: No such file or directory" },
  ]);
});

test("javac errors with the caret column and symbol details", () => {
  const log = `Main.java:5: error: cannot find symbol
        int y = x;
                ^
  symbol:   variable x
  location: class Main
1 error`;
  assert.deepEqual(parseDiagnostics("java", run(log, "", "compile-error")), [
    { line: 5, col: 17, severity: "error", message: "cannot find symbol · symbol:   variable x · location: class Main" },
  ]);
});

test("Java runtime exceptions point at the line in the stack trace", () => {
  const err = `Exception in thread "main" java.lang.ArithmeticException: / by zero
\tat Main.solve(Main.java:12)
\tat Main.main(Main.java:7)`;
  assert.deepEqual(parseDiagnostics("java", run("", err, "runtime-error")), [{ line: 12, col: null, severity: "error", message: "java.lang.ArithmeticException: / by zero" }]);
});

test("Python tracebacks use the innermost main.py frame", () => {
  const err = `Traceback (most recent call last):
  File "/home/u/main.py", line 7, in <module>
    main()
  File "/home/u/main.py", line 5, in main
    print(1/0)
ZeroDivisionError: division by zero`;
  assert.deepEqual(parseDiagnostics("python", run("", err, "runtime-error")), [{ line: 5, col: null, severity: "error", message: "ZeroDivisionError: division by zero" }]);
  const syntax = `  File "main.py", line 3\n    if x\n        ^\nSyntaxError: expected ':'`;
  assert.deepEqual(parseDiagnostics("python", run("", syntax, "runtime-error")), [{ line: 3, col: null, severity: "error", message: "SyntaxError: expected ':'" }]);
});

test("nothing for clean runs or C++ crashes", () => {
  assert.deepEqual(parseDiagnostics("cpp", run("", "Segmentation fault", "runtime-error")), []);
  assert.deepEqual(parseDiagnostics("python", run("")), []);
  assert.deepEqual(parseDiagnostics("cpp", { ok: false, error: "x" }), []);
});
