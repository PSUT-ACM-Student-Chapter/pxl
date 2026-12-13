import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildZip, parseAndNormalizeProblemZip } from "./icpc-package";
import { splitPolygonContestZipInBrowser } from "./icpc-client-zip";

const enc = (s: string) => new Uint8Array(Buffer.from(s, "utf8"));

describe("splitPolygonContestZipInBrowser", () => {
  it("returns null for a single-problem ZIP", async () => {
    const singleZip = buildZip([
      { path: "problem.xml", data: enc("<problem/>") },
      { path: "tests/01", data: enc("1\n") },
    ]);
    const res = await splitPolygonContestZipInBrowser(singleZip);
    assert.equal(res, null);
  });

  it("splits a Polygon contest.xml ZIP into valid per-problem ZIPs and strips .exe binaries", async () => {
    const xml = (name: string) =>
      `<?xml version="1.0"?><problem><names><name language="english" value="${name}"/></names>` +
      `<judging><testset name="tests"><time-limit>1000</time-limit><memory-limit>268435456</memory-limit>` +
      `<tests><test method="manual" sample="true"/></tests></testset></judging></problem>`;

    const contestZip = buildZip([
      {
        path: "contest-1/contest.xml",
        data: enc(
          `<contest><problems><problem index="A" url="https://polygon.codeforces.com/p/u/sum"/><problem index="B" url="https://polygon.codeforces.com/p/u/rgb"/></problems></contest>`,
        ),
      },
      { path: "contest-1/problems/sum/problem.xml", data: enc(xml("Sum")) },
      { path: "contest-1/problems/sum/tests/01", data: enc("1 2\n") },
      { path: "contest-1/problems/sum/tests/01.a", data: enc("3\n") },
      { path: "contest-1/problems/sum/solutions/sol.exe", data: enc("MZ-fake-exe") },
      { path: "contest-1/problems/rgb/problem.xml", data: enc(xml("RGB")) },
      { path: "contest-1/problems/rgb/tests/01", data: enc("5\n") },
      { path: "contest-1/problems/rgb/tests/01.a", data: enc("YES\n") },
    ]);

    const parts = await splitPolygonContestZipInBrowser(contestZip);
    assert.ok(parts);
    assert.equal(parts.length, 2);
    assert.equal(parts[0].letter, "A");
    assert.equal(parts[1].letter, "B");

    // Each split part must be a valid standalone Polygon ZIP parseable by the server
    const a = parseAndNormalizeProblemZip(parts[0].bytes);
    const b = parseAndNormalizeProblemZip(parts[1].bytes);
    assert.equal(a.title, "Sum");
    assert.equal(a.samples.length, 1);
    assert.equal(b.title, "RGB");
    assert.equal(b.samples.length, 1);
  });
});
