"use client";

import { useEffect, useState } from "react";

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
};

export function PrintPacketView({
  contest,
  teams,
  problems,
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
  loginUrl: string;
  autoPrint: boolean;
  labs: string[];
  totalTeamCount: number;
  selectedLab: string | null;
  selectedTeamId: string | null;
}) {
  const [includeProblemPages, setIncludeProblemPages] = useState(true);
  const [duplexBlankBack, setDuplexBlankBack] = useState(true);
  const [watermark, setWatermark] = useState(true);

  useEffect(() => {
    if (!autoPrint || teams.length === 0) return;
    const t = setTimeout(() => window.print(), 350);
    return () => clearTimeout(t);
  }, [autoPrint, teams.length]);

  function downloadCsv() {
    const header = "Team Name,Affiliation,Category,Lab,Seat,Username,Passcode,Login URL\n";
    // Prefix leading formula characters (including after whitespace) with ' to prevent CSV formula injection.
    const escape = (v: string) => {
      const safe = /^\s*[=+\-@|\t\r\n]/.test(v) ? `'${v}` : v;
      return `"${safe.replace(/"/g, '""')}"`;
    };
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

  return (
    <div className="space-y-6">
      {/* Control bar (hidden in print / PDF output) */}
      <div className="print:hidden border-2 border-line bg-panel p-5 shadow-hard space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="font-term text-sm uppercase tracking-wider text-acm-dark">PRINTABLE CONTEST PACKETS</p>
            <h1 className="font-pixel text-base text-title sm:text-lg">{contest.title}</h1>
            <p className="font-term text-base text-ink/70">
              Showing {teams.length} team packet{teams.length === 1 ? "" : "s"}
              {selectedTeamId ? " (single team on-demand)" : selectedLab ? ` (Lab: ${selectedLab})` : " (all teams)"}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <a href={`/icpc/${encodedSlug}/admin`} className="btn btn-ghost">
              ← BACK TO STUDIO
            </a>
            <button type="button" disabled={teams.length === 0} onClick={downloadCsv} className="btn btn-ghost">
              DOWNLOAD CSV
            </button>
            <button type="button" disabled={teams.length === 0} onClick={() => window.print()} className="btn btn-primary">
              PRINT / SAVE PDF
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-line/30 pt-3 font-term text-base">
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={includeProblemPages}
              onChange={(e) => setIncludeProblemPages(e.target.checked)}
            />
            <span>Include inside problem overview &amp; samples</span>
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
            <span>Watermark inside pages (Team · Lab · Seat)</span>
          </label>
        </div>

        {!selectedTeamId && labs.length > 0 && (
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

      {/* Collated packets */}
      {teams.length === 0 ? (
        <div className="print:hidden border-2 border-line bg-panel p-8 text-center font-term text-base text-ink/70">
          No teams matched this filter. Add teams in Admin Studio or clear the lab filter above.
        </div>
      ) : (
      <div className="space-y-8 print:space-y-0">
        {teams.map((team) => {
          const watermarkText = `${team.name.toUpperCase()} · ${team.lab ?? "LAB"} · ${team.seat ?? "SEAT"}`;
          return (
            <div key={team.id} className="icpc-team-packet">
              {/* PAGE 1: Safe Outer Cover (face-up on lab desk — zero secrets) */}
              <section className="break-after-page border-2 border-black bg-white p-10 text-black print:border-0 print:min-h-[95vh] flex flex-col justify-between">
                <div className="space-y-2 border-b-2 border-black pb-4">
                  <p className="font-mono text-xs uppercase tracking-widest text-neutral-600">
                    PSUT ACM STUDENT CHAPTER · ICPC CONTEST PACKET
                  </p>
                  <h2 className="text-3xl font-bold tracking-tight">{contest.title}</h2>
                  <p className="text-sm text-neutral-700">Starts: {contest.startsAtLabel}</p>
                </div>

                <div className="my-12 space-y-6 text-center">
                  <p className="font-mono text-sm uppercase tracking-widest text-neutral-500">ASSIGNED DESK</p>
                  <div className="inline-block border-4 border-black px-10 py-6">
                    <p className="text-4xl font-black tracking-tight">
                      {team.lab || "Unassigned Lab"} · {team.seat || "Unassigned Seat"}
                    </p>
                  </div>
                  <div className="space-y-1 pt-4">
                    <p className="text-3xl font-bold">{team.name}</p>
                    {team.affiliation && <p className="text-lg text-neutral-600">{team.affiliation}</p>}
                    {team.members.length > 0 && (
                      <p className="text-sm text-neutral-600">
                        {team.members.map((m) => m.displayName).join(" · ")}
                      </p>
                    )}
                  </div>
                </div>

                <div className="space-y-3 border-t-2 border-black pt-4 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold">Contest Login URL:</span>
                    <span className="font-mono text-base font-bold">{loginUrl}</span>
                  </div>
                  <p className="text-xs text-neutral-600">
                    DO NOT TURN THIS PAGE UNTIL THE CONTEST STARTS. Your login credentials and problem information are printed inside.
                  </p>
                </div>
              </section>

              {/* OPTIONAL BLANK BACK PAGE FOR DUPLEX PRINTING */}
              {duplexBlankBack && (
                <section className="break-after-page hidden print:flex min-h-[95vh] items-center justify-center bg-white text-neutral-300">
                  <span className="font-mono text-xs uppercase tracking-widest">
                    Intentionally left blank for duplex printing
                  </span>
                </section>
              )}

              {/* PAGE 2 (INSIDE): Credentials & Problem Overview Table */}
              <section className="relative break-after-page border-2 border-black bg-white p-10 text-black print:border-0 print:min-h-[95vh]">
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
                    <p className="font-mono text-sm font-bold">
                      {team.lab ?? "—"} / {team.seat ?? "—"}
                    </p>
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

                  <div className="border border-neutral-400 bg-neutral-50 p-3 text-sm">
                    <p>
                      <strong>How to sign in:</strong> Open <span className="font-mono font-semibold">{loginUrl}</span> on your lab PC and enter your Username &amp; Passcode above (or sign in with any teammate&apos;s Arena account).
                    </p>
                  </div>

                  {includeProblemPages && problems.length > 0 && (
                    <div className="space-y-2 pt-2">
                      <h4 className="font-mono text-sm font-bold uppercase tracking-wider">Problemset Summary</h4>
                      <table className="w-full border-collapse border border-black text-sm">
                        <thead>
                          <tr className="bg-neutral-100 text-left">
                            <th className="border border-black px-2 py-1.5 w-12">#</th>
                            <th className="border border-black px-2 py-1.5">Problem Title</th>
                            <th className="border border-black px-2 py-1.5 w-24">Time</th>
                            <th className="border border-black px-2 py-1.5 w-24">Memory</th>
                            <th className="border border-black px-2 py-1.5 w-28">Balloon</th>
                          </tr>
                        </thead>
                        <tbody>
                          {problems.map((p) => (
                            <tr key={p.id}>
                              <td className="border border-black px-2 py-1.5 font-mono font-bold">{p.letter}</td>
                              <td className="border border-black px-2 py-1.5">{p.title}</td>
                              <td className="border border-black px-2 py-1.5 font-mono">
                                {(p.timeLimitMs / 1000).toFixed(1)}s
                              </td>
                              <td className="border border-black px-2 py-1.5 font-mono">{p.memoryLimitMb} MB</td>
                              <td className="border border-black px-2 py-1.5">
                                <span className="inline-flex items-center gap-1.5">
                                  <span
                                    className="inline-block h-3 w-3 rounded-full border border-black"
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
                        Full PDF statements and sample test cases are also loaded automatically inside PXL IDE.
                      </p>
                    </div>
                  )}
                </div>
              </section>
            </div>
          );
        })}
      </div>
      )}
    </div>
  );
}
