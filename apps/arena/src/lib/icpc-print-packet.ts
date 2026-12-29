import { degrees, PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";
import { encode } from "uqr";
import {
  formatPacketDeskLabel,
  formatPacketHeaderLocation,
  formatPacketWatermark,
} from "@/lib/icpc-print-packet-format";
import { buildDeskQrUrl } from "@/lib/icpc-runner-utils";

export { formatPacketDeskLabel, formatPacketHeaderLocation, formatPacketWatermark };

export type PacketTeamInput = {
  id: string;
  name: string;
  affiliation: string | null;
  category: string;
  lab: string | null;
  seat: string | null;
  loginUsername: string;
  passcode: string;
  members: Array<{ displayName: string; email: string | null }>;
};

export type PacketProblemInput = {
  id: string;
  letter: string;
  title: string;
  balloonColor: string;
  balloonLabel: string;
  timeLimitMs: number;
  memoryLimitMb: number;
  samples: Array<{ name: string; input: string; output: string }>;
  pdfBytes?: Uint8Array | null;
};

export type PrintPacketPdfOptions = {
  contest: {
    slug: string;
    title: string;
    startsAtLabel: string;
  };
  baseUrl: string;
  loginUrl: string;
  teams: readonly PacketTeamInput[];
  problems: readonly PacketProblemInput[];
  hideLabSeat: boolean;
  problemsetOnly: boolean;
  includeProblemPages: boolean;
  includeFullStatements: boolean;
  duplexBlankBack: boolean;
  watermark: boolean;
  omitLoginQr?: boolean;
};

/**
 * Transliterate common Unicode punctuation and strip characters outside WinAnsi
 * so pdf-lib's StandardFonts never throw an encoding error on arbitrary user text.
 * By default newlines are collapsed to spaces (single-line safe); pass preserveNewlines: true
 * only when the caller splits on "\n" before passing each line to pdf-lib.
 */
export function sanitizePdfText(raw: string, opts?: { preserveNewlines?: boolean }): string {
  const preserveNewlines = Boolean(opts?.preserveNewlines);
  const normalized = raw
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, "  ")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u2022|\u00B7/g, " - ")
    .replace(/\u2192/g, "->")
    .replace(/\u2026/g, "...")
    .replace(/\u00A0/g, " ");
  let out = "";
  for (let i = 0; i < normalized.length; i++) {
    const code = normalized.charCodeAt(i);
    if (code === 10) {
      out += preserveNewlines ? "\n" : " ";
    } else if ((code >= 32 && code <= 126) || (code >= 160 && code <= 255)) {
      out += normalized[i];
    } else if (code < 32 || (code >= 127 && code < 160)) {
      out += " ";
    } else {
      out += "?";
    }
  }
  return out;
}

function parseHexColor(hex: string): ReturnType<typeof rgb> {
  const clean = hex.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
    const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
    const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
    return rgb(r, g, b);
  }
  return rgb(0.2, 0.2, 0.2);
}

const A4_W = 595.28;
const A4_H = 841.89;
const MARGIN = 46;

function truncateToWidth(font: PDFFont, text: string, size: number, maxWidth: number): string {
  const safe = sanitizePdfText(text);
  if (font.widthOfTextAtSize(safe, size) <= maxWidth) return safe;
  let lo = 0;
  let hi = safe.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const candidate = `${safe.slice(0, mid)}...`;
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return `${safe.slice(0, lo)}...`;
}

/** Draw single-line text (e.g. credentials) by shrinking font size to fit instead of truncating. */
function drawFittedSingleLine(
  page: PDFPage,
  font: PDFFont,
  text: string,
  opts: { x: number; y: number; maxWidth: number; startSize: number; minSize: number; color: ReturnType<typeof rgb> },
): void {
  const safe = sanitizePdfText(text);
  let size = opts.startSize;
  const fullWidth = font.widthOfTextAtSize(safe, size);
  if (fullWidth > opts.maxWidth && fullWidth > 0) {
    size = Math.max(opts.minSize, (opts.startSize * opts.maxWidth) / fullWidth);
  }
  const rendered = font.widthOfTextAtSize(safe, size) <= opts.maxWidth
    ? safe
    : truncateToWidth(font, safe, size, opts.maxWidth);
  page.drawText(rendered, { x: opts.x, y: opts.y, size, font, color: opts.color });
}

