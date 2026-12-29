import Link from "next/link";

export const metadata = {
  title: "Contest Day Mode · PXL Arena",
};

/**
 * Ultra-light zero-DB landing page rewritten to by `proxy.ts` when Contest Day Mode
 * soft-pauses heavy non-ICPC community routes (/duels, /minidiv, /tournaments, etc.),
 * preventing heavy community `page.tsx` server components from executing Postgres queries (#730).
 */
export default function ContestDayPausedPage() {
  return (
    <div className="mx-auto max-w-xl py-12 px-4">
      <section className="border-2 border-line bg-panel p-6 shadow-pixel space-y-4">
        <div className="flex items-center gap-2">
          <span className="border border-amber bg-amber/20 px-2 py-0.5 font-mono text-[11px] font-bold uppercase text-title">
            CONTEST DAY MODE
          </span>
        </div>
        <h1 className="font-pixel text-base text-title">LIVE ICPC CONTEST IN PROGRESS</h1>
        <p className="font-term text-lg text-ink/85">
          Community features are temporarily paused to dedicate 100% of server resources to active contest teams. They will resume automatically right after the contest ends.
        </p>
        <div className="flex flex-wrap gap-3 pt-1">
          <Link
            href="/icpc"
            className="inline-flex items-center border-2 border-line bg-acm px-4 py-2 font-mono text-xs font-bold uppercase text-white shadow-[2px_2px_0_0_var(--color-shadow)] hover:brightness-110 focus-visible:outline-2 focus-visible:outline-amber focus-visible:outline-offset-2"
          >
            OPEN ICPC CONTESTS ▶
          </Link>
        </div>
      </section>
    </div>
  );
}
