import Link from "next/link";
import { Window } from "@/components/Window";
import { LIMITS } from "@/lib/ide";
import { activeContestCount } from "@/lib/ide-contest";
import { ideRunnerFleetStatus, ideUsage } from "@/lib/ide-runner";
import { PrepareRunnerForm } from "../forms";

/** The PXL IDE (ide.psutacm.com): primary native pxl-worker fleet, optional Piston fallback, and usage. */
export async function Ide() {
  const [fleet, usage, activeContests] = await Promise.all([
    ideRunnerFleetStatus(),
    ideUsage(),
    activeContestCount().catch(() => 0),
  ]);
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
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <span
            className={`border-2 border-line px-2 py-0.5 font-pixel text-[8px] ${
              fleet.activeBackend === "native_workers"
                ? "bg-phosphor text-console"
                : fleet.activeBackend === "piston_fallback"
                  ? "bg-amber text-console"
                  : "bg-signal text-white"
            }`}
          >
            {fleet.activeBackend === "native_workers"
              ? "ACTIVE: PXL NATIVE WORKERS"
              : fleet.activeBackend === "piston_fallback"
                ? "ACTIVE: PISTON FALLBACK"
                : "NOT READY"}
          </span>
          <span className="font-mono text-xs text-ink/75">
            {fleet.nativePoolEnabled
              ? `${fleet.nativeWorkersOnline} native worker${fleet.nativeWorkersOnline === 1 ? "" : "s"} online`
              : "Native worker pool paused (toggle in Admin → System → Setup & Health)"}
          </span>
        </div>

        <p className="mb-3 text-sm">
          Code from{" "}
          <a
            href="https://ide.psutacm.com"
            target="_blank"
            rel="noreferrer"
            className="text-acm-dark underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber"
          >
            ide.psutacm.com
          </a>{" "}
          and Arena runs directly on the{" "}
          <strong>native <code className="font-mono text-xs">pxl-worker</code> fleet</strong> (pre-baked{" "}
          <code className="font-mono text-xs">g++</code> PCH + Java CDS + Python 3 +{" "}
          <code className="font-mono text-xs">ioi/isolate</code> sandbox — zero manual compiler prep).
          {fleet.pistonConfigured &&
            " Legacy Piston fallback is also configured via IDE_RUNNER_URL and takes over automatically if zero native workers are online."}
        </p>

        <div className={`grid gap-3 ${fleet.pistonConfigured ? "md:grid-cols-2" : ""}`}>
          <div className="space-y-2 border-[3px] border-line bg-surface p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-pixel text-[9px] tracking-wider text-title">PRIMARY · NATIVE PXL WORKERS</span>
              <span
                className={`shrink-0 border-2 border-line px-2 py-0.5 font-pixel text-[8px] ${
                  !fleet.nativePoolEnabled
                    ? "bg-panel text-ink/70"
                    : fleet.nativeWorkersOnline > 0
                      ? "bg-phosphor text-console"
                      : fleet.activeBackend === "piston_fallback"
                        ? "bg-amber text-console"
                        : "bg-signal text-white"
                }`}
              >
                {!fleet.nativePoolEnabled
                  ? "PAUSED"
                  : fleet.nativeWorkersOnline > 0
                    ? `${fleet.nativeWorkersOnline} ONLINE`
                    : "0 ONLINE"}
              </span>
            </div>
            <p className="text-xs text-ink/80">
              Any online <strong>global (unscoped)</strong> <code className="font-mono text-[11px]">pxl-worker</code> in
              the <code className="font-mono text-[11px]">ide</code>,{" "}
              <code className="font-mono text-[11px]">official</code>, or{" "}
              <code className="font-mono text-[11px]">reference</code> pool handles public{" "}
              <code className="font-mono text-[11px]">ide.psutacm.com</code> runs automatically.
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <Link href="/icpc" className="chip inline-flex items-center font-mono text-xs font-bold text-acm-dark">
                Manage worker tokens in ICPC Contests →
              </Link>
              <Link
                href="/admin?section=system&tab=setup"
                className="chip inline-flex items-center font-mono text-xs font-bold text-title"
              >
                Runtime knobs &amp; health →
              </Link>
            </div>
          </div>

          {fleet.pistonConfigured && (
            <div className="space-y-2 border-[3px] border-line bg-surface p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-pixel text-[9px] tracking-wider text-title">LEGACY FALLBACK · PISTON</span>
                <span
                  className={`shrink-0 border-2 border-line px-2 py-0.5 font-pixel text-[8px] ${
                    fleet.pistonState === "ready"
                      ? "bg-phosphor text-console"
                      : fleet.pistonState === "not_prepared"
                        ? "bg-amber text-console"
                        : fleet.activeBackend === "native_workers"
                          ? "bg-amber text-console"
                          : "bg-signal text-white"
                  }`}
                >
                  {fleet.pistonState === "ready"
                    ? "READY"
                    : fleet.pistonState === "not_prepared"
                      ? "NOT PREPARED"
                      : fleet.activeBackend === "native_workers"
                        ? "OFFLINE (NON-BLOCKING)"
                        : "UNREACHABLE"}
                </span>
              </div>
              {fleet.piston ? (
                <p className="font-term text-base text-ink/85">
                  <span className="block whitespace-pre-line">{fleet.piston.versions}</span>
                </p>
              ) : fleet.pistonState === "unreachable" ? (
                <p
                  className={`font-term text-base ${
                    fleet.activeBackend === "native_workers" ? "text-ink/80" : "text-signal"
                  }`}
                >
                  &gt; IDE_RUNNER_URL is unreachable (container stopped or offline
                  {fleet.activeBackend === "native_workers" ? " — native workers are serving traffic" : ""}).
                </p>
              ) : (
                <p className="font-term text-base text-ink/85">
                  &gt; IDE_RUNNER_URL is reachable, but compilers are not prepared yet.
                </p>
              )}
              {fleet.pistonState !== "unreachable" && (
                <PrepareRunnerForm ready={Boolean(fleet.piston)} />
              )}
            </div>
          )}
        </div>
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
