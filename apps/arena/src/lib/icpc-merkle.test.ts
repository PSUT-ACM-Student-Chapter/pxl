import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { LocalCasStore } from "./cas";
import {
  buildContestSnapshotRoot,
  diffProblemRevisions,
  ingestCdpZipToCas,
} from "./icpc-merkle";
import { buildZip } from "./icpc-package";

function makeSampleCdpZip(extraFiles?: Record<string, string>) {
  const entries = new Map<string, Uint8Array>([
    ["problem.yaml", Buffer.from("name: Two Sum\nvalidator_flags: float_tolerance 1e-6\n")],
    ["problem_statement/problem.pdf", Buffer.from("%PDF-1.4 statement v1")],
    ["data/sample/01.in", Buffer.from("1 2\n")],
    ["data/sample/01.ans", Buffer.from("3\n")],
    ["data/secret/01.in", Buffer.from("10 20\n")],
    ["data/secret/01.ans", Buffer.from("30\n")],
    ["data/secret/02.in", Buffer.from("100 200\n")],
    ["data/secret/02.ans", Buffer.from("300\n")],
  ]);
  for (const [k, v] of Object.entries(extraFiles ?? {})) {
    entries.set(k, Buffer.from(v));
  }
  return buildZip(entries);
}

describe("icpc-merkle 4-level Merkle DAG", () => {
  it("ingests a CDP zip into CAS and preserves judgeSpecHash across PDF-only updates", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "pxl-merkle-test-"));
    try {
      const cas = new LocalCasStore(dir);
      const rev1 = await ingestCdpZipToCas(cas, makeSampleCdpZip(), {
        problemId: "prob-1",
        revision: 1,
        timeLimitMs: 2000,
        memoryLimitMb: 256,
      });

      assert.equal(rev1.manifest.totalTestcases, 3);
      assert.equal(rev1.manifest.checker.kind, "default");
      assert.equal(rev1.manifest.checker.flags, "float_tolerance 1e-6");
      assert.ok(rev1.manifest.statementPdfHash);

      // Update ONLY the PDF statement: judgeSpecHash MUST stay identical (memoization preserved!)
      const rev2 = await ingestCdpZipToCas(
        cas,
        makeSampleCdpZip({ "problem_statement/problem.pdf": "%PDF-1.4 statement v2 fixed typo" }),
        {
          problemId: "prob-1",
          revision: 2,
          timeLimitMs: 2000,
          memoryLimitMb: 256,
        },
      );

      assert.equal(rev2.manifest.judgeSpecHash, rev1.manifest.judgeSpecHash);
      assert.notEqual(rev2.manifest.statementPdfHash, rev1.manifest.statementPdfHash);

      const pdfDiff = diffProblemRevisions(rev1, rev2);
      assert.equal(pdfDiff.judgeSpecChanged, false);
      assert.equal(pdfDiff.statementChanged, true);
      // Only the new manifest + new PDF blob changed!
      assert.equal(pdfDiff.addedHashes.length, 2);

      // Add 1 secret testcase: only new .in, .ans, secret group node, and manifest change!
      const rev3 = await ingestCdpZipToCas(
        cas,
        makeSampleCdpZip({
          "problem_statement/problem.pdf": "%PDF-1.4 statement v2 fixed typo",
          "data/secret/03.in": "500 600\n",
          "data/secret/03.ans": "1100\n",
        }),
        {
          problemId: "prob-1",
          revision: 3,
          timeLimitMs: 2000,
          memoryLimitMb: 256,
        },
      );

      assert.equal(rev3.manifest.totalTestcases, 4);
      const tcDiff = diffProblemRevisions(rev2, rev3);
      assert.equal(tcDiff.judgeSpecChanged, true);
      assert.equal(tcDiff.statementChanged, false);
      assert.equal(tcDiff.addedHashes.length, 4); // manifest + secret group + 03.in + 03.ans
      assert.ok(tcDiff.unchangedCount >= 8); // sample group + sample 01 + secret 01 & 02 + PDF reused

      const snapA = await buildContestSnapshotRoot(cas, {
        contestId: "c-1",
        revision: 1,
        problems: [
          { letter: "B", manifestSha256: rev3.manifestHash },
          { letter: "A", manifestSha256: rev1.manifestHash },
        ],
      });
      const snapB = await buildContestSnapshotRoot(cas, {
        contestId: "c-1",
        revision: 1,
        problems: [
          { letter: "A", manifestSha256: rev1.manifestHash },
          { letter: "B", manifestSha256: rev3.manifestHash },
        ],
      });
      assert.equal(snapA.rootHash, snapB.rootHash);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("auto-detects testlib.h vs ICPC custom checker protocols in output_validators/", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "pxl-merkle-chk-"));
    try {
      const cas = new LocalCasStore(dir);
      const testlibRev = await ingestCdpZipToCas(
        cas,
        makeSampleCdpZip({
          "output_validators/checker/checker.cpp": '#include "testlib.h"\nint main(int argc, char** argv){ registerTestlibCmd(argc, argv); quitf(_ok, "ok"); }\n',
          "output_validators/checker/testlib.h": "// testlib stub\n",
        }),
        { problemId: "prob-tl", revision: 1, timeLimitMs: 2000, memoryLimitMb: 256 },
      );
      assert.equal(testlibRev.manifest.checker.kind, "custom");
      if (testlibRev.manifest.checker.kind === "custom") {
        assert.equal(testlibRev.manifest.checker.protocol, "testlib");
        assert.equal(testlibRev.manifest.checker.files.length, 2);
      }

      const icpcRev = await ingestCdpZipToCas(
        cas,
        makeSampleCdpZip({
          "output_validators/val/validator.cpp": "#include <iostream>\nint main(){ return 42; }\n",
        }),
        { problemId: "prob-icpc", revision: 1, timeLimitMs: 2000, memoryLimitMb: 256 },
      );
      assert.equal(icpcRev.manifest.checker.kind, "custom");
      if (icpcRev.manifest.checker.kind === "custom") {
        assert.equal(icpcRev.manifest.checker.protocol, "icpc");
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
