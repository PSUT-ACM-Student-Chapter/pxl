import { encode } from "uqr";

export type QrEccLevel = "L" | "M" | "Q" | "H";

export type QrSvgData = {
  /** Number of modules per side (including quiet-zone border). */
  size: number;
  /** Compact SVG path string combining all dark modules. */
  path: string;
};

/**
 * Build a compact single-path SVG representation of an ISO/IEC 18004 QR code.
 * Uses a single `<path>` rather than hundreds of `<rect>` nodes so printing 100+
 * desk packets stays fast and lightweight.
 */
export function buildQrSvgData(
  value: string,
  options?: { ecc?: QrEccLevel; border?: number },
): QrSvgData {
  const input = value.trim();
  if (!input) {
    throw new Error("QR code value cannot be empty.");
  }
  const border = Math.max(0, Math.min(8, options?.border ?? 2));
  const result = encode(input, {
    ecc: options?.ecc ?? "M",
    border,
  });

  const parts: string[] = [];
  for (let y = 0; y < result.size; y++) {
    const row = result.data[y];
    if (!row) continue;
    let x = 0;
    while (x < result.size) {
      if (!row[x]) {
        x++;
        continue;
      }
      const startX = x;
      while (x < result.size && row[x]) {
        x++;
      }
      const runLen = x - startX;
      parts.push(`M${startX} ${y}h${runLen}v1h-${runLen}z`);
    }
  }

  return {
    size: result.size,
    path: parts.join(""),
  };
}
