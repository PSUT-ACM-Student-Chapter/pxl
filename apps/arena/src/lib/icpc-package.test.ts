import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  buildZip,
  extractAllTestcasesFromCdpZip,
  extractTestcaseByOrdinal,
  normalizeZipPath,
  parseAndNormalizeProblemZip,
  parseAndNormalizeProblemZipFile,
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

  it("skips unused Polygon entries without inflating them and passes secret tests through intact", () => {
    const polygonXml = `<?xml version="1.0" encoding="utf-8"?>
<problem>
  <names><name language="english" value="Lazy Pass"/></names>
  <judging>
    <testset name="tests">
      <time-limit>1000</time-limit>
      <memory-limit>268435456</memory-limit>
      <tests>
        <test method="manual" sample="true"/>
        <test method="generated"/>
      </tests>
    </testset>
  </judging>
</problem>`;

    const zip = buildZip([
      { path: "problem.xml", data: enc(polygonXml) },
      { path: "tests/01", data: enc("1\n") },
      { path: "tests/01.a", data: enc("2\n") },
      { path: "tests/02", data: enc("secret-input-payload\n") },
      { path: "tests/02.a", data: enc("secret-answer-payload\n") },
      // Unused entry with invalid deflate bytes: proves Polygon conversion never inflates unused files.
      {
        path: "files/unused-generator-binary",
        raw: { method: 8, crc: 0, uncompSize: 1024, compData: new Uint8Array([0xff, 0xff, 0xff, 0xff]) },
      },
    ]);

    const parsed = parseAndNormalizeProblemZip(zip);
    assert.equal(parsed.title, "Lazy Pass");
    assert.equal(parsed.samples.length, 1);
    assert.equal(parsed.samples[0].input, "1\n");

    const cdp = readZipEntries(parsed.cdpZip);
    assert.equal(Buffer.from(cdp.get("data/secret/02.in")!).toString("utf8"), "secret-input-payload\n");
    assert.equal(Buffer.from(cdp.get("data/secret/02.ans")!).toString("utf8"), "secret-answer-payload\n");
    assert.equal(cdp.has("files/unused-generator-binary"), false);
  });

  it("double-quotes domjudge-problem.ini for titles with parentheses, maps rejected solutions to WA, and uses problem.pdf", () => {
    const polygonXml = `<?xml version="1.0" encoding="utf-8"?>
<problem>
  <names><name language="english" value="Moon hates Rayo's RGB (Orange)"/></names>
  <judging>
    <testset name="tests">
      <time-limit>1000</time-limit>
      <memory-limit>268435456</memory-limit>
      <tests><test method="manual" sample="true"/></tests>
    </testset>
  </judging>
  <assets>
    <checker name="std::nyesno.cpp" type="testlib"/>
    <solutions>
      <solution tag="main"><source path="solutions/sol.cpp"/></solution>
      <solution tag="rejected"><source path="solutions/sol2.cpp"/></solution>
    </solutions>
  </assets>
</problem>`;

    const zip = buildZip([
      { path: "problem.xml", data: enc(polygonXml) },
      { path: "tests/01", data: enc("1\n") },
      { path: "tests/01.a", data: enc("YES\n") },
      { path: "statements/.pdf/english/problem.pdf", data: enc("%PDF-1.4") },
      { path: "solutions/sol.cpp", data: enc("int main(){}") },
      { path: "solutions/sol2.cpp", data: enc("int main(){return 1;}") },
    ]);

    const parsed = parseAndNormalizeProblemZip(zip);
    assert.equal(parsed.title, "Moon hates Rayo's RGB (Orange)");
    assert.deepEqual(
      parsed.modelSolutions.map((s) => [s.name, s.expectedVerdict]),
      [
        ["sol.cpp", "AC"],
        ["sol2.cpp", "WA"],
      ],
    );

    const patched = patchCdpZip(parsed.cdpZip, { shortName: "A", balloonColor: "#EF4444" });
    const cdp = readZipEntries(patched.cdpZip);
    const ini = Buffer.from(cdp.get("domjudge-problem.ini")!).toString("utf8");
    assert.match(ini, /^name="Moon hates Rayo's RGB \(Orange\)"$/m);
    assert.match(ini, /^timelimit="1"$/m);
    assert.match(ini, /^short-name="A"$/m);
    assert.match(ini, /^color="#EF4444"$/m);
    assert.ok(cdp.has("problem_statement/problem.pdf"));
    assert.ok(cdp.has("submissions/wrong_answer/sol2.cpp"));
  });

  it("preserves validator_flags and executable checker bits across patchCdpZip and cleans up legacy statement PDFs", () => {
    const zipWithLegacy = buildZip([
      { path: "domjudge-problem.ini", data: enc('name="Float Problem"\ntimelimit="2"\n') },
      { path: "problem.yaml", data: enc('name: "Float Problem"\nvalidator_flags: float_tolerance 1e-6\nlimits:\n  memory: 256\n') },
      { path: "data/sample/01.in", data: enc("1\n") },
      { path: "data/sample/01.ans", data: enc("1.0\n") },
      { path: "problem_statement/problem.en.pdf", data: enc("%PDF-1.4 old") },
      { path: "output_validators/checker/run", data: enc("#!/bin/sh\nexit 42\n"), executable: true },
    ]);

    const patched = patchCdpZip(zipWithLegacy, {
      shortName: "B",
      balloonColor: "#3B82F6",
      statementPdf: enc("%PDF-1.7 new"),
    });

    const cdp = readZipEntries(patched.cdpZip);
    assert.match(Buffer.from(cdp.get("problem.yaml")!).toString("utf8"), /validator_flags: float_tolerance 1e-6/);
    assert.equal(cdp.has("problem_statement/problem.en.pdf"), false);
    assert.equal(Buffer.from(cdp.get("problem_statement/problem.pdf")!).toString("utf8"), "%PDF-1.7 new");

    // Verify the Unix executable bit (0o111) survived patchCdpZip in the ZIP Central Directory.
    const buf = Buffer.from(patched.cdpZip);
    const runName = Buffer.from("output_validators/checker/run", "utf8");
    const cdStart = buf.readUInt32LE(buf.length - 6);
    const namePos = buf.indexOf(runName, cdStart);
    assert.ok(namePos > cdStart);
    const externalAttrs = buf.readUInt32LE(namePos - 46 + 38);
    assert.notEqual((externalAttrs >>> 16) & 0o111, 0);
  });

  it("extracts all testcases in DOMjudge ordinal order (sample then secret) with preview truncation", () => {
    const zip = buildZip([
      { path: "data/secret/02.in", data: enc("secret-2-in\n") },
      { path: "data/secret/02.ans", data: enc("secret-2-ans\n") },
      { path: "data/sample/01.in", data: enc("sample-1-in\n") },
      { path: "data/sample/01.ans", data: enc("sample-1-ans\n") },
      { path: "data/secret/01.in", data: enc("x".repeat(500)) },
      { path: "data/secret/01.ans", data: enc("ok\n") },
    ]);

    const all = extractAllTestcasesFromCdpZip(zip, { maxPreviewChars: 256 });
    assert.equal(all.length, 3);
    assert.deepEqual(
      all.map((t) => [t.ordinal, t.group, t.name]),
      [
        [1, "sample", "01"],
        [2, "secret", "01"],
        [3, "secret", "02"],
      ],
    );
    assert.equal(all[0].input, "sample-1-in\n");
    assert.equal(all[0].expectedOutput, "sample-1-ans\n");
    assert.equal(all[1].inputTruncated, true);
    assert.equal(all[1].input.length, 256);
    assert.equal(all[1].inputBytes, 500);

    const tc3 = extractTestcaseByOrdinal(zip, 3);
    assert.ok(tc3);
    assert.equal(tc3.input, "secret-2-in\n");
    assert.equal(tc3.expectedOutput, "secret-2-ans\n");
    assert.equal(extractTestcaseByOrdinal(zip, 99), null);
  });

  it("streams a Polygon Linux zip file directly to a normalized CDP zip file on disk", async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "pxl-pkg-stream-"));
    const srcPath = path.join(tmpDir, "polygon.zip");
    const dstPath = path.join(tmpDir, "cdp.zip");
    try {
      const polygonXml = `<?xml version="1.0" encoding="utf-8"?>
<problem>
  <names><name language="english" value="Streamed &amp; Safe"/></names>
  <judging>
    <testset name="tests">
      <time-limit>2500</time-limit>
      <memory-limit>268435456</memory-limit>
      <tests>
        <test method="manual" sample="true"/>
        <test method="generated"/>
      </tests>
    </testset>
  </judging>
  <assets>
    <checker name="custom_checker.cpp" type="testlib"/>
    <solutions>
      <solution tag="main"><source path="solutions/main.cpp"/></solution>
      <solution tag="wrong-answer"><source path="solutions/wa.cpp"/></solution>
    </solutions>
  </assets>
</problem>`;

      const bigSecret = "9".repeat(200_000) + "\n";
      const polygonZip = buildZip([
        { path: "problem.xml", data: enc(polygonXml) },
        { path: "tests/01", data: enc("1 2\0\n") },
        { path: "tests/01.a", data: enc("3\n") },
        { path: "tests/02", data: enc(bigSecret) },
        { path: "tests/02.a", data: enc("ok\n") },
        { path: "statements/.pdf/english/problem.pdf", data: enc("%PDF-1.7 streamed") },
        { path: "solutions/main.cpp", data: enc("int main(){return 0;}") },
        { path: "solutions/wa.cpp", data: enc("int main(){return 1;}") },
        { path: "check.cpp", data: enc("// custom checker") },
        { path: "files/testlib.h", data: enc("// testlib") },
      ]);
      await writeFile(srcPath, polygonZip);

      const parsed = await parseAndNormalizeProblemZipFile(srcPath, dstPath, "Fallback", {
        shortName: "L",
        balloonColor: "#E11D48",
      });
      assert.equal(parsed.format, "polygon");
      assert.equal(parsed.title, "Streamed & Safe");
      assert.equal(parsed.timeLimitMs, 2500);
      assert.equal(parsed.memoryLimitMb, 256);
      assert.equal(parsed.cdpZipPath, dstPath);
      assert.ok(parsed.cdpZipBytes > 0);
      // NUL byte stripped for Postgres text/jsonb safety.
      assert.equal(parsed.samples.length, 1);
      assert.equal(parsed.samples[0].input, "1 2\n");
      assert.equal(parsed.modelSolutions.length, 2);

      const outBytes = new Uint8Array(await readFile(dstPath));
      const cdp = readZipEntries(outBytes);
      assert.equal(Buffer.from(cdp.get("data/sample/01.ans")!).toString("utf8"), "3\n");
      assert.equal(Buffer.from(cdp.get("data/secret/02.in")!).toString("utf8"), bigSecret);
      assert.equal(Buffer.from(cdp.get("problem_statement/problem.pdf")!).toString("utf8"), "%PDF-1.7 streamed");
      assert.match(Buffer.from(cdp.get("domjudge-problem.ini")!).toString("utf8"), /^short-name="L"$/m);
      assert.match(Buffer.from(cdp.get("domjudge-problem.ini")!).toString("utf8"), /^color="#E11D48"$/m);
      assert.match(Buffer.from(cdp.get("problem.yaml")!).toString("utf8"), /validation: custom/);
      assert.ok(cdp.has("output_validators/checker/run"));
      assert.ok(cdp.has("submissions/accepted/main.cpp"));
      assert.ok(cdp.has("submissions/wrong_answer/wa.cpp"));

      // Verify executable permission bit on output_validators/checker/run in the streamed ZIP.
      const outBuf = Buffer.from(outBytes);
      const runName = Buffer.from("output_validators/checker/run", "utf8");
      const cdStart = outBuf.readUInt32LE(outBuf.length - 6);
      const namePos = outBuf.indexOf(runName, cdStart);
      assert.ok(namePos > cdStart);
      const externalAttrs = outBuf.readUInt32LE(namePos - 46 + 38);
      assert.notEqual((externalAttrs >>> 16) & 0o111, 0);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("streams native CDP packages, writes statement PDF directly to disk when requested, and enforces ZIP bounds", async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "pxl-pkg-cdp-stream-"));
    const srcPath = path.join(tmpDir, "cdp-in.zip");
    const dstPath = path.join(tmpDir, "cdp-out.zip");
    const pdfPath = path.join(tmpDir, "statement.pdf");
    try {
      const cdpIn = buildZip([
        { path: "domjudge-problem.ini", data: enc('name="Native CDP"\ntimelimit="3"\n') },
        { path: "problem.yaml", data: enc('name: "Native CDP"\nlimits:\n  memory: 512\n') },
        { path: "data/sample/01.in", data: enc("5\n") },
        { path: "data/sample/01.ans", data: enc("25\n") },
        { path: "problem_statement/problem.en.pdf", data: enc("%PDF-1.7 cdp-disk") },
        { path: "submissions/accepted/main.cpp", data: enc("int main(){return 0;}") },
      ]);
      await writeFile(srcPath, cdpIn);

      const parsed = await parseAndNormalizeProblemZipFile(srcPath, dstPath, "Fallback", {
        shortName: "C",
        balloonColor: "#10B981",
        statementPdfDestPath: pdfPath,
      });

      assert.equal(parsed.format, "cdp");
      assert.equal(parsed.title, "Native CDP");
      assert.equal(parsed.timeLimitMs, 3000);
      assert.equal(parsed.memoryLimitMb, 512);
      assert.equal(parsed.hasStatementPdf, true);
      assert.equal(parsed.statementPdf, null);
      assert.equal(parsed.statementPdfPath, pdfPath);
      assert.equal(await readFile(pdfPath, "utf8"), "%PDF-1.7 cdp-disk");

      const outCdp = readZipEntries(new Uint8Array(await readFile(dstPath)));
      assert.equal(Buffer.from(outCdp.get("problem_statement/problem.en.pdf")!).toString("utf8"), "%PDF-1.7 cdp-disk");
      assert.match(Buffer.from(outCdp.get("domjudge-problem.ini")!).toString("utf8"), /^short-name="C"$/m);

      // Oversized Central Directory (>16 MB) must be rejected before allocation.
      const badCdPath = path.join(tmpDir, "oversized-cd.zip");
      const oversizedEocd = Buffer.alloc(22);
      oversizedEocd.writeUInt32LE(0x06054b50, 0);
      oversizedEocd.writeUInt16LE(1, 8);
      oversizedEocd.writeUInt16LE(1, 10);
      oversizedEocd.writeUInt32LE(17 * 1024 * 1024, 12);
      oversizedEocd.writeUInt32LE(0, 16);
      await writeFile(badCdPath, oversizedEocd);
      await assert.rejects(
        () => parseAndNormalizeProblemZipFile(badCdPath, dstPath, "Fallback"),
        /Central Directory/i,
      );

      // ZIP64 sentinel values must be rejected explicitly.
      const zip64Path = path.join(tmpDir, "zip64.zip");
      const zip64Eocd = Buffer.alloc(22);
      zip64Eocd.writeUInt32LE(0x06054b50, 0);
      zip64Eocd.writeUInt16LE(0xffff, 8);
      zip64Eocd.writeUInt16LE(0xffff, 10);
      zip64Eocd.writeUInt32LE(0xffffffff, 12);
      zip64Eocd.writeUInt32LE(0xffffffff, 16);
      await writeFile(zip64Path, zip64Eocd);
      await assert.rejects(
        () => parseAndNormalizeProblemZipFile(zip64Path, dstPath, "Fallback"),
        /ZIP64/i,
      );
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("ignores prototype keys in checker lookup and deduplicates colliding normalized test paths", async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "pxl-pkg-proto-"));
    const srcPath = path.join(tmpDir, "proto.zip");
    const dstPath = path.join(tmpDir, "proto-out.zip");
    try {
      const polygonXml = `<?xml version="1.0" encoding="utf-8"?>
<problem>
  <names><name language="english" value="Proto Checker"/></names>
  <judging>
    <testset name="tests">
      <time-limit>1000</time-limit>
      <memory-limit>268435456</memory-limit>
      <tests><test method="manual" sample="true"/></tests>
    </testset>
  </judging>
  <assets>
    <checker name="toString" type="testlib"/>
  </assets>
</problem>`;

      const polygonZip = buildZip([
        { path: "problem.xml", data: enc(polygonXml) },
        { path: "tests/1", data: enc("old\n") },
        { path: "tests/1.a", data: enc("old-ans\n") },
        { path: "tests/01", data: enc("new\n") },
        { path: "tests/01.a", data: enc("new-ans\n") },
        { path: "check.cpp", data: enc("// custom checker") },
        { path: "files/testlib.h", data: enc("// testlib") },
      ]);

      // In-memory path must not treat Object.prototype.toString as a float tolerance.
      const memParsed = parseAndNormalizeProblemZip(polygonZip, "Fallback");
      const memCdp = readZipEntries(memParsed.cdpZip);
      const memYaml = Buffer.from(memCdp.get("problem.yaml")!).toString("utf8");
      assert.doesNotMatch(memYaml, /native code|function toString/i);
      assert.match(memYaml, /validation: custom/);
      assert.ok(memCdp.has("output_validators/checker/run"));

      // Streaming path must also ignore prototype keys and deduplicate colliding test entry paths.
      await writeFile(srcPath, polygonZip);
      await parseAndNormalizeProblemZipFile(srcPath, dstPath, "Fallback");
      const outBytes = new Uint8Array(await readFile(dstPath));
      const streamCdp = readZipEntries(outBytes);
      const streamYaml = Buffer.from(streamCdp.get("problem.yaml")!).toString("utf8");
      assert.doesNotMatch(streamYaml, /native code|function toString/i);
      assert.match(streamYaml, /validation: custom/);
      assert.equal(Buffer.from(streamCdp.get("data/sample/01.in")!).toString("utf8"), "new\n");

      // Confirm no duplicate Central Directory entry names exist for data/sample/01.in.
      const buf = Buffer.from(outBytes);
      const needle = Buffer.from("data/sample/01.in", "utf8");
      const cdStart = buf.readUInt32LE(buf.length - 6);
      const firstHit = buf.indexOf(needle, cdStart);
      assert.ok(firstHit >= cdStart);
      assert.equal(buf.indexOf(needle, firstHit + needle.length), -1);

      // Aborted signal rejects and does not leave a partial output ZIP behind.
      const abortedPath = path.join(tmpDir, "aborted-out.zip");
      const ac = new AbortController();
      ac.abort();
      await assert.rejects(
        () => parseAndNormalizeProblemZipFile(srcPath, abortedPath, "Fallback", { signal: ac.signal }),
        (err: unknown) => err instanceof DOMException && err.name === "AbortError",
      );
      await assert.rejects(() => readFile(abortedPath));
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});
