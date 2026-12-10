import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildZip,
  normalizeZipPath,
  parseAndNormalizeProblemZip,
  parsePolygonContestOrProblemZip,
  patchCdpZip,
  readZipEntries,
} from "./icpc-package";

const enc = (s: string) => new Uint8Array(Buffer.from(s, "utf8"));

describe("ZIP reader/writer & path safety", () => {
  it("round-trips entries and blocks zip-slip paths", () => {
    const zip = buildZip([
      { path: "a/hello.txt", data: enc("world") },
      { path: "b/num.txt", data: enc("12345") },
    ]);
    const read = readZipEntries(zip);
    assert.equal(Buffer.from(read.get("a/hello.txt")!).toString("utf8"), "world");
    assert.equal(Buffer.from(read.get("b/num.txt")!).toString("utf8"), "12345");

    assert.throws(() => normalizeZipPath("../evil.txt"), RangeError);
    assert.throws(() => normalizeZipPath("a/../../etc/passwd"), RangeError);
  });
});

describe("parseAndNormalizeProblemZip", () => {
  it("auto-converts a Codeforces Polygon Linux zip into a DOMjudge CDP zip", () => {
    const polygonXml = `<?xml version="1.0" encoding="utf-8"?>
<problem>
  <names><name language="english" value="Sum &amp; Two"/></names>
  <judging>
    <testset name="pretests">
      <tests>
        <test method="manual" sample="true"/>
        <test method="manual" sample="true"/>
      </tests>
    </testset>
    <testset name="tests">
      <time-limit>1500</time-limit>
      <memory-limit>536870912</memory-limit>
      <tests>
        <test method="manual" sample="true"/>
        <test method="manual"/>
      </tests>
    </testset>
  </judging>
  <assets>
    <solutions>
      <solution tag="main"><source path="solutions/main.cpp"/></solution>
      <solution tag="time-limit-exceeded"><source path="solutions/slow.cpp"/></solution>
    </solutions>
  </assets>
</problem>`;

    const polygonZip = buildZip([
      { path: "problem.xml", data: enc(polygonXml) },
      { path: "tests/01", data: enc("2 3\n") },
      { path: "tests/01.a", data: enc("5\n") },
      { path: "tests/02", data: enc("10 20\n") },
      { path: "tests/02.a", data: enc("30\n") },
      { path: "statements/.pdf/english/problem.pdf", data: enc("%PDF-1.4 fake") },
      { path: "solutions/main.cpp", data: enc("int main(){}") },
      { path: "solutions/slow.cpp", data: enc("int main(){for(;;);}") },
      { path: "check.cpp", data: enc("// checker") },
      { path: "files/testlib.h", data: enc("// testlib") },
    ]);

    const parsed = parseAndNormalizeProblemZip(polygonZip);
    assert.equal(parsed.format, "polygon");
    assert.equal(parsed.title, "Sum & Two");
    assert.equal(parsed.timeLimitMs, 1500);
    assert.equal(parsed.memoryLimitMb, 512);
    assert.equal(parsed.samples.length, 1);
    assert.equal(parsed.samples[0].input, "2 3\n");
    assert.equal(parsed.samples[0].output, "5\n");
    assert.equal(parsed.modelSolutions.length, 2);
    assert.equal(parsed.modelSolutions[0].expectedVerdict, "AC");
    assert.equal(parsed.modelSolutions[1].expectedVerdict, "TLE");
    assert.ok(parsed.statementPdf);

    // Resulting CDP zip contains normalized structure + custom validation
    const cdpEntries = readZipEntries(parsed.cdpZip);
    assert.ok(cdpEntries.has("domjudge-problem.ini"));
    assert.match(Buffer.from(cdpEntries.get("problem.yaml")!).toString("utf8"), /validation: custom/);
    assert.ok(cdpEntries.has("data/sample/01.in"));
    assert.ok(cdpEntries.has("data/secret/02.in"));
    assert.ok(cdpEntries.has("output_validators/checker/checker.cpp"));
    assert.ok(cdpEntries.has("output_validators/checker/testlib.h"));
    assert.ok(cdpEntries.has("output_validators/checker/build"));
    assert.ok(cdpEntries.has("output_validators/checker/run"));
    assert.match(Buffer.from(cdpEntries.get("output_validators/checker/run")!).toString("utf8"), /exit 42/);
  });

  it("patches a cached CDP zip for mid-contest limit, statement, and test tweaks", () => {
    const initialZip = buildZip([
      { path: "domjudge-problem.ini", data: enc("name='Alpha'\ntimelimit='2'\n") },
      { path: "problem.yaml", data: enc("name: Alpha\nlimits:\n  memory: 256\n") },
      { path: "data/sample/01.in", data: enc("1\n") },
      { path: "data/sample/01.ans", data: enc("2\n") },
    ]);

    const patched = patchCdpZip(initialZip, {
      timeLimitMs: 3000,
      balloonColor: "#EF4444",
      statementPdf: enc("%PDF-1.7 updated"),
      upsertTest: { bucket: "sample", name: "02", input: "3\n", output: "4\n" },
    });

    assert.equal(patched.samples.length, 2);
    const reparsed = parseAndNormalizeProblemZip(patched.cdpZip);
    assert.equal(reparsed.timeLimitMs, 3000);
    assert.equal(reparsed.balloonColor, "#EF4444");
    assert.equal(Buffer.from(reparsed.statementPdf!).toString("utf8"), "%PDF-1.7 updated");
  });

  it("ignores <test-count> when mapping Polygon sample indices and rejects unbuilt Standard packages", () => {
    const polygonXml = `<?xml version="1.0" encoding="utf-8"?>
<problem>
  <names><name language="english" value="RGB Problem"/></names>
  <judging>
    <testset name="tests">
      <time-limit>1000</time-limit>
      <memory-limit>268435456</memory-limit>
      <test-count>3</test-count>
      <tests>
        <test method="manual" sample="true"/>
        <test method="manual" sample="true"/>
        <test method="generated"/>
      </tests>
    </testset>
  </judging>
</problem>`;

    const fullZip = buildZip([
      { path: "problem.xml", data: enc(polygonXml) },
      { path: "tests/01", data: enc("1\n") },
      { path: "tests/01.a", data: enc("YES\n") },
      { path: "tests/02", data: enc("2\n") },
      { path: "tests/02.a", data: enc("NO\n") },
      { path: "tests/03", data: enc("3\n") },
      { path: "tests/03.a", data: enc("YES\n") },
    ]);
    const parsed = parseAndNormalizeProblemZip(fullZip);
    assert.deepEqual(
      parsed.samples.map((s) => s.name),
      ["01", "02"],
    );

    const standardZip = buildZip([
      { path: "problem.xml", data: enc(polygonXml) },
      { path: "tests/01", data: enc("1\n") },
      { path: "tests/02", data: enc("2\n") },
    ]);
    assert.throws(() => parseAndNormalizeProblemZip(standardZip), /Linux \(Full\) package/i);
  });

  it("parses a full Polygon contest package (contest.xml) with folder and nested zip problems", () => {
    const probXml = (name: string) => `<?xml version="1.0" encoding="utf-8"?>
<problem><names><name language="english" value="${name}"/></names>
<judging><testset name="tests"><time-limit>2000</time-limit><memory-limit>268435456</memory-limit>
<tests><test method="manual" sample="true"/></tests></testset></judging></problem>`;

    const probBZip = buildZip([
      { path: "problem.xml", data: enc(probXml("Beta Diff")) },
      { path: "tests/01", data: enc("5 2\n") },
      { path: "tests/01.a", data: enc("3\n") },
    ]);

    const contestZip = buildZip([
      {
        path: "contest.xml",
        data: enc(`<contest><problems>
          <problem index="A" url="https://polygon.codeforces.com/p/u/alpha-sum"/>
          <problem index="B" url="https://polygon.codeforces.com/p/u/beta-diff"/>
        </problems></contest>`),
      },
      { path: "problems/alpha-sum/problem.xml", data: enc(probXml("Alpha Sum")) },
      { path: "problems/alpha-sum/tests/01", data: enc("1 2\n") },
      { path: "problems/alpha-sum/tests/01.a", data: enc("3\n") },
      { path: "problems/beta-diff.zip", data: probBZip },
    ]);

    const bundle = parsePolygonContestOrProblemZip(contestZip);
    assert.equal(bundle.kind, "contest");
    if (bundle.kind === "contest") {
      assert.equal(bundle.problems.length, 2);
      assert.equal(bundle.problems[0].letter, "A");
      assert.equal(bundle.problems[0].pkg.title, "Alpha Sum");
      assert.equal(bundle.problems[1].letter, "B");
      assert.equal(bundle.problems[1].pkg.title, "Beta Diff");
    }
  });
});
