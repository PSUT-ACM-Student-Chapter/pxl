import Link from "next/link";
import { Window } from "@/components/Window";
import { LIMITS } from "@/lib/ide";
import { activeContestCount } from "@/lib/ide-contest";
import { ideUsage, runnerStatus } from "@/lib/ide-runner";
import { PrepareRunnerForm } from "../forms";

/** The PXL IDE (ide.psutacm.com): the self-hosted code runner (Piston) and how much it's used. */
export async function Ide() {
  const [status, usage, activeContests] = await Promise.all([runnerStatus(), ideUsage(), activeContestCount().catch(() => 0)]);
  const { today, last30, langs } = usage;
  return (
    <div className="space-y-6">
      <Window title="CONTEST MODE & AUDITS">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm">
              Start targeted IDE Contest Mode sessions, disable uploads, and inspect color-coded Red / Yellow / Green anti-cheat audits (live and gzip-archived).
            </p>
            {activeContests > 0 && (
              <p className="mt-1 font-mono text-xs font-bold text-signal">
                ● {activeContests} active Contest Mode session{activeContests === 1 ? "" : "s"} running now
              </p>
            )}
          </div>
          <Link href="/contest-mode" className="btn">
            OPEN CONTEST MODE ▶
          </Link>
        </div>
      </Window>
      <Window title="RUNNER">
        <p className="mb-3 text-sm">
          Code from{" "}
          <a href="https://ide.psutacm.com" target="_blank" rel="noreferrer" className="underline">
            ide.psutacm.com
          </a>{" "}
          runs in a self-hosted Piston sandbox (isolated container, no internet, per-run CPU/memory limits).
          Prepare it once to install g++, Java and Python; press again if the compilers ever need reinstalling.
        </p>
        {status ? (
          <p className="mb-3 font-term text-lg">
            &gt; runner online
            <span className="block whitespace-pre-line text-base text-ink/75">{status.versions}</span>
          </p>
        ) : (
          <p className="mb-3 font-term text-xl text-signal">&gt; not set up yet: the IDE can&apos;t run code until you prepare it.</p>
        )}
        <PrepareRunnerForm ready={Boolean(status)} />
      </Window>
      <Window title="USAGE">
        <ul className="grid grid-cols-2 gap-3 md:grid-cols-3">
          {[
            { label: "RUNS TODAY", value: today.n, hint: `${today.visitors} visitors` },
            { label: "RUNS (30 DAYS)", value: last30.n, hint: "ide.psutacm.com" },
            { label: "RUN TIME (30 DAYS)", value: `${Math.round(last30.ms / 60000)} min`, hint: "wall-clock, incl. compiling" },
          ].map((t) => (
            <li key={t.label} className="border-[3px] border-line bg-surface p-3">
              <span className="block font-pixel text-[8px] tracking-widest text-ink/70">{t.label}</span>
              <span className="mt-1 block font-pixel text-lg text-title">{t.value}</span>
              <span className="block font-term text-base text-ink/75">{t.hint}</span>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-sm text-ink/75">
          By language (30 days): {langs.map((l) => `${l.language} ${l.n}`).join(" · ") || "none yet"}. ide.psutacm.com stops a network past{" "}
          {LIMITS.publicRunsPerHour} runs an hour.
        </p>
      </Window>
    </div>
  );
}