export const MAX_PRINT_PACKET_PAGES = 2_500;

export class PrintPacketLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PrintPacketLimitError";
  }
}

function wrapText(font: PDFFont, text: string, size: number, maxWidth: number, maxLines = 4): string[] {
  const safe = sanitizePdfText(text);
  const words = safe.split(/\s+/).filter(Boolean);
  if (words.length === 0 || maxLines <= 0) return [];
  const lines: string[] = [];
  let current = "";
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const next = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) <= maxWidth) {
      current = next;
    } else if (lines.length === maxLines - 1) {
      // On the last allowed line, fit as much of the remaining text as possible with ellipsis.
      const remaining = [current, ...words.slice(i)].filter(Boolean).join(" ");
      lines.push(truncateToWidth(font, remaining, size, maxWidth));
      return lines;
    } else {
      if (current) lines.push(current);
      current = font.widthOfTextAtSize(word, size) <= maxWidth ? word : truncateToWidth(font, word, size, maxWidth);
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(truncateToWidth(font, current, size, maxWidth));
  }
  return lines;
}

type QrMatrix = ReadonlyArray<ReadonlyArray<boolean>>;

function encodeQrMatrix(value: string): QrMatrix {
  return encode(value, { ecc: "M", border: 1 }).data;
}

function drawQrMatrixOnPage(page: PDFPage, modules: QrMatrix, x: number, y: number, size: number): void {
  const count = modules.length;
  if (count <= 0) return;
  const cell = size / count;
  page.drawRectangle({ x, y, width: size, height: size, color: rgb(1, 1, 1) });
  for (let row = 0; row < count; row++) {
    const rowData = modules[row];
    const rectY = y + (count - 1 - row) * cell;
    let col = 0;
    while (col < count) {
      if (!rowData[col]) {
        col++;
        continue;
      }
      const startCol = col;
      while (col < count && rowData[col]) col++;
      const runLen = col - startCol;
      page.drawRectangle({
        x: x + startCol * cell,
        y: rectY,
        width: runLen * cell + 0.08,
        height: cell + 0.08,
        color: rgb(0, 0, 0),
      });
    }
  }
}

function drawQrOnPage(page: PDFPage, value: string, x: number, y: number, size: number): void {
  drawQrMatrixOnPage(page, encodeQrMatrix(value), x, y, size);
}

function drawWatermark(page: PDFPage, fontBold: PDFFont, text: string): void {
  const { width, height } = page.getSize();
  const safe = sanitizePdfText(text).slice(0, 56);
  const size = 28;
  const textW = fontBold.widthOfTextAtSize(safe, size);
  const angleRad = (30 * Math.PI) / 180;
  page.drawText(safe, {
    x: width / 2 - (textW / 2) * Math.cos(angleRad),
    y: height / 2 - (textW / 2) * Math.sin(angleRad),
    size,
    font: fontBold,
    color: rgb(0.55, 0.55, 0.55),
    opacity: 0.14,
    rotate: degrees(30),
  });
}

