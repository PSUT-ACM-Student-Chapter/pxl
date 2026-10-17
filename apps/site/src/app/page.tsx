import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";
import { type Committee, PastCommittees, PlayerCard } from "@/components/Committees";
import { Storyline } from "@/components/Storyline";
import committeesData from "@/data/committees.json";
import contests from "@/data/contests.json";
import { FAQ, MAP_URL, MISSION, PROGRAMS, REVIEWS_URL, SOCIAL, STATS, STORY, TICKER } from "@/data/site";
import { HIGH_SCORES, TIMELINE } from "@/data/timeline";
import { ARENA_URL, upcomingContests } from "@/lib/upcoming";

// Rebuilt at most every 15 minutes so the upcoming-contests list stays fresh.
export const revalidate = 900;

const committees = committeesData as Committee[];
const current = committees[committees.length - 1];
const past = committees.slice(0, -1).reverse();

const GALLERY = [
  { src: "/photos/img4.jpg", caption: "ACPC 2019: first and second place" },
  { src: "/photos/img1.jpg", caption: "ACPC 2018: first place" },
  { src: "/photos/img3.jpg", caption: "In the contest hall" },
  { src: "/photos/img2.jpg", caption: "ACPC medals" },
];

const ARCHIVE_SECTIONS = ["Marathons", "Mini Marathons", "Contests", "Groups"] as const;

const timeFmt = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Asia/Amman",
});

const SITE_TAG = { codeforces: "CF", atcoder: "AC", psut: "PSUT" } as const;

function SectionHead({ id, kicker, title, children }: { id: string; kicker: string; title: string; children?: React.ReactNode }) {
  return (
    <div className="mb-8 max-w-2xl" id={id}>
      <p className="font-term text-xl text-acm-dark">&gt; {kicker}</p>
      <h2 id={`${id}-h`} className="section-title mt-1">{title}</h2>
      {children && <p className="mt-3 text-ink/80">{children}</p>}
    </div>
  );
}

