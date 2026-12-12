import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  checkPrintRateLimit,
  estimatePrintPages,
  MAX_PRINT_CODE_BYTES,
  MAX_PRINT_LINES,
  MAX_PRINTS_PER_TEAM_PER_CONTEST,
  PRINT_COOLDOWN_SEC,
  sanitizePrintFilename,
  validatePrintRequest,
} from "./icpc-print-rules";

describe("icpc-print-rules", () => {
  it("validates normal source code, normalizes CRLF, and estimates pages", () => {
    const res = validatePrintRequest({
      code: "int main() {\r\n  return 0;\r\n}\r\n",
      filename: "Problem C.cpp",
      language: "cpp",
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.lineCount, 3);
      assert.equal(res.pages, 1);
      assert.equal(res.filename, "Problem C.cpp");
      assert.equal(res.language, "cpp");
      assert.equal(res.code.includes("\r"), false);
    }
    assert.equal(estimatePrintPages(61), 2);
  });

  it("rejects empty, oversized byte count, and oversized line count payloads", () => {
    assert.equal(validatePrintRequest({ code: "   \n\t  " }).ok, false);
    assert.equal(validatePrintRequest({ code: "a".repeat(MAX_PRINT_CODE_BYTES + 1) }).ok, false);
    assert.equal(validatePrintRequest({ code: "x\n".repeat(MAX_PRINT_LINES + 1) }).ok, false);
  });

  it("sanitizes unsafe filenames cleanly", () => {
    assert.equal(sanitizePrintFilename("../../etc/passwd", "cpp"), ".._.._etc_passwd");
    assert.equal(sanitizePrintFilename("///", "python"), "solution.py");
    assert.equal(sanitizePrintFilename("..", "java"), "solution.java");
    assert.equal(sanitizePrintFilename("", "python"), "solution.py");
  });

  it("enforces per-team cooldown and contest-wide print cap", () => {
    const now = 1_000_000;
    assert.deepEqual(checkPrintRateLimit(null, 0, now), { ok: true });
    const tooSoon = checkPrintRateLimit(now - 20_000, 1, now);
    assert.equal(tooSoon.ok, false);
    if (!tooSoon.ok) {
      assert.equal(tooSoon.retryAfterSec, PRINT_COOLDOWN_SEC - 20);
    }
    assert.deepEqual(checkPrintRateLimit(now - 65_000, 1, now), { ok: true });
    const capped = checkPrintRateLimit(now - 120_000, MAX_PRINTS_PER_TEAM_PER_CONTEST, now);
    assert.equal(capped.ok, false);
  });
});