function addFallbackProblemPage(
  doc: PDFDocument,
  contestTitle: string,
  problem: PacketProblemInput,
  fonts: { sans: PDFFont; bold: PDFFont; mono: PDFFont; monoBold: PDFFont },
  watermarkText: string | null,
): void {
  const page = doc.addPage([A4_W, A4_H]);
  if (watermarkText) drawWatermark(page, fonts.monoBold, watermarkText);
  const contentW = A4_W - MARGIN * 2;
  let y = A4_H - MARGIN;

  page.drawText(truncateToWidth(fonts.mono, `${contestTitle.toUpperCase()} - PROBLEM ${problem.letter}`, 9, contentW), {
    x: MARGIN,
    y: y - 10,
    size: 9,
    font: fonts.mono,
    color: rgb(0.35, 0.35, 0.35),
  });
  y -= 28;
  page.drawText(truncateToWidth(fonts.bold, `${problem.letter}. ${problem.title}`, 18, contentW - 140), {
    x: MARGIN,
    y,
    size: 18,
    font: fonts.bold,
    color: rgb(0, 0, 0),
  });

  const metaLines = [
    `Time limit: ${(problem.timeLimitMs / 1000).toFixed(1)}s`,
    `Memory limit: ${problem.memoryLimitMb} MB`,
    `Balloon: ${problem.balloonLabel}`,
  ];
  metaLines.forEach((line, idx) => {
    const safe = sanitizePdfText(line);
    const w = fonts.mono.widthOfTextAtSize(safe, 9);
    page.drawText(safe, {
      x: A4_W - MARGIN - w,
      y: A4_H - MARGIN - 12 - idx * 12,
      size: 9,
      font: fonts.mono,
      color: rgb(0.2, 0.2, 0.2),
    });
  });

  y -= 18;
  page.drawLine({
    start: { x: MARGIN, y },
    end: { x: A4_W - MARGIN, y },
    thickness: 1.5,
    color: rgb(0, 0, 0),
  });

  y -= 26;
  const noteLines = wrapText(
    fonts.sans,
    "No Polygon PDF statement was attached to this problem package. Full statement text is available inside PXL IDE or via HTML print mode.",
    10.5,
    contentW,
    3,
  );
  for (const line of noteLines) {
    page.drawText(line, { x: MARGIN, y, size: 10.5, font: fonts.sans, color: rgb(0.3, 0.3, 0.3) });
    y -= 15;
  }

  if (problem.samples.length > 0 && y > 160) {
    y -= 14;
    page.drawText("EXAMPLES", { x: MARGIN, y, size: 10, font: fonts.monoBold, color: rgb(0, 0, 0) });
    y -= 14;
    const halfW = contentW / 2;
    for (const s of problem.samples.slice(0, 4)) {
      if (y < 120) break;
      const inLines = sanitizePdfText(s.input, { preserveNewlines: true }).split("\n").slice(0, 8);
      const outLines = sanitizePdfText(s.output, { preserveNewlines: true }).split("\n").slice(0, 8);
      const rowLines = Math.max(inLines.length, outLines.length, 1);
      const boxH = Math.max(30, rowLines * 11 + 14);
      if (y - boxH < MARGIN) break;

      page.drawRectangle({ x: MARGIN, y: y - boxH, width: halfW, height: boxH, borderWidth: 0.75, borderColor: rgb(0, 0, 0) });
      page.drawRectangle({ x: MARGIN + halfW, y: y - boxH, width: halfW, height: boxH, borderWidth: 0.75, borderColor: rgb(0, 0, 0) });
      inLines.forEach((l, i) => {
        page.drawText(truncateToWidth(fonts.mono, l, 8.5, halfW - 12), {
          x: MARGIN + 6,
          y: y - 13 - i * 11,
          size: 8.5,
          font: fonts.mono,
          color: rgb(0, 0, 0),
        });
      });
      outLines.forEach((l, i) => {
        page.drawText(truncateToWidth(fonts.mono, l, 8.5, halfW - 12), {
          x: MARGIN + halfW + 6,
          y: y - 13 - i * 11,
          size: 8.5,
          font: fonts.mono,
          color: rgb(0, 0, 0),
        });
      });
      y -= boxH + 6;
    }
  }
}

/**
 * Build a merged print-ready PDF containing real original Polygon PDF statements
 * (embedded once as shared XObjects across collated team packets to stay lightweight in RAM/size).
 */
