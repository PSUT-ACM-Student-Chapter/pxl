import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildQrSvgData } from "./icpc-qr";

describe("buildQrSvgData", () => {
  it("builds a non-empty square QR matrix and path for URLs", () => {
    const qr = buildQrSvgData("https://arena.psutacm.com/c/PSUT26");
    assert.ok(qr.size >= 25);
    assert.ok(qr.path.startsWith("M"));
    assert.ok(qr.path.includes("z"));
  });

  it("respects custom border sizes", () => {
    const noBorder = buildQrSvgData("https://arena.psutacm.com/c/PSUT26", { border: 0 });
    const withBorder = buildQrSvgData("https://arena.psutacm.com/c/PSUT26", { border: 4 });
    assert.equal(withBorder.size - noBorder.size, 8);
  });

  it("throws on empty input", () => {
    assert.throws(() => buildQrSvgData("   "));
  });
});
