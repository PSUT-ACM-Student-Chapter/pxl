import { Window } from "@/components/Window";
import { LIMITS } from "@/lib/ide";
import { ideUsage } from "@/lib/ide-files";
import { runnerStatus } from "@/lib/ide-runner";
import { pxlStats } from "@/lib/pxl";
import { PXL_DAILY_CAP, PXL_HEARTS, PXL_REGEN_MS } from "@/lib/pxl-core";
import { togglePxl } from "../actions";
import { PrepareRunnerForm } from "../forms";

/** The PXL IDE: the code runner (a Vercel Sandbox) and how much it's used. */
export async function Ide() {
  const [status, usage, pxl] = await Promise.all([runnerStatus(), ideUsage(), pxlStats()]);
  const tokens = (t: { tokensIn: number; tokensOut: number }) => `${Math.round((t.tokensIn + t.tokensOut) / 1000)}k`;
  const { today, last30, langs } = usage;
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
      <Window title="ASK PXL (AI TUTOR)">
        <p className="mb-3 text-sm">
          PXL explains errors, failing tests and highlighted code in the IDE, with hints only: a second check replaces any answer that gives a solution away. It&apos;s
          off during duels, Mini Divs, live Codeforces rounds and on today&apos;s Daily Gud. Each member has {PXL_HEARTS} hearts (one back every{" "}
          {PXL_REGEN_MS / 60_000} minutes) and at most {PXL_DAILY_CAP} answers a day. Answers come from free AI tiers, tried in this order:{" "}
          {pxl.brains.length ? pxl.brains.map((b) => <code key={b} className="mr-1">{b}</code>) : "none yet"}. Questions and code are never stored, only counts.
        </p>
        {pxl.brains.length === 0 && (
          <p role="alert" className="mb-3 border-2 border-line bg-amber px-3 py-2 text-sm">
            No AI key is set, so PXL tells members it isn&apos;t set up yet. Create a free key at Google AI Studio and add it in Vercel as{" "}
            <code>GOOGLE_GENERATIVE_AI_API_KEY</code> (Production, sensitive), then redeploy. Optional backup: a free Groq key as <code>GROQ_API_KEY</code>.
          </p>
        )}
        <ul className="mb-3 grid grid-cols-2 gap-3 md:grid-cols-5">
          {[
            { label: "ANSWERS TODAY", value: pxl.today.n, hint: `${pxl.today.people} members` },
            { label: "ANSWERS (30 DAYS)", value: pxl.last30.n, hint: `${pxl.last30.people} members` },
            { label: "TOKENS (30 DAYS)", value: tokens(pxl.last30), hint: "free tier: counts toward the daily limits" },
            { label: "LEAKS STOPPED", value: pxl.last30.blocked, hint: "answers rewritten (30 days)" },
            {
              label: "WAIT (30 DAYS)",
              value: pxl.last30.medianMs != null ? `${(pxl.last30.medianMs / 1000).toFixed(1)}s` : "–",
              hint: pxl.last30.p90Ms != null ? `typical · 1 in 10 waits over ${(pxl.last30.p90Ms / 1000).toFixed(1)}s` : "recorded from now on",
            },
          ].map((t) => (
            <li key={t.label} className="border-[3px] border-line bg-surface p-3">
              <span className="block font-pixel text-[8px] tracking-widest text-ink/70">{t.label}</span>
              <span className="mt-1 block font-pixel text-lg text-title">{t.value}</span>
              <span className="block font-term text-base text-ink/75">{t.hint}</span>
            </li>
          ))}
        </ul>
        {pxl.byBrain.length > 0 && (
          <p className="mb-3 text-sm">
            <span className="text-ink/70">Who answered (30 days): </span>
            {pxl.byBrain.map((b, i) => (
              <span key={b.brain}>
                {i > 0 && " · "}
                <code>{b.brain}</code> {b.n}×{b.medianMs != null ? `, typically ${(b.medianMs / 1000).toFixed(1)}s` : ""}
              </span>
            ))}
          </p>
        )}
        <form action={togglePxl} className="flex flex-wrap items-center gap-3">
          <input type="hidden" name="on" value={pxl.enabled ? "0" : "1"} />
          <span className="font-term text-xl">&gt; Ask PXL is {pxl.enabled ? "ON" : "OFF"}.</span>
          <button className={pxl.enabled ? "btn btn-ghost" : "btn"}>{pxl.enabled ? "SWITCH OFF" : "SWITCH ON"}</button>
        </form>
      </Window>
      <Window title="USAGE">
        <ul className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {[
            { label: "RUNS TODAY", value: today.n, hint: `${today.users} members` },
            { label: "RUNS (30 DAYS)", value: last30.n, hint: `${last30.users} members` },
            { label: "RUN TIME (30 DAYS)", value: `${Math.round(last30.ms / 60000)} min`, hint: "wall-clock, incl. compiling" },
            { label: "FILES", value: usage.files, hint: "saved by members" },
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
          {LIMITS.runsPerDay} a day. The free plan includes 5 hours of sandbox CPU and 5,000 sandbox starts a month; when they run out, the IDE pauses until next
          month (no charge).
        </p>
      </Window>
    </div>
  );
}