export async function buildPrintPacketPdf(options: PrintPacketPdfOptions): Promise<Uint8Array> {
  const outDoc = await PDFDocument.create();
  outDoc.setTitle(sanitizePdfText(`${options.contest.title} - Print Packets`));
  outDoc.setProducer("PXL Arena");

  const sans = await outDoc.embedFont(StandardFonts.Helvetica);
  const bold = await outDoc.embedFont(StandardFonts.HelveticaBold);
  const mono = await outDoc.embedFont(StandardFonts.Courier);
  const monoBold = await outDoc.embedFont(StandardFonts.CourierBold);
  const fonts = { sans, bold, mono, monoBold };

  const shouldIncludeStatements = options.problemsetOnly || options.includeFullStatements;

  // Problemset-only mode: merge original Polygon PDFs directly via copyPages (100% native pages).
  if (options.problemsetOnly) {
    for (const prob of options.problems) {
      if (prob.pdfBytes && prob.pdfBytes.byteLength > 0) {
        try {
          const src = await PDFDocument.load(prob.pdfBytes, { ignoreEncryption: true });
          const copied = await outDoc.copyPages(src, src.getPageIndices());
          for (const p of copied) outDoc.addPage(p);
          continue;
        } catch {
          // Fall back to summary page if a single PDF is malformed.
        }
      }
      addFallbackProblemPage(outDoc, options.contest.title, prob, fonts, null);
    }
    if (outDoc.getPageCount() === 0) {
      const p = outDoc.addPage([A4_W, A4_H]);
      p.drawText("No problems available to print.", { x: MARGIN, y: A4_H - MARGIN - 20, size: 12, font: sans });
    }
    return outDoc.save({ useObjectStreams: true });
  }

  // Pre-embed each problem's Polygon PDF pages ONCE as shared Form XObjects so N teams share 1 copy.
  // Pages without a /Contents stream (blank pages in some PDFs) cannot be embedded by pdf-lib's
  // PDFPageEmbedder, so represent them directly as sized blank pages to preserve exact pagination.
  type EmbeddedPageSlot =
    | { kind: "embedded"; page: Awaited<ReturnType<PDFDocument["embedPages"]>>[number]; rotation: ReturnType<PDFPage["getRotation"]> }
    | { kind: "blank"; width: number; height: number; rotation: ReturnType<PDFPage["getRotation"]> };
  type EmbeddedProblem = {
    problem: PacketProblemInput;
    pages: EmbeddedPageSlot[] | null;
  };
  const embeddedProblems: EmbeddedProblem[] = [];
  if (shouldIncludeStatements) {
    for (const prob of options.problems) {
      if (prob.pdfBytes && prob.pdfBytes.byteLength > 0) {
        try {
          const src = await PDFDocument.load(prob.pdfBytes, { ignoreEncryption: true });
          const srcPages = src.getPages();
          if (srcPages.length > 0) {
            const slots: EmbeddedPageSlot[] = [];
            const embeddableIndices: number[] = [];
            const embeddablePages: PDFPage[] = [];
            const embeddableRotations: Array<ReturnType<PDFPage["getRotation"]>> = [];
            for (let idx = 0; idx < srcPages.length; idx++) {
              const p = srcPages[idx];
              const { width, height } = p.getSize();
              const rotation = p.getRotation();
              if (p.node.Contents()) {
                embeddableIndices.push(idx);
                embeddablePages.push(p);
                embeddableRotations.push(rotation);
                slots.push({ kind: "blank", width, height, rotation }); // placeholder filled below
              } else {
                slots.push({ kind: "blank", width, height, rotation });
              }
            }
            if (embeddablePages.length > 0) {
              const embedded = await outDoc.embedPages(embeddablePages);
              for (let i = 0; i < embeddableIndices.length; i++) {
                slots[embeddableIndices[i]] = {
                  kind: "embedded",
                  page: embedded[i],
                  rotation: embeddableRotations[i],
                };
              }
            }
            embeddedProblems.push({ problem: prob, pages: slots });
            continue;
          }
        } catch {
          // Fall back cleanly if PDF cannot be loaded or embedded.
        }
      }
      embeddedProblems.push({ problem: prob, pages: null });
    }
  }

  const contentW = A4_W - MARGIN * 2;
  const loginQrMatrix =
    options.teams.length > 0 && !options.omitLoginQr ? encodeQrMatrix(options.loginUrl) : null;

  const statementPagesPerTeam = options.includeFullStatements
    ? embeddedProblems.reduce((sum, item) => sum + (item.pages && item.pages.length > 0 ? item.pages.length : 1), 0)
    : 0;
  const pagesPerTeam = (options.duplexBlankBack ? 3 : 2) + statementPagesPerTeam;
  const projectedTotalPages = options.teams.length * pagesPerTeam;
  if (projectedTotalPages > MAX_PRINT_PACKET_PAGES) {
    throw new PrintPacketLimitError(
      `This packet would generate ${projectedTotalPages} pages (max ${MAX_PRINT_PACKET_PAGES}). Filter by lab or print a Problemset Booklet separately.`,
    );
  }

  for (let teamIdx = 0; teamIdx < options.teams.length; teamIdx++) {
    if (teamIdx > 0 && teamIdx % 10 === 0) {
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
    const team = options.teams[teamIdx];
    const deskLabel = formatPacketDeskLabel(team.lab, team.seat, options.hideLabSeat);
    const headerLoc = formatPacketHeaderLocation(team.lab, team.seat, options.hideLabSeat);
    const watermarkText = options.watermark
      ? formatPacketWatermark(team.name, team.lab, team.seat, options.hideLabSeat)
      : null;

    // PAGE 1: Safe Outer Cover (zero secrets)
    const cover = outDoc.addPage([A4_W, A4_H]);
    let y = A4_H - MARGIN;
    cover.drawText("PSUT ACM STUDENT CHAPTER - ICPC CONTEST PACKET", {
      x: MARGIN,
      y: y - 10,
      size: 9,
      font: mono,
      color: rgb(0.38, 0.38, 0.38),
    });
    y -= 34;
    cover.drawText(truncateToWidth(bold, options.contest.title, 22, contentW), {
      x: MARGIN,
      y,
      size: 22,
      font: bold,
      color: rgb(0, 0, 0),
    });
    y -= 18;
    cover.drawText(truncateToWidth(sans, `Starts: ${options.contest.startsAtLabel}`, 11, contentW), {
      x: MARGIN,
      y,
      size: 11,
      font: sans,
      color: rgb(0.28, 0.28, 0.28),
    });
    y -= 14;
    cover.drawLine({ start: { x: MARGIN, y }, end: { x: A4_W - MARGIN, y }, thickness: 2, color: rgb(0, 0, 0) });

    // Center block: optional Desk box + Team Name + Members
    let centerY = A4_H * 0.58;
    if (deskLabel) {
      const label = "ASSIGNED DESK";
      const labelW = mono.widthOfTextAtSize(label, 10);
      cover.drawText(label, {
        x: (A4_W - labelW) / 2,
        y: centerY + 62,
        size: 10,
        font: mono,
        color: rgb(0.4, 0.4, 0.4),
      });
      const safeDesk = truncateToWidth(bold, deskLabel, 26, contentW - 48);
      const deskTextW = bold.widthOfTextAtSize(safeDesk, 26);
      const boxW = Math.min(contentW, Math.max(240, deskTextW + 52));
      const boxH = 62;
      const boxX = (A4_W - boxW) / 2;
      cover.drawRectangle({
        x: boxX,
        y: centerY - 8,
        width: boxW,
        height: boxH,
        borderWidth: 3,
        borderColor: rgb(0, 0, 0),
      });
      cover.drawText(safeDesk, {
        x: (A4_W - deskTextW) / 2,
        y: centerY + 14,
        size: 26,
        font: bold,
        color: rgb(0, 0, 0),
      });
      centerY -= 56;
    }

    const teamTitle = truncateToWidth(bold, team.name, 24, contentW);
    const teamTitleW = bold.widthOfTextAtSize(teamTitle, 24);
    cover.drawText(teamTitle, {
      x: (A4_W - teamTitleW) / 2,
      y: centerY,
      size: 24,
      font: bold,
      color: rgb(0, 0, 0),
    });
    centerY -= 22;

    if (team.affiliation) {
      const aff = truncateToWidth(sans, team.affiliation, 13, contentW);
      const affW = sans.widthOfTextAtSize(aff, 13);
      cover.drawText(aff, {
        x: (A4_W - affW) / 2,
        y: centerY,
        size: 13,
        font: sans,
        color: rgb(0.35, 0.35, 0.35),
      });
      centerY -= 18;
    }
    if (team.members.length > 0) {
      const membersStr = team.members.map((m) => m.displayName).join(" - ");
      const memLines = wrapText(sans, membersStr, 11, contentW - 40, 2);
      for (const line of memLines) {
        const lw = sans.widthOfTextAtSize(line, 11);
        cover.drawText(line, {
          x: (A4_W - lw) / 2,
          y: centerY,
          size: 11,
          font: sans,
          color: rgb(0.35, 0.35, 0.35),
        });
        centerY -= 15;
      }
    }

    // Bottom footer on cover: Login URL + warning + Runner Desk QR
    const footerTopY = MARGIN + 106;
    cover.drawLine({
      start: { x: MARGIN, y: footerTopY },
      end: { x: A4_W - MARGIN, y: footerTopY },
      thickness: 2,
      color: rgb(0, 0, 0),
    });
    const qrBoxW = 166;
    const qrBoxH = 88;
    const qrBoxX = A4_W - MARGIN - qrBoxW;
    const qrBoxY = MARGIN;
    cover.drawRectangle({
      x: qrBoxX,
      y: qrBoxY,
      width: qrBoxW,
      height: qrBoxH,
      borderWidth: 1,
      borderColor: rgb(0, 0, 0),
    });
    drawQrOnPage(
      cover,
      buildDeskQrUrl(options.baseUrl, options.contest.slug, team.id, options.hideLabSeat ? null : team.lab),
      qrBoxX + 6,
      qrBoxY + 6,
      76,
    );
    cover.drawText("RUNNER DESK QR", {
      x: qrBoxX + 88,
      y: qrBoxY + 58,
      size: 7.5,
      font: monoBold,
      color: rgb(0, 0, 0),
    });
    const qrHint = wrapText(mono, "Staff scan to confirm balloon delivery", 7, 72, 4);
    qrHint.forEach((l, i) => {
      cover.drawText(l, {
        x: qrBoxX + 88,
        y: qrBoxY + 46 - i * 9,
        size: 7,
        font: mono,
        color: rgb(0.35, 0.35, 0.35),
      });
    });

    const leftFooterW = contentW - qrBoxW - 14;
    cover.drawText("CONTEST LOGIN URL", {
      x: MARGIN,
      y: footerTopY - 22,
      size: 8.5,
      font: monoBold,
      color: rgb(0.35, 0.35, 0.35),
    });
    cover.drawText(truncateToWidth(monoBold, options.loginUrl, 11.5, leftFooterW), {
      x: MARGIN,
      y: footerTopY - 38,
      size: 11.5,
      font: monoBold,
      color: rgb(0, 0, 0),
    });
    const doNotTurn = wrapText(
      sans,
      "DO NOT TURN THIS PAGE UNTIL THE CONTEST STARTS. Your login credentials and problem statements are printed inside.",
      9,
      leftFooterW,
      3,
    );
    doNotTurn.forEach((l, i) => {
      cover.drawText(l, {
        x: MARGIN,
        y: footerTopY - 58 - i * 12,
        size: 9,
        font: sans,
        color: rgb(0.35, 0.35, 0.35),
      });
    });

    // OPTIONAL DUPLEX BLANK BACK PAGE
    if (options.duplexBlankBack) {
      const blank = outDoc.addPage([A4_W, A4_H]);
      const msg = "INTENTIONALLY LEFT BLANK FOR DUPLEX PRINTING";
      const mw = mono.widthOfTextAtSize(msg, 9);
      blank.drawText(msg, {
        x: (A4_W - mw) / 2,
        y: A4_H / 2,
        size: 9,
        font: mono,
        color: rgb(0.75, 0.75, 0.75),
      });
    }

    // PAGE 2 (INSIDE): Confidential Credentials & Problemset Summary
    const creds = outDoc.addPage([A4_W, A4_H]);
    if (watermarkText) drawWatermark(creds, monoBold, watermarkText);
    let cy = A4_H - MARGIN;
    creds.drawText("CONFIDENTIAL - TEAM CREDENTIALS", {
      x: MARGIN,
      y: cy - 10,
      size: 9,
      font: mono,
      color: rgb(0.38, 0.38, 0.38),
    });
    cy -= 30;
    creds.drawText(truncateToWidth(bold, team.name, 18, contentW - 140), {
      x: MARGIN,
      y: cy,
      size: 18,
      font: bold,
      color: rgb(0, 0, 0),
    });
    if (headerLoc) {
      const safeLoc = truncateToWidth(monoBold, headerLoc, 11, 160);
      const lw = monoBold.widthOfTextAtSize(safeLoc, 11);
      creds.drawText(safeLoc, {
        x: A4_W - MARGIN - lw,
        y: cy + 2,
        size: 11,
        font: monoBold,
        color: rgb(0, 0, 0),
      });
    }
    cy -= 12;
    creds.drawLine({ start: { x: MARGIN, y: cy }, end: { x: A4_W - MARGIN, y: cy }, thickness: 2, color: rgb(0, 0, 0) });

    // Username & Passcode Boxes
    cy -= 78;
    const credBoxW = (contentW - 14) / 2;
    const credBoxH = 62;
    creds.drawRectangle({ x: MARGIN, y: cy, width: credBoxW, height: credBoxH, borderWidth: 1.5, borderColor: rgb(0, 0, 0) });
    creds.drawText("TEAM USERNAME", { x: MARGIN + 12, y: cy + 44, size: 8.5, font: mono, color: rgb(0.38, 0.38, 0.38) });
    drawFittedSingleLine(creds, monoBold, team.loginUsername, {
      x: MARGIN + 12,
      y: cy + 16,
      maxWidth: credBoxW - 24,
      startSize: 17,
      minSize: 8.5,
      color: rgb(0, 0, 0),
    });

    const passX = MARGIN + credBoxW + 14;
    const printablePasscode =
      !team.passcode || team.passcode === "••••••••" ? "[UNAVAILABLE - REGENERATE]" : team.passcode;
    creds.drawRectangle({ x: passX, y: cy, width: credBoxW, height: credBoxH, borderWidth: 1.5, borderColor: rgb(0, 0, 0) });
    creds.drawText("DESK PASSCODE", { x: passX + 12, y: cy + 44, size: 8.5, font: mono, color: rgb(0.38, 0.38, 0.38) });
    drawFittedSingleLine(creds, monoBold, printablePasscode, {
      x: passX + 12,
      y: cy + 16,
      maxWidth: credBoxW - 24,
      startSize: 17,
      minSize: 8.5,
      color: rgb(0, 0, 0),
    });

    // How to sign in + Login QR
    cy -= 92;
    const signBoxH = 76;
    creds.drawRectangle({
      x: MARGIN,
      y: cy,
      width: contentW,
      height: signBoxH,
      color: rgb(0.97, 0.97, 0.97),
      borderWidth: 0.8,
      borderColor: rgb(0.6, 0.6, 0.6),
    });
    const omitLoginQr = Boolean(options.omitLoginQr);
    if (!omitLoginQr) {
      const loginQrX = A4_W - MARGIN - 134;
      creds.drawRectangle({
        x: loginQrX,
        y: cy + 6,
        width: 128,
        height: 64,
        color: rgb(1, 1, 1),
        borderWidth: 0.8,
        borderColor: rgb(0, 0, 0),
      });
      if (loginQrMatrix) {
        drawQrMatrixOnPage(creds, loginQrMatrix, loginQrX + 4, cy + 10, 56);
      }
      creds.drawText("SCAN FOR", { x: loginQrX + 66, y: cy + 42, size: 7.5, font: monoBold, color: rgb(0, 0, 0) });
      creds.drawText("LAB LOGIN", { x: loginQrX + 66, y: cy + 32, size: 7.5, font: monoBold, color: rgb(0, 0, 0) });
    }

    const signInLines = wrapText(
      sans,
      `How to sign in: Open ${options.loginUrl} on your lab PC${omitLoginQr ? "" : " (or scan the QR)"} and enter your Username & Passcode above - or sign in with any teammate's Arena account.`,
      9.5,
      omitLoginQr ? contentW - 20 : contentW - 154,
      4,
    );
    signInLines.forEach((l, i) => {
      creds.drawText(l, { x: MARGIN + 10, y: cy + 54 - i * 13, size: 9.5, font: sans, color: rgb(0.15, 0.15, 0.15) });
    });

    // Problemset Summary Table
    if (options.includeProblemPages && options.problems.length > 0) {
      cy -= 26;
      creds.drawText("PROBLEMSET SUMMARY", { x: MARGIN, y: cy, size: 10, font: monoBold, color: rgb(0, 0, 0) });
      cy -= 10;

      const cols = [32, contentW - 32 - 64 - 68 - 90, 64, 68, 90];
      const headers = ["#", "Problem Title", "Time", "Memory", "Balloon"];
      const rowH = 20;

      // Header row
      creds.drawRectangle({
        x: MARGIN,
        y: cy - rowH,
        width: contentW,
        height: rowH,
        color: rgb(0.93, 0.93, 0.93),
        borderWidth: 0.75,
        borderColor: rgb(0, 0, 0),
      });
      let cx = MARGIN;
      headers.forEach((h, idx) => {
        if (idx > 0) {
          creds.drawLine({ start: { x: cx, y: cy }, end: { x: cx, y: cy - rowH }, thickness: 0.75, color: rgb(0, 0, 0) });
        }
        creds.drawText(h, { x: cx + 6, y: cy - 13.5, size: 8.5, font: bold, color: rgb(0, 0, 0) });
        cx += cols[idx];
      });
      cy -= rowH;

      for (const prob of options.problems) {
        if (cy - rowH < MARGIN + 24) break;
        creds.drawRectangle({
          x: MARGIN,
          y: cy - rowH,
          width: contentW,
          height: rowH,
          borderWidth: 0.75,
          borderColor: rgb(0, 0, 0),
        });
        let px = MARGIN;
        const cells = [
          prob.letter,
          prob.title,
          `${(prob.timeLimitMs / 1000).toFixed(1)}s`,
          `${prob.memoryLimitMb} MB`,
          prob.balloonLabel,
        ];
        cells.forEach((val, idx) => {
          if (idx > 0) {
            creds.drawLine({ start: { x: px, y: cy }, end: { x: px, y: cy - rowH }, thickness: 0.75, color: rgb(0, 0, 0) });
          }
          if (idx === 4) {
            creds.drawCircle({
              x: px + 10,
              y: cy - rowH / 2,
              size: 4,
              color: parseHexColor(prob.balloonColor),
              borderWidth: 0.6,
              borderColor: rgb(0, 0, 0),
            });
            creds.drawText(truncateToWidth(sans, val, 8.5, cols[idx] - 22), {
              x: px + 18,
              y: cy - 13.5,
              size: 8.5,
              font: sans,
              color: rgb(0, 0, 0),
            });
          } else {
            const cellFont = idx === 0 ? monoBold : idx === 1 ? sans : mono;
            creds.drawText(truncateToWidth(cellFont, val, 8.5, cols[idx] - 10), {
              x: px + 6,
              y: cy - 13.5,
              size: 8.5,
              font: cellFont,
              color: rgb(0, 0, 0),
            });
          }
          px += cols[idx];
        });
        cy -= rowH;
      }

      creds.drawText("Full statements and sample test cases are also loaded automatically inside PXL IDE.", {
        x: MARGIN,
        y: Math.max(MARGIN, cy - 16),
        size: 8.5,
        font: sans,
        color: rgb(0.38, 0.38, 0.38),
      });
    }

    // PAGES 3+: Original Polygon PDF Statements (shared XObjects, crisp vector output)
    if (options.includeFullStatements) {
      for (const item of embeddedProblems) {
        if (item.pages && item.pages.length > 0) {
          for (const slot of item.pages) {
            if (slot.kind === "embedded") {
              const page = outDoc.addPage([slot.page.width, slot.page.height]);
              page.drawPage(slot.page, { x: 0, y: 0, width: slot.page.width, height: slot.page.height });
              if (slot.rotation.angle !== 0) page.setRotation(slot.rotation);
              if (watermarkText) drawWatermark(page, monoBold, watermarkText);
            } else {
              const page = outDoc.addPage([slot.width, slot.height]);
              if (slot.rotation.angle !== 0) page.setRotation(slot.rotation);
              if (watermarkText) drawWatermark(page, monoBold, watermarkText);
            }
          }
        } else {
          addFallbackProblemPage(outDoc, options.contest.title, item.problem, fonts, watermarkText);
        }
      }
    }
  }

  if (outDoc.getPageCount() === 0) {
    const p = outDoc.addPage([A4_W, A4_H]);
    p.drawText("No teams matched this filter.", { x: MARGIN, y: A4_H - MARGIN - 20, size: 12, font: sans });
  }

  return outDoc.save({ useObjectStreams: true });
}
