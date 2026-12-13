import assert from "node:assert/strict";
import test from "node:test";
import { batchFromStudentEmail } from "./batch";

test("batchFromStudentEmail parses standard 3-letter + 8-digit PSUT student emails", () => {
  assert.equal(batchFromStudentEmail("ahm20240123@std.psut.edu.jo", 2026), 2024);
  assert.equal(batchFromStudentEmail("  XYZ20210999@STD.PSUT.EDU.JO  ", 2026), 2021);
  assert.equal(batchFromStudentEmail("abc20000001@std.psut.edu.jo", 2026), 2000);
  assert.equal(batchFromStudentEmail("abc20260001@std.psut.edu.jo", 2026), 2026);
});

test("batchFromStudentEmail ignores non-student domains", () => {
  assert.equal(batchFromStudentEmail("ahm20240123@gmail.com", 2026), null);
  assert.equal(batchFromStudentEmail("ahm20240123@psut.edu.jo", 2026), null);
  assert.equal(batchFromStudentEmail("ahm20240123@fake.std.psut.edu.jo", 2026), null);
});

test("batchFromStudentEmail rejects malformed local parts and out-of-range years", () => {
  assert.equal(batchFromStudentEmail(null, 2026), null);
  assert.equal(batchFromStudentEmail("", 2026), null);
  assert.equal(batchFromStudentEmail("ab20240123@std.psut.edu.jo", 2026), null);
  assert.equal(batchFromStudentEmail("abcd20240123@std.psut.edu.jo", 2026), null);
  assert.equal(batchFromStudentEmail("20240123@std.psut.edu.jo", 2026), null);
  assert.equal(batchFromStudentEmail("ahm2024012@std.psut.edu.jo", 2026), null);
  assert.equal(batchFromStudentEmail("ahm202401234@std.psut.edu.jo", 2026), null);
  assert.equal(batchFromStudentEmail("ahm19990123@std.psut.edu.jo", 2026), null);
  assert.equal(batchFromStudentEmail("ahm20270123@std.psut.edu.jo", 2026), null);
  assert.equal(batchFromStudentEmail("ahm20240123@foo@std.psut.edu.jo", 2026), null);
});
