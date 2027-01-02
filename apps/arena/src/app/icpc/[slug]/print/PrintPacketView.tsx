"use client";

import { useEffect, useMemo, useState } from "react";
import { QrCode } from "@/components/QrCode";
import {
  formatPacketDeskLabel,
  formatPacketHeaderLocation,
  formatPacketWatermark,
} from "@/lib/icpc-print-packet-format";
import { escapeCsvCell } from "@/lib/icpc-analytics";
import { buildDeskQrUrl } from "@/lib/icpc-runner-utils";
import { renderStatementLatexToHtml, type IcpcProblemStatement } from "@/lib/icpc-statement";

export type PrintableTeam = {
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

export type PrintableProblem = {
  id: string;
  letter: string;
  title: string;
  balloonColor: string;
  balloonLabel: string;
  timeLimitMs: number;
  memoryLimitMb: number;
  samples: Array<{ name: string; input: string; output: string }>;
  hasStatementPdf?: boolean;
  statement?: IcpcProblemStatement | null;
};

type PreRenderedProblem = PrintableProblem & {
  renderedHtml: {
    rawHtml?: string;
    legend?: string;
    input?: string;
    output?: string;
    interaction?: string;
    scoring?: string;
    notes?: string;
  } | null;
};

function PrintableProblemPages({
  contestTitle,
  problems,
  watermark,
  watermarkText,
  omitTrailingPageBreak = false,
}: {
  contestTitle: string;
  problems: PreRenderedProblem[];
  watermark: boolean;
  watermarkText?: string;
  omitTrailingPageBreak?: boolean;
}) {
  return (
    <>
      {problems.map((p, idx) => {
        const isLastProblem = omitTrailingPageBreak && idx === problems.length - 1;
        return (
        <section
          key={p.id}
          className={`relative ${isLastProblem ? "break-after-auto" : "break-after-page"} border-2 border-black bg-white p-10 text-black print:border-0 print:p-0`}
        >
          {watermark && watermarkText && (
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0 overflow-hidden flex items-center justify-center opacity-[0.05] select-none"
            >
              <p className="-rotate-30 whitespace-nowrap font-mono text-4xl font-black tracking-widest">
                {watermarkText}
              </p>
            </div>
          )}

          <div className="relative z-10 space-y-5">
            {/* Problem Header */}
            <div className="break-after-avoid flex flex-wrap items-start justify-between gap-3 border-b-2 border-black pb-3">
              <div>
                <p className="font-mono text-xs uppercase tracking-wider text-neutral-600">
                  {contestTitle} · PROBLEM {p.letter}
                </p>
                <h3 className="text-2xl font-bold tracking-tight">
                  {p.letter}. {p.title}
                </h3>
              </div>
              <div className="text-right font-mono text-xs space-y-0.5">
                <p>
                  <strong>Time limit:</strong> {(p.timeLimitMs / 1000).toFixed(1)}s
                </p>
                <p>
                  <strong>Memory limit:</strong> {p.memoryLimitMb} MB
                </p>
                <p className="inline-flex items-center gap-1.5">
                  <span
                    className="icpc-print-exact inline-block h-2.5 w-2.5 rounded-full border border-black"
                    style={{ backgroundColor: p.balloonColor }}
                  />
                  <span>{p.balloonLabel}</span>
                </p>
              </div>
            </div>

            {/* Full Statement Body (pre-rendered once via useMemo) */}
            {p.renderedHtml ? (
              p.renderedHtml.rawHtml ? (
                <div
                  className="space-y-3 text-sm leading-relaxed"
                  dangerouslySetInnerHTML={{ __html: p.renderedHtml.rawHtml }}
                />
              ) : (
                <div className="space-y-4 text-sm leading-relaxed">
                  {p.renderedHtml.legend && (
                    <div
                      className="space-y-2"
                      dangerouslySetInnerHTML={{ __html: p.renderedHtml.legend }}
                    />
                  )}
                  {p.renderedHtml.input && (
                    <div className="space-y-1">
                      <h4 className="break-after-avoid font-mono text-xs font-bold uppercase tracking-wider border-b border-neutral-300 pb-0.5">
                        Input
                      </h4>
                      <div
                        className="space-y-2"
                        dangerouslySetInnerHTML={{ __html: p.renderedHtml.input }}
                      />
                    </div>
                  )}
                  {p.renderedHtml.output && (
                    <div className="space-y-1">
                      <h4 className="break-after-avoid font-mono text-xs font-bold uppercase tracking-wider border-b border-neutral-300 pb-0.5">
                        Output
                      </h4>
                      <div
                        className="space-y-2"
                        dangerouslySetInnerHTML={{ __html: p.renderedHtml.output }}
                      />
                    </div>
                  )}
                  {p.renderedHtml.interaction && (
                    <div className="space-y-1">
                      <h4 className="break-after-avoid font-mono text-xs font-bold uppercase tracking-wider border-b border-neutral-300 pb-0.5">
                        Interaction
                      </h4>
                      <div
                        className="space-y-2"
                        dangerouslySetInnerHTML={{ __html: p.renderedHtml.interaction }}
                      />
                    </div>
                  )}
                  {p.renderedHtml.scoring && (
                    <div className="space-y-1">
                      <h4 className="break-after-avoid font-mono text-xs font-bold uppercase tracking-wider border-b border-neutral-300 pb-0.5">
                        Scoring
                      </h4>
                      <div
                        className="space-y-2"
                        dangerouslySetInnerHTML={{ __html: p.renderedHtml.scoring }}
                      />
                    </div>
                  )}
                  {p.renderedHtml.notes && (
                    <div className="space-y-1">
                      <h4 className="break-after-avoid font-mono text-xs font-bold uppercase tracking-wider border-b border-neutral-300 pb-0.5">
                        Note
                      </h4>
                      <div
                        className="space-y-2"
                        dangerouslySetInnerHTML={{ __html: p.renderedHtml.notes }}
                      />
                    </div>
                  )}
                </div>
              )
            ) : (
              <p className="border border-dashed border-neutral-400 bg-neutral-50 p-3 text-xs text-neutral-600">
                Full text statement was not included in this package (PDF-only). View or print the PDF statement in PXL IDE or Admin Studio.
              </p>
            )}

            {/* Sample Tests Table */}
            {p.samples.length > 0 && (
              <div className="space-y-2 pt-2">
                <h4 className="break-after-avoid font-mono text-xs font-bold uppercase tracking-wider">Examples</h4>
                <table className="w-full table-fixed border-collapse border border-black font-mono text-xs">
                  <thead>
                    <tr className="icpc-print-exact bg-neutral-100 text-left">
                      <th className="w-1/2 border border-black px-2.5 py-1">Standard Input</th>
                      <th className="w-1/2 border border-black px-2.5 py-1">Standard Output</th>
                    </tr>
                  </thead>
                  <tbody>
                    {p.samples.map((s) => (
                      <tr key={s.name} className="align-top break-inside-avoid">
                        <td className="border border-black p-2 whitespace-pre-wrap break-words">{s.input}</td>
                        <td className="border border-black p-2 whitespace-pre-wrap break-words">{s.output}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
        );
      })}
    </>
  );
}

export function PrintPacketView({
  contest,
  teams,
  problems,
  baseUrl,
  loginUrl,
  autoPrint,
  labs,
  totalTeamCount,
  selectedLab,
  selectedTeamId,
}: {
  contest: { slug: string; title: string; shortCode: string; startsAtLabel: string; idePolicy: string };
  teams: PrintableTeam[];
  problems: PrintableProblem[];
  baseUrl: string;
  loginUrl: string;
  autoPrint: boolean;
  labs: string[];
  totalTeamCount: number;
  selectedLab: string | null;
  selectedTeamId: string | null;
}) {
  const problemsWithPdfCount = problems.filter((p) => p.hasStatementPdf).length;
  const allUnassignedLabSeat = teams.length > 0 && teams.every((t) => !t.lab?.trim() && !t.seat?.trim());

  const [includeProblemPages, setIncludeProblemPages] = useState(true);
  const [includeFullStatements, setIncludeFullStatements] = useState(true);
  const [usePolygonPdfs, setUsePolygonPdfs] = useState(problemsWithPdfCount > 0);
  const [hideLabSeat, setHideLabSeat] = useState(allUnassignedLabSeat);
  const [problemsetOnly, setProblemsetOnly] = useState(false);
  const [duplexBlankBack, setDuplexBlankBack] = useState(true);
  const [watermark, setWatermark] = useState(true);
  const [omitLoginQr, setOmitLoginQr] = useState(false);
  const [allowLargeHtmlBatch, setAllowLargeHtmlBatch] = useState(false);

  const polygonPdfModeActive =
    usePolygonPdfs && problemsWithPdfCount > 0 && (problemsetOnly || includeFullStatements);
  const needsHtmlBatchGuard =
    !problemsetOnly &&
    !polygonPdfModeActive &&
    includeFullStatements &&
    problems.length > 0 &&
    teams.length > 50 &&
    !allowLargeHtmlBatch;

  const renderedProblems = useMemo<PreRenderedProblem[]>(() => {
    if (polygonPdfModeActive) {
      return problems.map((p) => ({ ...p, renderedHtml: null }));
    }
    return problems.map((p) => {
      const st = p.statement;
      if (!st) return { ...p, renderedHtml: null };
      if (st.format === "html" && st.html) {
        return { ...p, renderedHtml: { rawHtml: st.html } };
      }
      return {
        ...p,
        renderedHtml: {
          legend: st.legend ? renderStatementLatexToHtml(st.legend, st.images) : undefined,
          input: st.input ? renderStatementLatexToHtml(st.input, st.images) : undefined,
          output: st.output ? renderStatementLatexToHtml(st.output, st.images) : undefined,
          interaction: st.interaction ? renderStatementLatexToHtml(st.interaction, st.images) : undefined,
          scoring: st.scoring ? renderStatementLatexToHtml(st.scoring, st.images) : undefined,
          notes: st.notes ? renderStatementLatexToHtml(st.notes, st.images) : undefined,
        },
      };
    });
  }, [problems, polygonPdfModeActive]);

  const canPrint = problemsetOnly ? problems.length > 0 : teams.length > 0;
  const pdfOnlyProblems = problems.filter((p) => !p.statement && p.hasStatementPdf);
  const missingPdfProblems = problems.filter((p) => !p.hasStatementPdf);

  useEffect(() => {
    if (!autoPrint || teams.length === 0 || polygonPdfModeActive) return;
    const t = setTimeout(() => window.print(), 350);
    return () => clearTimeout(t);
  }, [autoPrint, teams.length, polygonPdfModeActive]);

  function downloadCsv() {
    const header = "Team Name,Affiliation,Category,Lab,Seat,Username,Passcode,Login URL\n";
    const escape = (v: string) => escapeCsvCell(v);
    const rows = teams
      .map((t) =>
        [
          t.name,
          t.affiliation ?? "",
          t.category,
          t.lab ?? "",
          t.seat ?? "",
          t.loginUsername,
          t.passcode,
          loginUrl,
        ]
          .map(escape)
          .join(","),
      )
      .join("\n");
    const blob = new Blob([header + rows], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${contest.slug}-credentials.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  const encodedSlug = encodeURIComponent(contest.slug);

  const buildPolygonPdfUrl = (download: boolean) => {
    const params = new URLSearchParams();
    if (selectedTeamId) params.set("team", selectedTeamId);
    if (selectedLab) params.set("lab", selectedLab);
    params.set("hideLabSeat", hideLabSeat ? "1" : "0");
    params.set("problemsetOnly", problemsetOnly ? "1" : "0");
    params.set("includeProblemPages", includeProblemPages ? "1" : "0");
    params.set("includeFullStatements", includeFullStatements ? "1" : "0");
    params.set("duplexBlankBack", duplexBlankBack ? "1" : "0");
    params.set("watermark", watermark ? "1" : "0");
    params.set("omitLoginQr", omitLoginQr ? "1" : "0");
    if (download) params.set("download", "1");
    return `/api/icpc/${encodedSlug}/print-pdf?${params.toString()}`;
  };

  return (
    <div className="space-y-6 print:space-y-0">
      {/* Control bar (hidden in print / PDF output) */}
      <div className="print:hidden border-2 border-line bg-panel p-5 shadow-pixel space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="font-term text-sm uppercase tracking-wider text-acm-dark">PRINTABLE CONTEST PACKETS</p>
            <h1 className="font-pixel text-base text-title sm:text-lg">{contest.title}</h1>
            <p className="font-term text-base text-ink/70">
              {problemsetOnly
                ? `Printing Problemset Booklet only (${problems.length} problem${problems.length === 1 ? "" : "s"})`
                : `Showing ${teams.length} team packet${teams.length === 1 ? "" : "s"}${
                    selectedTeamId ? " (single team on-demand)" : selectedLab ? ` (Lab: ${selectedLab})` : " (all teams)"
                  } · ${problems.length} problem${problems.length === 1 ? "" : "s"}`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <a href={`/icpc/${encodedSlug}/admin`} className="btn btn-ghost">
              ← BACK TO STUDIO
            </a>
            <button type="button" disabled={teams.length === 0} onClick={downloadCsv} className="btn btn-ghost">
              DOWNLOAD CSV
            </button>
            {polygonPdfModeActive ? (
              <>
                <a
                  href={canPrint ? buildPolygonPdfUrl(true) : undefined}
                  aria-disabled={!canPrint}
                  className={`btn btn-ghost ${!canPrint ? "pointer-events-none opacity-45" : ""}`}
                >
                  DOWNLOAD PDF
                </a>
                <a
                  href={canPrint ? buildPolygonPdfUrl(false) : undefined}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-disabled={!canPrint}
                  className={`btn ${!canPrint ? "pointer-events-none opacity-45" : ""}`}
                >
                  OPEN / PRINT POLYGON PDF ↗
                </a>
              </>
            ) : (
              <button
                type="button"
                disabled={!canPrint || needsHtmlBatchGuard}
                onClick={() => window.print()}
                className="btn disabled:opacity-45"
              >
                PRINT / SAVE PDF
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-line/30 pt-3 font-term text-base">
          <label className={`flex items-center gap-2 ${problemsetOnly ? "cursor-not-allowed opacity-55" : "cursor-pointer"}`}>
            <input
              type="checkbox"
              checked={includeProblemPages}
              disabled={problemsetOnly}
              onChange={(e) => setIncludeProblemPages(e.target.checked)}
            />
            <span>Include problemset summary table</span>
          </label>
          <label className={`flex items-center gap-2 font-semibold ${problemsetOnly ? "cursor-not-allowed opacity-55" : "cursor-pointer"}`}>
            <input
              type="checkbox"
              checked={includeFullStatements}
              disabled={problemsetOnly}
              onChange={(e) => setIncludeFullStatements(e.target.checked)}
            />
            <span>Include full problem statements &amp; samples ({problems.length})</span>
          </label>
          {(() => {
            const polygonPdfDisabled = problemsWithPdfCount === 0 || (!problemsetOnly && !includeFullStatements);
            return (
              <label
                className={`flex items-center gap-2 font-semibold ${
                  polygonPdfDisabled ? "cursor-not-allowed opacity-55" : "cursor-pointer"
                }`}
                title={
                  problemsWithPdfCount === 0
                    ? "No Polygon PDF statements are attached to problems in this contest"
                    : !problemsetOnly && !includeFullStatements
                      ? "Enable full problem statements or Problemset booklet mode to include Polygon PDFs"
                      : "Merge the original Polygon PDF statements directly into a vector PDF instead of rendering HTML"
                }
              >
                <input
                  type="checkbox"
                  checked={usePolygonPdfs && !polygonPdfDisabled}
                  disabled={polygonPdfDisabled}
                  onChange={(e) => setUsePolygonPdfs(e.target.checked)}
                />
                <span>
                  Use original Polygon PDFs ({problemsWithPdfCount}/{problems.length})
                </span>
              </label>
            );
          })()}
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={problemsetOnly}
              onChange={(e) => setProblemsetOnly(e.target.checked)}
            />
            <span>Problemset booklet only (no team covers)</span>
          </label>
          {!problemsetOnly && (
            <>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={hideLabSeat}
                  onChange={(e) => setHideLabSeat(e.target.checked)}
                />
                <span>Hide lab &amp; seat (e.g. if unassigned)</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={duplexBlankBack}
                  onChange={(e) => setDuplexBlankBack(e.target.checked)}
                />
                <span>Duplex blank page behind cover</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={watermark}
                  onChange={(e) => setWatermark(e.target.checked)}
                />
                <span>Watermark inside pages ({hideLabSeat ? "Team" : "Team · Lab · Seat"})</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={omitLoginQr}
                  onChange={(e) => setOmitLoginQr(e.target.checked)}
                />
                <span>Hide contestant login QR (for camera-less lab PCs)</span>
              </label>
            </>
          )}
        </div>

        {polygonPdfModeActive && (
          <div className="border-2 border-sky-500/70 bg-sky-500/10 px-3.5 py-2.5 font-term text-sm text-ink space-y-1">
            <p>
              <strong>Original Polygon PDF mode is ON:</strong> Click <strong>Open / Print Polygon PDF</strong> to generate a single vector PDF combining{" "}
              {problemsetOnly
                ? "all original Polygon statement PDFs back-to-back."
                : "each team's cover sheet, credentials & QR codes, and the original Polygon statement PDFs (preserving exact LaTeX layout & diagrams)."}
              {missingPdfProblems.length > 0 && (
                <>
                  {" "}
                  Note: {missingPdfProblems.length} problem(s) ({missingPdfProblems.map((p) => p.letter).join(", ")}) have no attached PDF and will use a fallback summary page.
                </>
              )}
            </p>
            <p className="font-mono text-xs text-ink/70">
              Uncheck &ldquo;Use original Polygon PDFs&rdquo; above if you prefer browser HTML printing.
            </p>
          </div>
        )}

        {!polygonPdfModeActive && pdfOnlyProblems.length > 0 && (includeFullStatements || problemsetOnly) && (
          <div className="border-2 border-amber bg-amber/15 px-3 py-2 font-term text-sm text-ink space-y-1">
            <p>
              <strong>Note:</strong> {pdfOnlyProblems.length} problem(s) ({pdfOnlyProblems.map((p) => p.letter).join(", ")}) only have a PDF statement (no Polygon JSON / LaTeX source in the package). Check <strong>Use original Polygon PDFs</strong> above to merge their native PDFs directly, or open them individually:
            </p>
            <div className="flex flex-wrap gap-2">
              {pdfOnlyProblems.map((p) => (
                <a
                  key={p.id}
                  href={`/api/icpc/${encodedSlug}/problems/${p.id}/statement`}
                  target="_blank"
                  rel="noreferrer"
                  className="font-mono text-xs underline text-acm-dark"
                >
                  Problem {p.letter} PDF ↗
                </a>
              ))}
            </div>
          </div>
        )}

        {!problemsetOnly && !selectedTeamId && labs.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 pt-1 font-term text-sm">
            <span className="text-ink/70 uppercase">Filter by Lab:</span>
            <a
              href={`/icpc/${encodedSlug}/print`}
              className={`border px-2.5 py-0.5 ${!selectedLab ? "border-acm bg-acm text-white" : "border-line/40 bg-surface"}`}
            >
              All ({totalTeamCount})
            </a>
            {labs.map((lab) => (
              <a
                key={lab}
                href={`/icpc/${encodedSlug}/print?lab=${encodeURIComponent(lab)}`}
                className={`border px-2.5 py-0.5 ${selectedLab === lab ? "border-acm bg-acm text-white" : "border-line/40 bg-surface"}`}
              >
                {lab}
              </a>
            ))}
          </div>
        )}
      </div>

      {/* Collated packets or Problemset-only booklet */}
      {problemsetOnly ? (
        problems.length === 0 ? (
          <div className="print:hidden border-2 border-line bg-panel p-8 text-center font-term text-base text-ink/70">
            No problems uploaded yet. Import problems in Admin Studio first.
          </div>
        ) : polygonPdfModeActive ? (
          <>
            <div className="hidden print:block border border-black p-6 font-mono text-sm text-black">
              This contest is set to print using the original Polygon PDFs. Use the &ldquo;OPEN / PRINT POLYGON PDF&rdquo; button in the toolbar to open and print the merged vector booklet, or uncheck &ldquo;Use original Polygon PDFs&rdquo; to print HTML directly from this page.
            </div>
            <div className="print:hidden border-2 border-line bg-panel p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-pixel text-xs text-title">POLYGON PDF BOOKLET CONTENTS ({problems.length})</h2>
                <a
                  href={buildPolygonPdfUrl(false)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-mono text-xs font-bold text-acm-dark underline"
                >
                  Open merged booklet PDF ↗
                </a>
              </div>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {problems.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-2 border border-line/40 bg-surface px-3 py-2 font-mono text-xs"
                  >
                    <span className="min-w-0 truncate">
                      <strong>{p.letter}.</strong> {p.title}
                    </span>
                    {p.hasStatementPdf ? (
                      <a
                        href={`/api/icpc/${encodedSlug}/problems/${p.id}/statement`}
                        target="_blank"
                        rel="noreferrer"
                        className="shrink-0 border border-emerald-600/60 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800 dark:text-emerald-200 hover:underline"
                      >
                        PDF ↗
                      </a>
                    ) : (
                      <span className="shrink-0 border border-amber-600/60 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-900 dark:text-amber-200">
                        Summary
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </>
        ) : (
          <div className="space-y-8 print:space-y-0">
            <PrintableProblemPages
              contestTitle={contest.title}
              problems={renderedProblems}
              watermark={false}
              omitTrailingPageBreak
            />
          </div>
        )
      ) : teams.length === 0 ? (
        <div className="print:hidden border-2 border-line bg-panel p-8 text-center font-term text-base text-ink/70">
          No teams matched this filter. Add teams in Admin Studio or clear the lab filter above.
        </div>
      ) : needsHtmlBatchGuard ? (
        <div className="print:hidden border-2 border-amber bg-amber/10 p-6 text-center space-y-3">
          <p className="font-pixel text-xs uppercase text-title">
            Large HTML Print Batch ({teams.length} teams × {renderedProblems.length} problems)
          </p>
          <p className="mx-auto max-w-xl font-term text-sm text-ink/85">
            Mounting {teams.length * renderedProblems.length} full HTML problem statement sections at once can slow down the browser print dialog. For 300-team contests, print one lab at a time using the Lab Filter above or switch to Polygon PDF mode.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            {problemsWithPdfCount > 0 && (
              <button
                type="button"
                onClick={() => setUsePolygonPdfs(true)}
                className="btn text-xs"
              >
                Use Polygon PDF Mode (Recommended)
              </button>
            )}
            <button
              type="button"
              onClick={() => setAllowLargeHtmlBatch(true)}
              className="btn btn-ghost text-xs"
            >
              Render All {teams.length} Teams Anyway
            </button>
          </div>
        </div>
      ) : (
      <div className="space-y-8 print:space-y-0">
        {teams.map((team, teamIdx) => {
          const isLastTeam = teamIdx === teams.length - 1;
          const hasHtmlProblemPages = !polygonPdfModeActive && includeFullStatements && renderedProblems.length > 0;
          const deskLabel = formatPacketDeskLabel(team.lab, team.seat, hideLabSeat);
          const headerLoc = formatPacketHeaderLocation(team.lab, team.seat, hideLabSeat);
          const watermarkText = formatPacketWatermark(team.name, team.lab, team.seat, hideLabSeat);
          return (
            <div key={team.id} className="icpc-team-packet">
              {/* PAGE 1: Safe Outer Cover (face-up on lab desk — zero secrets) */}
              <section className="break-after-page border-2 border-black bg-white p-10 text-black print:border-0 print:p-0 print:min-h-[84vh] flex flex-col justify-between">
                <div className="space-y-2 border-b-2 border-black pb-4">
                  <p className="font-mono text-xs uppercase tracking-widest text-neutral-600">
                    PSUT ACM STUDENT CHAPTER · ICPC CONTEST PACKET
                  </p>
                  <h2 className="text-3xl font-bold tracking-tight">{contest.title}</h2>
                  <p className="text-sm text-neutral-700">Starts: {contest.startsAtLabel}</p>
                </div>

                <div className="my-12 space-y-6 text-center">
                  {deskLabel && (
                    <>
                      <p className="font-mono text-sm uppercase tracking-widest text-neutral-500">ASSIGNED DESK</p>
                      <div className="inline-block border-4 border-black px-10 py-6">
                        <p className="text-4xl font-black tracking-tight">{deskLabel}</p>
                      </div>
                    </>
                  )}
                  <div className={`space-y-1 ${deskLabel ? "pt-4" : "py-4"}`}>
                    <p className="text-3xl font-bold">{team.name}</p>
                    {team.affiliation && <p className="text-lg text-neutral-600">{team.affiliation}</p>}
                    {team.members.length > 0 && (
                      <p className="text-sm text-neutral-600">
                        {team.members.map((m) => m.displayName).join(" · ")}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-end justify-between gap-4 border-t-2 border-black pt-4 text-sm">
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="space-y-0.5">
                      <span className="block font-mono text-xs font-semibold uppercase text-neutral-600">
                        Contest Login URL
                      </span>
                      <span className="font-mono text-base font-bold">{loginUrl}</span>
                    </div>
                    <p className="text-xs text-neutral-600">
                      DO NOT TURN THIS PAGE UNTIL THE CONTEST STARTS. Your login credentials and problem statements are printed inside.
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2.5 border border-black p-2">
                    <QrCode
                      value={buildDeskQrUrl(baseUrl, contest.slug, team.id, hideLabSeat ? null : team.lab)}
                      size={104}
                      ecc="M"
                      label={`Runner Desk QR for ${team.name}`}
                    />
                    <div className="max-w-[115px] space-y-0.5 font-mono text-[10px] leading-tight">
                      <p className="font-bold uppercase">RUNNER DESK QR</p>
                      <p className="text-neutral-600">Staff scan to confirm balloon delivery</p>
                    </div>
                  </div>
                </div>
              </section>

              {/* OPTIONAL BLANK BACK PAGE FOR DUPLEX PRINTING */}
              {duplexBlankBack && (
                <section className="break-after-page hidden print:flex min-h-[84vh] items-center justify-center bg-white text-neutral-300">
                  <span className="font-mono text-xs uppercase tracking-widest">
                    Intentionally left blank for duplex printing
                  </span>
                </section>
              )}

              {/* PAGE 2 (INSIDE): Credentials & Problem Overview Table */}
              <section
                className={`relative ${isLastTeam && !hasHtmlProblemPages ? "break-after-auto" : "break-after-page"} border-2 border-black bg-white p-10 text-black print:border-0 print:p-0`}
              >
                {watermark && (
                  <div
                    aria-hidden
                    className="pointer-events-none absolute inset-0 overflow-hidden flex items-center justify-center opacity-[0.06] select-none"
                  >
                    <p className="-rotate-30 whitespace-nowrap font-mono text-4xl font-black tracking-widest">
                      {watermarkText}
                    </p>
                  </div>
                )}

                <div className="relative z-10 space-y-6">
                  <div className="flex items-baseline justify-between border-b-2 border-black pb-3">
                    <div>
                      <p className="font-mono text-xs uppercase text-neutral-600">CONFIDENTIAL · TEAM CREDENTIALS</p>
                      <h3 className="text-2xl font-bold">{team.name}</h3>
                    </div>
                    {headerLoc && (
                      <p className="font-mono text-sm font-bold">{headerLoc}</p>
                    )}
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="border-2 border-black p-4">
                      <p className="font-mono text-xs uppercase text-neutral-600">Team Username</p>
                      <p className="mt-1 font-mono text-2xl font-bold">{team.loginUsername}</p>
                    </div>
                    <div className="border-2 border-black p-4">
                      <p className="font-mono text-xs uppercase text-neutral-600">Desk Passcode</p>
                      <p className="mt-1 font-mono text-2xl font-bold tracking-widest">{team.passcode}</p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-4 border border-neutral-400 bg-neutral-50 p-3 text-sm">
                    <p className="min-w-0 flex-1">
                      <strong>How to sign in:</strong> Open <span className="font-mono font-semibold">{loginUrl}</span> on your lab PC{omitLoginQr ? "" : " (or scan the QR)"} and enter your Username &amp; Passcode above — or sign in with any teammate&apos;s Arena account.
                    </p>
                    {!omitLoginQr && (
                      <div className="flex shrink-0 items-center gap-2 border border-black bg-white p-1.5">
                        <QrCode
                          value={loginUrl}
                          size={88}
                          ecc="M"
                          label={`Contest Lab Login QR: ${loginUrl}`}
                        />
                        <span className="max-w-[78px] font-mono text-[10px] font-bold uppercase leading-tight">
                          SCAN FOR LAB LOGIN
                        </span>
                      </div>
                    )}
                  </div>

                  {includeProblemPages && problems.length > 0 && (
                    <div className="space-y-2 pt-2">
                      <h4 className="break-after-avoid font-mono text-sm font-bold uppercase tracking-wider">Problemset Summary</h4>
                      <table className="w-full border-collapse border border-black text-sm">
                        <thead>
                          <tr className="icpc-print-exact bg-neutral-100 text-left">
                            <th className="border border-black px-2 py-1.5 w-12">#</th>
                            <th className="border border-black px-2 py-1.5">Problem Title</th>
                            <th className="border border-black px-2 py-1.5 w-24">Time</th>
                            <th className="border border-black px-2 py-1.5 w-24">Memory</th>
                            <th className="border border-black px-2 py-1.5 w-28">Balloon</th>
                          </tr>
                        </thead>
                        <tbody>
                          {problems.map((p) => (
                            <tr key={p.id} className="break-inside-avoid">
                              <td className="border border-black px-2 py-1.5 font-mono font-bold">{p.letter}</td>
                              <td className="border border-black px-2 py-1.5">{p.title}</td>
                              <td className="border border-black px-2 py-1.5 font-mono">
                                {(p.timeLimitMs / 1000).toFixed(1)}s
                              </td>
                              <td className="border border-black px-2 py-1.5 font-mono">{p.memoryLimitMb} MB</td>
                              <td className="border border-black px-2 py-1.5">
                                <span className="inline-flex items-center gap-1.5">
                                  <span
                                    className="icpc-print-exact inline-block h-3 w-3 rounded-full border border-black"
                                    style={{ backgroundColor: p.balloonColor }}
                                  />
                                  <span>{p.balloonLabel}</span>
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      <p className="text-xs text-neutral-600">
                        Full statements and sample test cases are also loaded automatically inside PXL IDE.
                      </p>
                    </div>
                  )}
                </div>
              </section>

              {/* PAGES 3+: Full Problem Statements & Samples (HTML mode) or Polygon PDF placeholder */}
              {polygonPdfModeActive && includeFullStatements && problems.length > 0 && (
                <div className="print:hidden mt-3 border-2 border-dashed border-sky-500/70 bg-sky-500/10 px-4 py-3 font-mono text-xs text-ink">
                  📄 <strong>{problemsWithPdfCount}/{problems.length} original Polygon PDF statements</strong> will be merged directly after this team&apos;s credentials page in the generated PDF.
                </div>
              )}
              {hasHtmlProblemPages && (
                <PrintableProblemPages
                  contestTitle={contest.title}
                  problems={renderedProblems}
                  watermark={watermark}
                  watermarkText={watermarkText}
                  omitTrailingPageBreak={isLastTeam}
                />
              )}
            </div>
          );
        })}
      </div>
      )}
    </div>
  );
}
