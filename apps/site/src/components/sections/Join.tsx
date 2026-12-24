import { ButtonLink } from "@pxl/ui";
import { SectionHead } from "@/components/SectionHead";
import { Window } from "@/components/Window";
import { ARENA_URL, FAQ, SOCIAL } from "@/data/site";

const JOIN_STEPS = [
  {
    n: "1",
    t: "Follow us",
    d: "Trainings, contests and events are announced on Instagram first.",
    cta: { href: SOCIAL[0].href, label: "@PSUTACM" },
  },
  {
    n: "2",
    t: "Make your Arena account",
    d: "Sign in with your PSUT Google account and link your Codeforces handle to get on the PSUT scoreboards.",
    cta: { href: ARENA_URL, label: "Open Arena" },
  },
  {
    n: "3",
    t: "Come to a training",
    d: "Start at your level, and try the Mini Coding Marathon if you are new to contests.",
    cta: null,
  },
];

/** Three numbered steps to get involved, next to the FAQ (native <details>, so it works without JavaScript). */
export function Join() {
  return (
    <section aria-labelledby="join-h">
      <SectionHead id="join" kicker="./start --new-game" title="JOIN THE CHAPTER" />
      <div className="grid gap-6 lg:grid-cols-2">
        <ol className="space-y-4">
          {JOIN_STEPS.map((s) => (
            <li key={s.n} className="window flex gap-4 p-4">
              <span className="grid h-12 w-12 shrink-0 place-items-center border-[3px] border-ink bg-acm font-pixel text-sm text-white">
                {s.n}
              </span>
              <div className="flex-1">
                <h3 className="font-semibold">{s.t}</h3>
                <p className="text-sm text-ink/80">{s.d}</p>
                {s.cta && (
                  <ButtonLink href={s.cta.href} target="_self" variant="secondary" size="sm" className="mt-3">
                    {s.cta.label} →
                  </ButtonLink>
                )}
              </div>
            </li>
          ))}
        </ol>
        <Window title="FAQ.TXT">
          <div className="space-y-2">
            {FAQ.map((f) => (
              <details key={f.q} className="group border-[3px] border-ink bg-white">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3 py-2 font-semibold">
                  {f.q}
                  <span aria-hidden className="font-pixel text-[10px] group-open:rotate-90">
                    ▶
                  </span>
                </summary>
                <p className="border-t-2 border-ink/20 px-3 py-2 text-sm">{f.a}</p>
              </details>
            ))}
          </div>
        </Window>
      </div>
    </section>
  );
}
