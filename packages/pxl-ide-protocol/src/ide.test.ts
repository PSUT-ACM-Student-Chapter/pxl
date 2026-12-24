import assert from "node:assert/strict";
import { test } from "node:test";
import {
  currentTimer,
  downloadName,
  firstDiff,
  isLanguage,
  judgeLines,
  LANGUAGE_IDS,
  languageFromName,
  LANGUAGES,
  parseFileName,
  problemFromLink,
  readTimer,
  sameOutput,
  TEMPLATES,
  timerKey,
  timerTotal,
  toggleTimer,
} from "./ide";

test("isLanguage and languageFromName recognize supported IDE languages and reject prototype keys", () => {
  assert.deepEqual([...LANGUAGE_IDS], Object.keys(LANGUAGES));
  assert.equal(isLanguage("cpp"), true);
  assert.equal(isLanguage("java"), true);
  assert.equal(isLanguage("python"), true);
  assert.equal(isLanguage("rust"), false);
  assert.equal(isLanguage(null), false);
  assert.equal(isLanguage("toString"), false);
  assert.equal(isLanguage("constructor"), false);
  assert.equal(isLanguage("__proto__"), false);
  assert.equal(isLanguage("valueOf"), false);
  assert.equal(languageFromName("solution.cc"), "cpp");
  assert.equal(languageFromName("Main.JAVA"), "java");
  assert.equal(languageFromName("solve.py"), "python");
  assert.equal(languageFromName("README.md"), null);
});

test("parseFileName detects valid language extensions and rejects unsupported ones", () => {
  assert.deepEqual(parseFileName("bfs.py"), { ok: true, base: "bfs", language: "python" });
  assert.deepEqual(parseFileName("Main.java"), { ok: true, base: "Main", language: "java" });
  assert.deepEqual(parseFileName("sol.cpp"), { ok: true, base: "sol", language: "cpp" });
  assert.deepEqual(parseFileName("1754A Technical Support"), { ok: true, base: "1754A Technical Support", language: null });
  assert.deepEqual(parseFileName("1. Two Sum"), { ok: true, base: "1. Two Sum", language: null });
  assert.deepEqual(parseFileName("Div.2"), { ok: true, base: "Div.2", language: null });
  assert.deepEqual(parseFileName("v1.0"), { ok: true, base: "v1.0", language: null });
  assert.deepEqual(parseFileName(".env", { requireFile: true }), { ok: false, ext: "env" });
  assert.deepEqual(parseFileName("app.js"), { ok: false, ext: "js" });
  assert.deepEqual(parseFileName("notes.txt"), { ok: false, ext: "txt" });
  assert.deepEqual(parseFileName("main.rs"), { ok: false, ext: "rs" });
});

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

test("problem keys from Codeforces links", () => {
  assert.equal(problemFromLink("https://codeforces.com/problemset/problem/1754/A"), "1754-A");
  assert.equal(problemFromLink("codeforces.com/contest/2275/problem/d"), "2275-D");
  assert.equal(problemFromLink("https://m1.codeforces.com/contest/1900/problem/F2?locale=en"), "1900-F2");
  assert.equal(problemFromLink("https://codeforces.com/gym/104114/problem/K"), "104114-K");
  assert.equal(problemFromLink("Problem name | https://codeforces.com/contest/2287/problem/C"), "2287-C");
  assert.equal(problemFromLink("Problem name | 2287C"), "2287-C");
  assert.equal(problemFromLink(" 1754A "), "1754-A");
  assert.equal(problemFromLink("1754/A"), "1754-A");
  assert.equal(problemFromLink("https://codeforces.com/contest/1754"), null);
  assert.equal(problemFromLink("https://example.com/problem/1/A"), null);
  assert.equal(problemFromLink(""), null);
});

test("firstDiff, judgeLines, and sameOutput support strict and relaxed comparison modes", () => {
  assert.deepEqual(judgeLines("1 \r\n2  \r\n\n"), ["1", "2"]);
  assert.equal(firstDiff("1\n2\n3\n", "1\n2  \n3\n\n"), null);
  const d = firstDiff("1\n2\n3", "1\n5\n3\n4")!;
  assert.equal(d.line, 2);
  assert.equal(d.col, 1);
  assert.deepEqual([d.expected, d.got], ["2", "5"]);
  assert.deepEqual(d.bad, [2, 4]);
  const short = firstDiff("YES\nNO", "YES")!;
  assert.deepEqual([short.line, short.col, short.expected, short.got], [2, null, "NO", null]);
  assert.equal(firstDiff("10 20 30", "10 21 30")!.col, 5);
  assert.equal(sameOutput("YES\nNO", "yes\nno", { ignoreCase: true }), true);
  assert.equal(sameOutput("1 2\n3", "1\n2 3", { ignoreWhitespace: true }), true);
  assert.equal(sameOutput("3.1415926", "3.1415929", { floatTolerance: 1e-6 }), true);
  assert.equal(sameOutput("3.14", "3.15", { floatTolerance: 1e-6 }), false);
});

test("IDE timer: per file and Amman day, start/stop adds up, stored values are checked", () => {
  const t0 = Date.UTC(2026, 10, 20, 20, 30); // 23:30 in Amman (UTC+3)
  assert.equal(timerKey("f1", t0), "ide-timer:f1:2026-11-20");
  assert.equal(timerKey("f1", t0 + 3600_000), "ide-timer:f1:2026-11-21", "Amman midnight, not UTC");
  const running = toggleTimer({ ms: 0, since: null }, t0);
  assert.deepEqual(running, { ms: 0, since: t0 });
  assert.equal(timerTotal(running, t0 + 90_000), 90_000);
  const stopped = toggleTimer(running, t0 + 90_000);
  assert.deepEqual(stopped, { ms: 90_000, since: null });
  assert.equal(timerTotal(toggleTimer(stopped, t0 + 200_000), t0 + 210_000), 100_000);
  assert.deepEqual(readTimer(JSON.stringify(stopped)), stopped);
  for (const bad of [null, "", "nope", "[]", '{"ms":-5,"since":null}', '{"ms":"1","since":null}', '{"ms":1,"since":"x"}']) {
    assert.deepEqual(readTimer(bad), { ms: 0, since: null }, String(bad));
  }
});

test("IDE timer: after midnight, yesterday's still-running stretch is the one shown", () => {
  const night = Date.UTC(2026, 10, 20, 20, 50); // 23:50 in Amman
  const after = night + 20 * 60_000; // 00:10 the next day
  const store = new Map([[timerKey("f1", night), JSON.stringify({ ms: 60_000, since: night })]]);
  const read = (k: string) => store.get(k) ?? null;
  assert.deepEqual(currentTimer("f1", after, read), { key: timerKey("f1", night), t: { ms: 60_000, since: night } });
  store.set(timerKey("f1", night), JSON.stringify({ ms: 60_000, since: null }));
  assert.deepEqual(currentTimer("f1", after, read), { key: timerKey("f1", after), t: { ms: 0, since: null } }, "stopped yesterday: today starts empty");
  store.set(timerKey("f1", after), JSON.stringify({ ms: 5_000, since: null }));
  assert.deepEqual(currentTimer("f1", after, read).t, { ms: 5_000, since: null }, "today's own time wins");
});
