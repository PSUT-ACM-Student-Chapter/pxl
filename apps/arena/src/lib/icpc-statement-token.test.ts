import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildPdfStreamResponse,
  buildSignedProblemsetPdfPath,
  buildSignedStatementPdfPath,
  computeProblemsetBookletVersion,
  mintStatementPdfToken,
  parseByteRange,
  verifyStatementPdfToken,
} from "./icpc-statement-token";

const SECRET = "test-signing-secret-at-least-32-bytes-long";

describe("icpc-statement-token", () => {
  it("mints deterministic 4h-quantized HMAC tokens across teams for CDN edge sharing and verifies them", () => {
    // 1_700_006_400 is an exact multiple of 14_400 (4h bucket boundary)
    const bucketStart = 1_700_006_400;
    const t1 = mintStatementPdfToken(
      { contestId: "c-1", target: "p-1", version: "3", nowSec: bucketStart + 10 },
      SECRET,
    );
    const t2 = mintStatementPdfToken(
      { contestId: "c-1", target: "p-1", version: "3", nowSec: bucketStart + 3 * 3600 + 59 * 60 },
      SECRET,
    );
    const tNextBucket = mintStatementPdfToken(
      { contestId: "c-1", target: "p-1", version: "3", nowSec: bucketStart + 4 * 3600 + 5 },
      SECRET,
    );
    assert.ok(t1);
    assert.equal(t1, t2); // quantized to same 4-hour bucket for 100% CDN hit sharing & stable ETags
    assert.notEqual(t1, tNextBucket);

    const verified = verifyStatementPdfToken(
      `${t1}.pdf`,
      { contestId: "c-1", target: "p-1", version: "3", nowSec: bucketStart + 1_000 },
      SECRET,
    );
    assert.equal(verified.ok, true);

    assert.ok(buildSignedStatementPdfPath("psut-2026", "p-1", t1).endsWith(".pdf"));
    assert.ok(buildSignedProblemsetPdfPath("psut-2026", t1).endsWith(".pdf"));
  });

  it("rejects tampered signatures, wrong contest/problem/version scope, and expired tokens", () => {
    const token = mintStatementPdfToken(
      { contestId: "c-1", target: "p-1", version: "2", ttlSec: 300, nowSec: 1_700_000_000 },
      SECRET,
    )!;

    // Tampered signature
    const tampered = `${token.slice(0, -2)}AA`;
    assert.equal(
      verifyStatementPdfToken(tampered, { contestId: "c-1", target: "p-1", version: "2", nowSec: 1_700_000_010 }, SECRET).ok,
      false,
    );

    // Wrong contest or problem or version
    assert.equal(
      verifyStatementPdfToken(token, { contestId: "c-2", target: "p-1", version: "2", nowSec: 1_700_000_010 }, SECRET).ok,
      false,
    );
    assert.equal(
      verifyStatementPdfToken(token, { contestId: "c-1", target: "p-2", version: "2", nowSec: 1_700_000_010 }, SECRET).ok,
      false,
    );
    assert.equal(
      verifyStatementPdfToken(token, { contestId: "c-1", target: "p-1", version: "3", nowSec: 1_700_000_010 }, SECRET).ok,
      false,
    );

    // Expired
    assert.equal(
      verifyStatementPdfToken(token, { contestId: "c-1", target: "p-1", version: "2", nowSec: 1_800_000_000 }, SECRET).ok,
      false,
    );

    // Fail-closed without secret
    assert.equal(mintStatementPdfToken({ contestId: "c-1", target: "p-1", version: "1" }, ""), null);
  });

  it("parses RFC 9110 byte ranges and serves HTTP 206 Partial Content & non-cacheable 416 errors", async () => {
    assert.deepEqual(parseByteRange(null, 100), { kind: "none" });
    assert.deepEqual(parseByteRange("bytes=0-9", 100), { kind: "single", start: 0, end: 9 });
    assert.deepEqual(parseByteRange("bytes=90-", 100), { kind: "single", start: 90, end: 99 });
    assert.deepEqual(parseByteRange("bytes=-10", 100), { kind: "single", start: 90, end: 99 });
    assert.deepEqual(parseByteRange("bytes=0-9999", 100), { kind: "single", start: 0, end: 99 });
    assert.deepEqual(parseByteRange("bytes=100-110", 100), { kind: "unsatisfiable" });
    assert.deepEqual(parseByteRange("bytes=50-10", 100), { kind: "unsatisfiable" });
    assert.deepEqual(parseByteRange("bytes=0-5, 10-15", 100), { kind: "none" });

    const payload = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const res206 = buildPdfStreamResponse(
      new Request("https://example.test/doc.pdf", { headers: { Range: "bytes=2-5" } }),
      payload,
      { "Content-Type": "application/pdf", "Cache-Control": "public, max-age=3600, immutable" },
    );
    assert.equal(res206.status, 206);
    assert.equal(res206.headers.get("content-range"), "bytes 2-5/10");
    assert.equal(res206.headers.get("accept-ranges"), "bytes");
    assert.equal(res206.headers.get("cache-control"), "public, max-age=3600, immutable");
    assert.deepEqual(new Uint8Array(await res206.arrayBuffer()), new Uint8Array([2, 3, 4, 5]));

    const res416 = buildPdfStreamResponse(
      new Request("https://example.test/doc.pdf", { headers: { Range: "bytes=99-120" } }),
      payload,
      { "Content-Type": "application/pdf", "Cache-Control": "public, max-age=3600, immutable" },
    );
    assert.equal(res416.status, 416);
    assert.equal(res416.headers.get("content-range"), "bytes */10");
    assert.equal(res416.headers.get("cache-control"), "no-store");
  });

  it("invalidates booklet version hash when contest header, problem title, PDF version, or fallback samples change", () => {
    const baseContest = { title: "PSUT ICPC 2026", startsAt: new Date("2026-10-10T09:00:00Z") };
    const baseProblems = [
      {
        id: "p1",
        letter: "A",
        title: "Alpha",
        statementPath: "/tmp/a.pdf",
        statementVersion: 1,
        timeLimitMs: 1000,
        memoryLimitMb: 256,
        samples: [],
      },
      {
        id: "p2",
        letter: "B",
        title: "Beta",
        statementPath: null,
        statementVersion: 1,
        timeLimitMs: 2000,
        memoryLimitMb: 512,
        samples: [{ input: "1\n", output: "2\n" }],
      },
    ];

    const v0 = computeProblemsetBookletVersion(baseProblems, baseContest);
    assert.equal(v0.length, 16);
    assert.equal(v0, computeProblemsetBookletVersion(baseProblems, baseContest));

    // Contest title or start time edits change hash
    assert.notEqual(v0, computeProblemsetBookletVersion(baseProblems, { ...baseContest, title: "PSUT ICPC Finals" }));
    assert.notEqual(
      v0,
      computeProblemsetBookletVersion(baseProblems, { ...baseContest, startsAt: new Date("2026-10-10T10:00:00Z") }),
    );
    // Problem title or statementVersion edits change hash
    assert.notEqual(
      v0,
      computeProblemsetBookletVersion([{ ...baseProblems[0], title: "Alpha Prime" }, baseProblems[1]], baseContest),
    );
    assert.notEqual(
      v0,
      computeProblemsetBookletVersion([{ ...baseProblems[0], statementVersion: 2 }, baseProblems[1]], baseContest),
    );
    // Fallback (no-PDF) problem sample edits change hash
    assert.notEqual(
      v0,
      computeProblemsetBookletVersion(
        [baseProblems[0], { ...baseProblems[1], samples: [{ input: "1\n", output: "3\n" }] }],
        baseContest,
      ),
    );
  });
});
