import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";
import { goToLecture } from "./actions";

export default function Home() {
  return (
    <div className="grid items-center gap-10 md:grid-cols-[1fr_auto]">
      <div className="space-y-6">
        <h1 className="font-pixel text-xl leading-relaxed text-navy sm:text-2xl">
          How was <span className="text-acm">today&apos;s</span> lecture?
        </h1>
        <p className="max-w-prose text-base">
          Rate your problem-solving training in under a minute. Your review is{" "}
          <strong>100% anonymous</strong> — trainers only ever see totals and averages, and PXL keeps no record of
          who you are.
        </p>

        <Window title="JOIN.EXE" className="max-w-md">
          <form action={goToLecture} className="space-y-3">
            <label htmlFor="code" className="label block">
              Lecture code
            </label>
            <div className="flex gap-3">
              <input
                id="code"
                name="code"
                required
                autoComplete="off"
                autoCapitalize="characters"
                maxLength={12}
                placeholder="e.g. K7Q2MX"
                className="field font-pixel text-sm uppercase tracking-widest"
              />
              <button className="btn shrink-0">GO ▶</button>
            </div>
            <p className="font-term text-lg text-ink/70">Your trainer shows the code (or a QR) at the end of the session.</p>
          </form>
        </Window>
      </div>

      <div className="flex flex-col items-center gap-3">
        <div className="crt px-4 py-2 text-xl">
          <span>PXL: rate me plz</span>
          <span className="blink">_</span>
        </div>
        <Pxl size={200} mood="happy" />
      </div>
    </div>
  );
}