export default async function Home() {
  const upcoming = await upcomingContests(5);

  return (
    <>
      {/* ---------- HERO ---------- */}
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
              <a href={ARENA_URL} className="btn">
                ▶ ENTER THE ARENA
              </a>
              <a href="#join" className="btn btn-ghost">
                JOIN US
              </a>
            </div>
          </div>

          <div className="relative mx-auto">
            <div className="window w-[300px] sm:w-[360px]">
              <header className="window-bar">
                <span aria-hidden>▣</span>
                <span>PLAYER_1.EXE</span>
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

        {/* Stats + ticker */}
        <div className="border-t-[3px] border-ink bg-navy">
          <dl className="mx-auto grid max-w-6xl grid-cols-2 gap-3 px-4 py-5 sm:grid-cols-4">
            {STATS.map((s) => (
              <div key={s.label} className="crt px-4 py-2">
                <dd className="text-4xl leading-none sm:text-5xl">{s.value}</dd>
                <dt className="text-lg opacity-80">{s.label}</dt>
              </div>
            ))}
          </dl>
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

      <div className="mx-auto max-w-6xl space-y-24 px-4 py-16">
        {/* ---------- ABOUT ---------- */}
        <section aria-labelledby="about-h">
          <SectionHead id="about" kicker="cat README.TXT" title="WHO WE ARE" />
          <div className="grid gap-6 lg:grid-cols-2">
            <Window title="OUR_STORY.TXT">
              <p>{STORY}</p>
              <p className="mt-3">
                By encouraging student chapters on campuses, ACM introduces students to the benefits of a professional
                organization. At PSUT, that has meant more than a decade of training, contests and community.
              </p>
            </Window>
            <Window title="MISSION.TXT" bodyClassName="p-5 paper-lines">
              {MISSION.map((p) => (
                <p key={p.slice(0, 20)} className="mb-3 last:mb-0">
                  {p}
                </p>
              ))}
            </Window>
          </div>
        </section>

        {/* ---------- PROGRAMS ---------- */}
        <section aria-labelledby="programs-h">
          <SectionHead id="programs" kicker="ls ./programs" title="WHAT WE DO">
            From your first loop to the ICPC World Finals.
          </SectionHead>
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {PROGRAMS.map((p) => (
              <li key={p.title} className="window lift flex flex-col">
                <div className="flex items-center gap-3 border-b-[3px] border-ink bg-sky px-4 py-3">
                  <span aria-hidden className="grid h-10 w-10 place-items-center border-[3px] border-ink bg-paper text-xl">
                    {p.icon}
                  </span>
                  <h3 className="font-pixel text-[10px] leading-relaxed">{p.title.toUpperCase()}</h3>
                </div>
                <p className="flex-1 p-4 text-sm">{p.text}</p>
              </li>
            ))}
          </ul>
        </section>

        {/* ---------- PLATFORMS + UPCOMING ---------- */}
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
                <span className="btn mt-auto !text-[9px] group-hover:bg-acm-dark">▶ PLAY</span>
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
                <span className="btn btn-ghost mt-auto !text-[9px]">★ RATE A LECTURE</span>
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

        {/* ---------- HALL OF FAME ---------- */}
        <section aria-labelledby="fame-h">
          <SectionHead id="fame" kicker="cat HIGHSCORES.DAT" title="HALL OF FAME">
            PSUT teams have represented Jordan at the ICPC World Finals three times, and won the ACPC, the JCPC and
            IEEEXtreme.
          </SectionHead>
          <div className="grid items-start gap-6 lg:grid-cols-[1fr_1.1fr]">
            <div className="crt overflow-x-auto p-4">
              <p className="text-center font-pixel text-xs">★ HIGH SCORES ★</p>
              <table className="mt-4 w-full text-lg leading-tight">
                <thead>
                  <tr className="text-left opacity-75">
                    <th className="pb-2 pr-3 font-normal">RANK</th>
                    <th className="pb-2 pr-3 font-normal">TEAM</th>
                    <th className="pb-2 pr-3 font-normal">CONTEST</th>
                    <th className="pb-2 font-normal">YEAR</th>
                  </tr>
                </thead>
                <tbody>
                  {HIGH_SCORES.map((h, i) => (
                    <tr key={i} className={i === 0 ? "text-amber" : ""}>
                      <td className="py-1 pr-3 align-top">{h.rank}</td>
                      <td className="py-1 pr-3 align-top">{h.who}</td>
                      <td className="py-1 pr-3 align-top opacity-90">{h.what}</td>
                      <td className="py-1 align-top">{h.year}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-4 text-center text-base opacity-70">
                + the 2015/16 ACM Excellence Award for Outstanding Community Service
              </p>
            </div>
            <div className="grid grid-cols-3 gap-3">
              {GALLERY.map((g, i) => (
                <figure key={g.src} className={`pixel-frame overflow-hidden ${i === 0 ? "col-span-3" : ""}`}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={g.src} alt={g.caption} loading="lazy" className={`w-full object-cover ${i === 0 ? "aspect-[16/7]" : "aspect-[4/3]"}`} />
                  <figcaption className="border-t-[3px] border-ink bg-paper px-2 py-1 font-term text-base leading-tight sm:text-lg">{g.caption}</figcaption>
                </figure>
              ))}
            </div>
          </div>
        </section>

        {/* ---------- STORY ---------- */}
        <section aria-labelledby="story-h">
          <SectionHead id="story" kicker="load SAVEFILE" title="OUR STORY">
            Pick a year. ★ marks the big ones.
          </SectionHead>
          <Storyline years={TIMELINE} />
        </section>

        {/* ---------- TEAM ---------- */}
        <section aria-labelledby="team-h">
          <SectionHead id="team" kicker="select PLAYER" title={`THE ${current.year}–${current.year + 1} COMMITTEE`}>
            The students running the chapter this year. Tap a card to find them on LinkedIn.
          </SectionHead>
          <figure className="pixel-frame mb-8 overflow-hidden">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/photos/committee-2025.jpg" alt={`The ${current.year}–${current.year + 1} committee`} loading="lazy" className="aspect-[16/7] w-full object-cover" />
          </figure>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {current.members.map((m) => (
              <PlayerCard key={m.name + m.role} m={m} />
            ))}
          </div>

          <Window title="PAST_COMMITTEES.LOG" className="mt-12">
            <p className="mb-4 text-sm">Every committee since the chapter was founded in 2014. Thank you, all of you.</p>
            <PastCommittees committees={past} />
          </Window>
        </section>

        {/* ---------- CONTEST ARCHIVE ---------- */}
        <section aria-labelledby="archive-h">
          <SectionHead id="archive" kicker="ls ./archive" title="CONTEST ARCHIVE">
            Every PSUT Coding Marathon and Mini Marathon is still online. Practice on the real thing.
          </SectionHead>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {ARCHIVE_SECTIONS.map((sec) => (
              <Window key={sec} title={sec.toUpperCase().replace(" ", "_")} bodyClassName="p-3">
                <ul className="space-y-1">
                  {contests
                    .filter((c) => c.section === sec)
                    .sort((a, b) => (b.year || "0").localeCompare(a.year || "0"))
                    .map((c) => (
                      <li key={c.url}>
                        <a href={c.url} rel="noopener" className="flex items-baseline justify-between gap-2 px-1 py-0.5 text-sm hover:bg-sky">
                          <span>{c.name.replace("PSUT ", "")}</span>
                          <span className="shrink-0 font-term text-lg text-ink/60">{c.year}</span>
                        </a>
                      </li>
                    ))}
                </ul>
              </Window>
            ))}
          </div>
        </section>

        {/* ---------- JOIN + FAQ ---------- */}
        <section aria-labelledby="join-h">
          <SectionHead id="join" kicker="./start --new-game" title="JOIN THE CHAPTER" />
          <div className="grid gap-6 lg:grid-cols-2">
            <ol className="space-y-4">
              {[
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
                  cta: { href: ARENA_URL, label: "OPEN ARENA" },
                },
                {
                  n: "3",
                  t: "Come to a training",
                  d: "Start at your level, and try the Mini Coding Marathon if you are new to contests.",
                  cta: null,
                },
              ].map((s) => (
                <li key={s.n} className="window flex gap-4 p-4">
                  <span className="grid h-12 w-12 shrink-0 place-items-center border-[3px] border-ink bg-acm font-pixel text-sm text-white">
                    {s.n}
                  </span>
                  <div className="flex-1">
                    <h3 className="font-semibold">{s.t}</h3>
                    <p className="text-sm text-ink/80">{s.d}</p>
                    {s.cta && (
                      <a href={s.cta.href} rel="noopener" className="btn btn-ghost mt-3 !px-3 !py-2 !text-[9px]">
                        {s.cta.label} →
                      </a>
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

        {/* ---------- CONTACT ---------- */}
        <section aria-labelledby="contact-h" className="grid items-center gap-8 lg:grid-cols-[auto_1fr]">
          <Pxl mood="wow" size={120} className="mx-auto" />
          <div>
            <SectionHead id="contact" kicker="ping psutacm" title="SAY HI" />
            <div className="flex flex-wrap gap-3">
              {SOCIAL.map((s) => (
                <a key={s.href} href={s.href} rel="noopener" className="btn">
                  {s.short.toUpperCase()} ↗
                </a>
              ))}
              <a href={MAP_URL} rel="noopener" className="btn btn-ghost">
                📍 FIND PSUT
              </a>
            </div>
            <p className="mt-4 text-sm text-ink/75">Princess Sumaya University for Technology, Al-Jubaiha, Amman, Jordan.</p>
          </div>
        </section>
      </div>
    </>
  );
}
