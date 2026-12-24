import { ButtonLink } from "@pxl/ui";
import { Pxl } from "@/components/Pxl";
import { ARENA_URL, STATS, TICKER } from "@/data/site";

/** Full-width intro: title, CTA buttons, the PXL.EXE window, then the stats bar and highlights ticker. */
export function Hero() {
  return (
    <section className="relative overflow-hidden border-b-[3px] border-ink">
      <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-14 sm:py-20 lg:grid-cols-[1.25fr_1fr]">
        <div>
          <p className="inline-block border-2 border-ink bg-paper px-2 py-1 font-pixel text-[9px] leading-relaxed shadow-pixel-sm">
            PRINCESS SUMAYA UNIVERSITY FOR TECHNOLOGY
          </p>
          <h1 className="mt-6 font-pixel text-2xl leading-[1.5] text-navy sm:text-4xl sm:leading-[1.45]">
            ACM PSUT
            <br />
            <span className="text-acm">STUDENT</span> CHAPTER
          </h1>
          <div className="crt mt-6 max-w-xl px-4 py-3 text-xl sm:text-2xl">
            <span className="typed">&gt; computer science is a science.</span>
            <br />
            <span className="opacity-80">&gt; computers are just the tool</span>
            <span className="blink">█</span>
          </div>
          <p className="mt-5 max-w-xl text-ink/85">
            Trainings, contests and talks for PSUT students since 2014, and the home of ICPC World Finalists and ACPC
            and IEEEXtreme champions.
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <ButtonLink href={ARENA_URL} target="_self" variant="primary" size="md">
              ▶ Enter the Arena
            </ButtonLink>
            <ButtonLink href="#join" variant="secondary" size="md">
              Join Us
            </ButtonLink>
          </div>
        </div>

        <div className="relative mx-auto">
          <div className="window w-[300px] sm:w-[360px]">
            <header className="window-bar">
              <span aria-hidden>▣</span>
              <span>PXL.EXE</span>
              <span className="dots" aria-hidden>
                <i />
                <i />
              </span>
            </header>
            <div className="paper-lines grid place-items-center px-6 pt-8 pb-6">
              <Pxl mood="happy" size={170} />
              <p className="mt-4 text-center font-term text-2xl leading-tight">
                hi, i&apos;m <strong className="text-acm-dark">PXL</strong>.
                <br />
                press <span className="border-2 border-ink bg-amber px-1.5 font-pixel text-[10px]">START</span> to join.
              </p>
            </div>
          </div>
          <span className="absolute -top-4 -right-3 rotate-6 border-[3px] border-ink bg-signal px-2 py-1 font-pixel text-[9px] text-white shadow-pixel-sm">
            EST. 2014
          </span>
        </div>
      </div>

      <div className="border-t-[3px] border-ink bg-navy">
        <dl className="mx-auto grid max-w-6xl grid-cols-2 gap-3 px-4 py-5 sm:grid-cols-4">
          {STATS.map((s) => (
            <div key={s.label} className="crt px-4 py-2">
              <dd className="text-4xl leading-none sm:text-5xl">{s.value}</dd>
              <dt className="text-lg opacity-80">{s.label}</dt>
            </div>
          ))}
        </dl>
        {/* The list is rendered twice so the CSS scroll loops seamlessly; the copy is hidden from screen readers. */}
        <div className="marquee border-t-[3px] border-ink bg-amber py-2 font-pixel text-[10px] text-ink" aria-label="Highlights">
          <div className="marquee-track">
            {[...TICKER, ...TICKER].map((t, i) => (
              <span key={i} aria-hidden={i >= TICKER.length}>
                {t}
              </span>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
