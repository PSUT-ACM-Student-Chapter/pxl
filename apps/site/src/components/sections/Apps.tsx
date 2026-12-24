import { buttonClasses } from "@pxl/ui";
import { Pxl } from "@/components/Pxl";
import { SectionHead } from "@/components/SectionHead";
import { ARENA_URL, REVIEWS_URL } from "@/data/site";
import type { Upcoming } from "@/lib/upcoming";

// Contest times are shown in Amman time whatever the visitor's (or server's) time zone is.
const timeFmt = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Asia/Amman",
});

const SITE_TAG = { codeforces: "CF", atcoder: "AC", psut: "PSUT" } as const;

/** Cards for PXL Arena and PXL Reviews, plus the "NEXT ROUNDS" list read from the Arena's calendar feed. */
export function Apps({ upcoming }: { upcoming: Upcoming[] }) {
  return (
    <section aria-labelledby="apps-h">
      <SectionHead id="apps" kicker="./launch --apps" title="OUR APPS">
        Built by the chapter, for PSUT students.
      </SectionHead>
      <div className="grid gap-6 lg:grid-cols-3">
        <a href={ARENA_URL} className="window lift group flex flex-col">
          <header className="window-bar">
            <span aria-hidden>▣</span>
            <span>PXL_ARENA.EXE</span>
          </header>
          <div className="flex flex-1 flex-col items-start p-5">
            <Pxl mood="happy" size={44} animate={false} />
            <p className="mt-3 font-pixel text-xs text-navy">PXL ARENA</p>
            <p className="mt-3 text-sm">
              PSUT&apos;s Codeforces scoreboards, 1v1 duels, GIT GUD quests, and a live view of every PSUT student
              during rated rounds. Sign in with your PSUT Google account.
            </p>
            <span className="h-5" />
            <span className={buttonClasses({ variant: "primary", size: "sm", className: "mt-auto group-hover:bg-acm-hover" })}>
              ▶ Play
            </span>
          </div>
        </a>
        <a href={REVIEWS_URL} className="window lift group flex flex-col">
          <header className="window-bar">
            <span aria-hidden>▣</span>
            <span>PXL_REVIEWS.EXE</span>
          </header>
          <div className="flex flex-1 flex-col items-start p-5">
            <Pxl mood="think" size={44} animate={false} />
            <p className="mt-3 font-pixel text-xs text-navy">PXL REVIEWS</p>
            <p className="mt-3 text-sm">
              Rate a training lecture anonymously with the code shown at the end of class. Trainers see averages and
              comments, never who wrote them.
            </p>
            <span className="h-5" />
            <span className={buttonClasses({ variant: "secondary", size: "sm", className: "mt-auto group-hover:bg-subtle" })}>
              ★ Rate a lecture
            </span>
          </div>
        </a>
        <div className="crt flex flex-col p-4">
          <p className="font-pixel text-[10px]">NEXT ROUNDS</p>
          {upcoming.length ? (
            <ul className="mt-3 flex-1 space-y-2 text-lg leading-tight">
              {upcoming.map((c) => (
                <li key={c.title + c.start.getTime()}>
                  <a href={c.url ?? `${ARENA_URL}/contests`} className="hover:underline" rel="noopener">
                    <span className="mr-2 border border-phosphor/60 px-1 text-base">{SITE_TAG[c.site]}</span>
                    {c.title}
                  </a>
                  <span className="block text-base opacity-75">{timeFmt.format(c.start)} · Amman</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 flex-1 text-lg opacity-80">&gt; see the full list on the Arena</p>
          )}
          <a href={`${ARENA_URL}/contests`} className="mt-3 text-lg underline">
            all contests & calendar →
          </a>
        </div>
      </div>
    </section>
  );
}
