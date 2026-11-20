import { Window } from "@/components/Window";
import { LIMITS } from "@/lib/ide";
import { ideUsage } from "@/lib/ide-files";
import { runnerStatus } from "@/lib/ide-runner";
import { PrepareRunnerForm } from "../forms";

/** The PXL IDE: the code runner (a Vercel Sandbox) and how much it's used. */
export async function Ide() {
  const [status, usage] = await Promise.all([runnerStatus(), ideUsage()]);
  const { today, last30, langs, publicToday, public30 } = usage;
  return (
    <div className="space-y-6">
      <Window title="RUNNER">
        <p className="mb-3 text-sm">
          Members&apos; code runs in an isolated Vercel Sandbox (its own virtual machine, no internet). It sleeps when nobody is running code and wakes on the next run.
          Prepare it once; press again if the compilers ever need reinstalling.
        </p>
        {status ? (
          <p className="mb-3 font-term text-lg">
            &gt; ready since {new Date(status.readyAt).toLocaleString("en-GB", { timeZone: "Asia/Amman" })}
            <span className="block whitespace-pre-line text-base text-ink/75">{status.versions}</span>
          </p>
        ) : (
          <p className="mb-3 font-term text-xl text-signal">&gt; not set up yet: the IDE can&apos;t run code until you prepare it.</p>
        )}
        <PrepareRunnerForm ready={Boolean(status)} />
      </Window>
      <Window title="USAGE">
        <ul className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {[
            { label: "RUNS TODAY", value: today.n, hint: `${today.users} members` },
            { label: "RUNS (30 DAYS)", value: last30.n, hint: `${last30.users} members` },
            { label: "RUN TIME (30 DAYS)", value: `${Math.round(last30.ms / 60000)} min`, hint: "wall-clock, incl. compiling" },
            { label: "FILES", value: usage.files, hint: "saved by members" },
            { label: "PUBLIC IDE TODAY", value: publicToday.n, hint: `${publicToday.visitors} visitors` },
            { label: "PUBLIC IDE (30 DAYS)", value: public30.n, hint: `${Math.round(public30.ms / 60000)} min run time` },
          ].map((t) => (
            <li key={t.label} className="border-[3px] border-line bg-surface p-3">
              <span className="block font-pixel text-[8px] tracking-widest text-ink/70">{t.label}</span>
              <span className="mt-1 block font-pixel text-lg text-title">{t.value}</span>
              <span className="block font-term text-base text-ink/75">{t.hint}</span>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-sm text-ink/75">
          By language (30 days): {langs.map((l) => `${l.language} ${l.n}`).join(" · ") || "none yet"}. Each member can run {LIMITS.runsPerHour} times an hour and{" "}
          {LIMITS.runsPerDay} a day; the public IDE (ide.psutacm.com) only stops a network past {LIMITS.publicRunsPerHour} runs an hour, so watch its numbers above. The free plan includes 5 hours of sandbox CPU and 5,000 sandbox starts a month; when they run out, the IDE pauses until next
          month (no charge), for members and the public IDE alike.
        </p>
      </Window>
    </div>
  );
}
