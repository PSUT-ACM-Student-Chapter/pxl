import { dateTimeFmt } from "@/components/format";
import { currentUser } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import {
  getIcpcContestBySlug,
  getPrintablePacketData,
  hasIcpcPermission,
  readProblemStatementPdf,
  UUID_RE,
} from "@/lib/icpc";
import { buildPrintPacketPdf, PrintPacketLimitError } from "@/lib/icpc-print-packet";

const MAX_CONCURRENT_PDF_BUILDS = 1;
const MAX_TOTAL_INPUT_PDF_BYTES = 40 * 1024 * 1024; // 40 MB combined source Polygon PDFs
const MAX_TEAMS_PER_COLLATED_PDF = 250;

const globalForPdfGate = globalThis as typeof globalThis & {
  __pxlActivePrintPdfBuilds?: number;
};

function parseBoolParam(raw: string | null, defaultValue: boolean): boolean {
  if (raw === null) return defaultValue;
  if (raw === "1" || raw === "true") return true;
  if (raw === "0" || raw === "false") return false;
  return defaultValue;
}

/**
 * GET /api/icpc/[slug]/print-pdf
 * Generates a print-ready merged PDF using each problem's original Polygon `statement.pdf`,
 * optionally collated with team cover sheets, duplex blank backs, credentials & QR codes,
 * problemset summary tables, and watermarks.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const user = await currentUser();
  if (!user) {
    return new Response("Unauthorized", { status: 401, headers: { "Cache-Control": "private, no-store" } });
  }

  const contest = await getIcpcContestBySlug(slug);
  if (!contest) {
    return new Response("Contest not found", { status: 404, headers: { "Cache-Control": "private, no-store" } });
  }
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return new Response("Forbidden", { status: 403, headers: { "Cache-Control": "private, no-store" } });
  }

  const url = new URL(request.url);
  const rawTeamId = url.searchParams.get("team")?.trim() || undefined;
  if (rawTeamId && !UUID_RE.test(rawTeamId)) {
    return new Response("Invalid team filter", { status: 400, headers: { "Cache-Control": "private, no-store" } });
  }
  const teamId = rawTeamId;
  const lab = url.searchParams.get("lab") || undefined;
  const hideLabSeat = parseBoolParam(url.searchParams.get("hideLabSeat"), false);
  const problemsetOnly = parseBoolParam(url.searchParams.get("problemsetOnly"), false);
  const includeProblemPages = parseBoolParam(url.searchParams.get("includeProblemPages"), true);
  const includeFullStatements = parseBoolParam(url.searchParams.get("includeFullStatements"), true);
  const duplexBlankBack = parseBoolParam(url.searchParams.get("duplexBlankBack"), true);
  const watermark = parseBoolParam(url.searchParams.get("watermark"), true);
  const omitLoginQr = parseBoolParam(url.searchParams.get("omitLoginQr"), false);
  const download = parseBoolParam(url.searchParams.get("download"), false);

  const activeNow = globalForPdfGate.__pxlActivePrintPdfBuilds ?? 0;
  if (activeNow >= MAX_CONCURRENT_PDF_BUILDS) {
    return new Response("Another packet PDF is currently building. Please retry in a few seconds.", {
      status: 503,
      headers: { "Cache-Control": "private, no-store", "Retry-After": "3" },
    });
  }
  globalForPdfGate.__pxlActivePrintPdfBuilds = activeNow + 1;

  try {
    const [data, origin] = await Promise.all([
      getPrintablePacketData(contest.id, {
        teamId,
        lab,
        includeTeams: !problemsetOnly,
        includeStatements: false,
      }),
      baseUrl(),
    ]);

    if (!problemsetOnly && data.teams.length > MAX_TEAMS_PER_COLLATED_PDF) {
      return new Response(
        `Too many teams (${data.teams.length}) for a single collated PDF (max ${MAX_TEAMS_PER_COLLATED_PDF}). Filter by lab to print in batches.`,
        { status: 413, headers: { "Cache-Control": "private, no-store" } },
      );
    }

    const needPdfs = problemsetOnly || includeFullStatements;
    const pdfList: Array<Uint8Array | null> = [];
    let totalInputPdfBytes = 0;
    for (const p of data.problems) {
      if (!needPdfs || !p.hasStatementPdf) {
        pdfList.push(null);
        continue;
      }
      const buf = await readProblemStatementPdf(contest.id, p.id, p.statementVersion);
      if (buf) {
        totalInputPdfBytes += buf.byteLength;
        if (totalInputPdfBytes > MAX_TOTAL_INPUT_PDF_BYTES) {
          return new Response("Combined Polygon PDF size exceeds the 40 MB generation limit.", {
            status: 413,
            headers: { "Cache-Control": "private, no-store" },
          });
        }
      }
      pdfList.push(buf);
    }

    const cleanOrigin = origin.replace(/\/+$/, "");
    const loginUrl = `${cleanOrigin}/c/${encodeURIComponent(contest.shortCode)}`;

    const pdfBytes = await buildPrintPacketPdf({
      contest: {
        slug: contest.slug,
        title: contest.title,
        startsAtLabel: dateTimeFmt.format(contest.startsAt),
      },
      baseUrl: cleanOrigin,
      loginUrl,
      teams: data.teams,
      problems: data.problems.map((p, idx) => ({
        id: p.id,
        letter: p.letter,
        title: p.title,
        balloonColor: p.balloonColor,
        balloonLabel: p.balloonLabel,
        timeLimitMs: p.timeLimitMs,
        memoryLimitMb: p.memoryLimitMb,
        samples: p.samples,
        pdfBytes: pdfList[idx],
      })),
      hideLabSeat,
      problemsetOnly,
      includeProblemPages,
      includeFullStatements,
      duplexBlankBack,
      watermark,
      omitLoginQr,
    });

    const safeSlug = contest.slug.replace(/[^a-zA-Z0-9_-]/g, "") || "contest";
    const filename = problemsetOnly ? `${safeSlug}-problemset.pdf` : `${safeSlug}-packets.pdf`;
    const body: ArrayBuffer =
      pdfBytes.buffer instanceof ArrayBuffer &&
      pdfBytes.byteOffset === 0 &&
      pdfBytes.byteLength === pdfBytes.buffer.byteLength
        ? pdfBytes.buffer
        : pdfBytes.slice().buffer;

    return new Response(body, {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${filename}"`,
        "Content-Security-Policy": "default-src 'none'; object-src 'self'; frame-ancestors 'self'",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    if (err instanceof PrintPacketLimitError) {
      return new Response(err.message, {
        status: 413,
        headers: { "Cache-Control": "private, no-store" },
      });
    }
    console.error("[icpc/print-pdf] failed to generate PDF packet:", err instanceof Error ? err.message : "unknown error");
    return new Response("Failed to generate print packet PDF.", {
      status: 500,
      headers: { "Cache-Control": "private, no-store" },
    });
  } finally {
    globalForPdfGate.__pxlActivePrintPdfBuilds = Math.max(0, (globalForPdfGate.__pxlActivePrintPdfBuilds ?? 1) - 1);
  }
}
