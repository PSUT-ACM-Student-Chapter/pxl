import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { degrees, PDFDocument } from "pdf-lib";
import {
  buildPrintPacketPdf,
  formatPacketDeskLabel,
  formatPacketHeaderLocation,
  formatPacketWatermark,
  sanitizePdfText,
} from "./icpc-print-packet";

describe("icpc-print-packet", () => {
  it("formats desk labels, headers, and watermarks cleanly and omits them when hideLabSeat is enabled", () => {
    assert.equal(formatPacketDeskLabel("Lab 301", "PC-05", false), "Lab 301 · PC-05");
    assert.equal(formatPacketDeskLabel("Lab 301", null, false), "Lab 301");
    assert.equal(formatPacketDeskLabel(null, "PC-05", false), "PC-05");
    assert.equal(formatPacketDeskLabel(null, null, false), "Unassigned Lab · Unassigned Seat");
    assert.equal(formatPacketDeskLabel("Lab 301", "PC-05", true), null);
    assert.equal(formatPacketDeskLabel(null, null, true), null);

    assert.equal(formatPacketHeaderLocation("Lab 301", "PC-05", false), "Lab 301 / PC-05");
    assert.equal(formatPacketHeaderLocation(null, null, false), "— / —");
    assert.equal(formatPacketHeaderLocation("Lab 301", "PC-05", true), null);

    assert.equal(formatPacketWatermark("Alpha", "Lab 301", "PC-05", false), "ALPHA · LAB 301 · PC-05");
    assert.equal(formatPacketWatermark("Alpha", null, null, false), "ALPHA");
    assert.equal(formatPacketWatermark("Alpha", "Lab 301", "PC-05", true), "ALPHA");
  });

  it("sanitizes non-WinAnsi characters, CRLF, tabs, and newlines safely for pdf-lib standard fonts", () => {
    assert.equal(sanitizePdfText("A · B — C → D… “hi”"), 'A  -  B - C -> D... "hi"');
    assert.equal(sanitizePdfText("Team فريق 🚀"), "Team ???? ??");
    assert.equal(sanitizePdfText("line1\r\nline2\tcol"), "line1 line2  col");
    assert.equal(sanitizePdfText("line1\r\nline2\tcol", { preserveNewlines: true }), "line1\nline2  col");
  });

  it("merges original Polygon PDF statements, preserves rotation, and handles blank/malformed PDFs & CRLF/tab text", async () => {
    const samplePdf = await PDFDocument.create();
    const p1 = samplePdf.addPage([595, 842]);
    p1.drawText("Problem A Statement");
    p1.setRotation(degrees(90));
    // Second page intentionally left blank (no /Contents stream) to verify blank-page safety.
    samplePdf.addPage([595, 842]);
    const polygonPdfBytes = await samplePdf.save();

    const team = {
      id: "t1",
      name: "PSUT\tCoders\r\nTeam",
      affiliation: "PSUT\nUniversity",
      category: "official",
      lab: "Lab 301",
      seat: "PC-05",
      loginUsername: "very_long_team_username_2026_psut_icpc",
      passcode: "••••••••",
      members: [{ displayName: "Alice\tBob", email: null }],
    };

    const problemA = {
      id: "p1",
      letter: "A",
      title: "Sample\tProblem\r\nA",
      balloonColor: "#ef4444",
      balloonLabel: "Red",
      timeLimitMs: 2000,
      memoryLimitMb: 256,
      samples: [{ name: "01", input: "1\t2\r\n3\t4\r\n", output: "3\r\n7\r\n" }],
      pdfBytes: polygonPdfBytes,
    };

    // Malformed PDF bytes should fall back cleanly to the fallback summary + CRLF/tab sample page
    const problemB = {
      id: "p2",
      letter: "B",
      title: "Fallback\tProblem",
      balloonColor: "#3b82f6",
      balloonLabel: "Blue",
      timeLimitMs: 1000,
      memoryLimitMb: 256,
      samples: [{ name: "01", input: "10\t20\r\n30\r\n", output: "60\r\n" }],
      pdfBytes: new Uint8Array([1, 2, 3, 4]),
    };

    // Collated packet: Cover (1) + Duplex Blank (1) + Credentials (1) + 2 Polygon pages + 1 fallback page = 6 pages
    const collatedBytes = await buildPrintPacketPdf({
      contest: { slug: "test-contest", title: "Test\tContest\r\n2026", startsAtLabel: "10 Dec, 10:00" },
      baseUrl: "https://arena.psutacm.com",
      loginUrl: "https://arena.psutacm.com/c/TEST",
      teams: [team],
      problems: [problemA, problemB],
      hideLabSeat: true,
      problemsetOnly: false,
      includeProblemPages: true,
      includeFullStatements: true,
      duplexBlankBack: true,
      watermark: true,
    });
    const collatedDoc = await PDFDocument.load(collatedBytes);
    assert.equal(collatedDoc.getPageCount(), 6);
    assert.equal(collatedDoc.getPage(3).getRotation().angle, 90);

    // Problemset-only booklet: 2 native Polygon PDF pages + 1 fallback page = 3 pages
    const bookletBytes = await buildPrintPacketPdf({
      contest: { slug: "test-contest", title: "Test Contest", startsAtLabel: "10 Dec, 10:00" },
      baseUrl: "https://arena.psutacm.com",
      loginUrl: "https://arena.psutacm.com/c/TEST",
      teams: [],
      problems: [problemA, problemB],
      hideLabSeat: true,
      problemsetOnly: true,
      includeProblemPages: false,
      includeFullStatements: true,
      duplexBlankBack: false,
      watermark: false,
    });
    const bookletDoc = await PDFDocument.load(bookletBytes);
    assert.equal(bookletDoc.getPageCount(), 3);
  });

  it("omits the contestant login QR on Page 2 when omitLoginQr is enabled for camera-less lab PCs", async () => {
    const team = {
      id: "t1",
      name: "Lab PC Team",
      affiliation: "PSUT",
      category: "official",
      lab: "Lab 301",
      seat: "PC-12",
      loginUsername: "team01",
      passcode: "SECRET-42",
      members: [{ displayName: "Student A", email: null }],
    };
    const common = {
      contest: { slug: "test-contest", title: "Test Contest", startsAtLabel: "10 Dec, 10:00" },
      baseUrl: "https://arena.psutacm.com",
      loginUrl: "https://arena.psutacm.com/c/TEST",
      teams: [team],
      problems: [],
      hideLabSeat: false,
      problemsetOnly: false,
      includeProblemPages: false,
      includeFullStatements: false,
      duplexBlankBack: false,
      watermark: false,
    };

    const withQrBytes = await buildPrintPacketPdf({ ...common, omitLoginQr: false });
    const withoutQrBytes = await buildPrintPacketPdf({ ...common, omitLoginQr: true });

    const withQrDoc = await PDFDocument.load(withQrBytes);
    const withoutQrDoc = await PDFDocument.load(withoutQrBytes);
    assert.equal(withQrDoc.getPageCount(), 2);
    assert.equal(withoutQrDoc.getPageCount(), 2);
    // Omitting the Page 2 login QR drops hundreds of QR vector drawing ops, shrinking the PDF noticeably.
    assert.ok(withoutQrBytes.byteLength < withQrBytes.byteLength);
  });
});
