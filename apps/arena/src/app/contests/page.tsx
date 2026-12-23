import { asc, inArray } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { CopyButton } from "@/components/CopyButton";
import { dayMonthFmt } from "@/components/format";
import { Pxl } from "@/components/Pxl";
import { CONTEST_TABS as TABS } from "@/components/sections";
import { Tabs } from "@/components/Tabs";
import { Window } from "@/components/Window";
import { db, minidivs } from "@/db";
import { atcoderUpcoming } from "@/lib/atcoder";
import { baseUrl } from "@/lib/base-url";
import { serverNow } from "@/lib/clock";
import { currentPolicy } from "@/lib/policy";
import { contestsState, hiddenRounds, liveTick, liveView } from "@/lib/live";
import { setLiveRoundHidden } from "../admin/actions";
import { ConfirmButton } from "../admin/forms";
import { LiveTerminal } from "../live/LiveTerminal";
import { RoundAnalysisView } from "@/components/RoundAnalysisView";
import { roundAnalysis } from "@/lib/rated-rounds";
import type { AnalysisWindow } from "@/lib/round-analysis";
import { RoundResultsView } from "./RoundResultsView";

export const metadata: Metadata = { title: "Rounds · PXL Arena" };

const VALID_WINDOWS = new Set<AnalysisWindow>(["10", "30", "semester", "all"]);

const dayFmt = new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "Asia/Amman" });
const timeFmt = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Amman" });

type Tab = keyof typeof TABS;
type SiteFilter = "all" | "codeforces" | "atcoder" | "minidivs";

const LEGACY_SITE_TABS = new Set<SiteFilter>(["codeforces", "atcoder", "minidivs"]);

// AtCoder's own series colours: ABC blue, ARC orange, AGC red, AHC green.
const ATCODER_KIND: Record<string, string> = {
  ABC: "bg-acm text-white",
  ARC: "bg-amber",
  AGC: "bg-signal text-white",
  AHC: "bg-phosphor",
  other: "bg-beige",
};

const TAB_SUBTITLE: Record<Tab, string> = {
  upcoming: "upcoming Codeforces rounds, AtCoder contests and PSUT Mini Divs. never miss a start.",
  live: "follow every PSUT submission, live standings and round awards in real time.",
  results: "after every rated round: who climbed, who slipped, and who ranked up.",
  analysis: "club-wide round trends, division splits, upsolve follow-through and problem walls.",
};

function length(sec: number) {
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  return h >= 24 ? `${Math.round(h / 24)} days` : h ? `${h}h${m ? ` ${m}m` : ""}` : `${m} min`;
}

function until(ms: number) {
  const m = Math.max(0, Math.round(ms / 60000));
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  return d ? `in ${d}d ${h}h` : h ? `in ${h}h ${m % 60}m` : `in ${m}m`;
}

/** The date block on the left of each row: weekday, day + month and the Amman time. */
function When({ at, live }: { at: Date | number; live: boolean }) {
  return (
    <div className={`w-20 shrink-0 border-2 border-line px-1 py-1 text-center leading-tight ${live ? "bg-signal text-white" : "bg-sky/50"}`}>
      <div className="font-pixel text-[8px]">{live ? "LIVE" : dayFmt.format(at).toUpperCase()}</div>
      <div className="text-sm font-semibold">{dayMonthFmt.format(at)}</div>
      <div className="font-term text-lg">{timeFmt.format(at)}</div>
    </div>
  );
}

type TimelineItem = {
  key: string;
  site: "codeforces" | "atcoder" | "minidivs";
  startMs: number;
  live: boolean;
  badge: string;
  badgeClass: string;
  title: string;
  href: string;
  external: boolean;
  meta: string;
  actions: React.ReactNode;
};

export default async function ContestsPage({ searchParams }: PageProps<"/contests">) {
  const sp = await searchParams;
  const [state, now] = await Promise.all([contestsState({ backgroundRefresh: true }), serverNow()]);
  const cfRounds = [...state.live, ...state.upcoming].filter((c) => c.start + c.durationSec * 1000 > now);
  const isLive = cfRounds.some((c) => c.start <= now);
  const rawTab = typeof sp.tab === "string" ? sp.tab : undefined;
  const rawSite = typeof sp.site === "string" ? sp.site : undefined;
  const roundParam = typeof sp.round === "string" ? sp.round : undefined;
  const rawWindow = typeof sp.window === "string" ? sp.window : undefined;
  const analysisWindow: AnalysisWindow = rawWindow && VALID_WINDOWS.has(rawWindow as AnalysisWindow) ? (rawWindow as AnalysisWindow) : "30";

  let tab: Tab;
  let site: SiteFilter = "all";

  if (rawTab && Object.hasOwn(TABS, rawTab)) {
    tab = rawTab as Tab;
  } else if (rawTab && LEGACY_SITE_TABS.has(rawTab as SiteFilter)) {
    // Legacy links (/contests?tab=codeforces|atcoder|minidivs) land cleanly on Upcoming filtered to that site.
    tab = "upcoming";
    site = rawTab as SiteFilter;
  } else if (roundParam) {
    tab = "results";
  } else {
    tab = isLive ? "live" : "upcoming";
  }

  if (rawSite && (rawSite === "all" || LEGACY_SITE_TABS.has(rawSite as SiteFilter))) {
    site = rawSite as SiteFilter;
  }

  // Fetch tab-specific data lazily so switching tabs stays fast.
  const [upcomingData, liveData, analysisData] = await Promise.all([
    tab === "upcoming"
      ? Promise.all([
          baseUrl(),
          atcoderUpcoming({ backgroundRefresh: true }),
          db
            .select()
            .from(minidivs)
            .where(inArray(minidivs.status, ["lobby", "running"]))
            .orderBy(asc(minidivs.startsAt)),
        ])
      : null,
    tab === "live"
      ? (async () => {
          await liveTick().catch(() => {});
          return liveView();
        })()
      : null,
    tab === "analysis" ? roundAnalysis(analysisWindow) : null,
  ]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex items-end gap-4">
          <Pxl mood={isLive ? "wow" : "happy"} size={60} />
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">ROUNDS</h1>
              {isLive && (
                <Link
                  href="/contests?tab=live"
                  className="border-2 border-signal bg-signal px-2 py-0.5 font-pixel text-[8px] text-white hover:brightness-110"
                >
                  <span className="blink">●</span> {state.live.length} LIVE NOW
                </Link>
              )}
            </div>
            <p className="font-term text-xl text-acm-dark">&gt; {TAB_SUBTITLE[tab]}</p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {isLive && tab !== "live" && (
            <Link href="/contests?tab=live" className="btn btn-danger">
              ● WATCH PSUT LIVE ▶
            </Link>
          )}
          {tab === "upcoming" && (
            <Link href="/minidiv?tab=host" className="btn btn-ghost">
              ✚ HOST MINI DIV
            </Link>
          )}
        </div>
      </div>

      <Tabs
        label="Rounds sections"
        tour="contests-tabs"
        tabs={(Object.keys(TABS) as Tab[]).map((t) => ({
          ...TABS[t],
          href: t === "upcoming" && !isLive ? "/contests" : `/contests?tab=${t}`,
          current: t === tab,
          live: t === "live" && isLive,
        }))}
      />

      {tab === "upcoming" && upcomingData && (
        <UpcomingView
          now={now}
          site={site}
          base={upcomingData[0]}
          cfRounds={cfRounds}
          atcoder={upcomingData[1]}
          divs={upcomingData[2]}
        />
      )}

      {tab === "live" && liveData && (
        <div data-tour="live" className="space-y-6">
          <LiveOverride running={cfRounds.filter((c) => c.start <= now)} />
          <LiveTerminal initial={liveData} />
        </div>
      )}

      {tab === "results" && <RoundResultsView roundParam={roundParam} />}

      {tab === "analysis" && analysisData && (
        <RoundAnalysisView data={analysisData.data} window={analysisWindow} semesterName={analysisData.semesterName} />
      )}
    </div>
  );
}

/** Moderators/admins with club.games: hide a round the unrated-name check missed (e.g. a 7-day one), so nothing treats it as live. */
async function LiveOverride({ running }: { running: { id: number; name: string }[] }) {
  const policy = await currentPolicy();
  if (!policy.can("club.games")) return null;
  const hidden = await hiddenRounds();
  if (!running.length && !hidden.length) return null;
  return (
    <div className="border-[3px] border-signal bg-signal/10 p-3">
      <p className="font-pixel text-[9px] leading-relaxed text-signal">⚠ ADMIN OVERRIDE</p>
      <p className="mb-2 text-sm">
        Hiding a round takes it off Live, the banner, Discord and the calendar, and duels stop waiting for it. Only do this
        for an unrated round that slipped through.
      </p>
      <ul className="space-y-2">
        {running.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center gap-3 text-sm">
            <span className="min-w-0 flex-1">{c.name}</span>
            <form action={setLiveRoundHidden}>
              <input type="hidden" name="hide" value="1" />
              <input type="hidden" name="id" value={c.id} />
              <input type="hidden" name="name" value={c.name} />
              <ConfirmButton message={`Hide "${c.name}" everywhere? Everyone stops seeing it as live.`}>HIDE THIS ROUND</ConfirmButton>
            </form>
          </li>
        ))}
        {hidden.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center gap-3 text-sm">
            <span className="min-w-0 flex-1 text-ink/70">Hidden: {c.name}</span>
            <form action={setLiveRoundHidden}>
              <input type="hidden" name="id" value={c.id} />
              <input type="hidden" name="name" value={c.name} />
              <button className="chip">SHOW AGAIN</button>
            </form>
          </li>
        ))}
      </ul>
    </div>
  );
}

function UpcomingView({
  now,
  site,
  base,
  cfRounds,
  atcoder,
  divs,
}: {
  now: number;
  site: SiteFilter;
  base: string;
  cfRounds: Awaited<ReturnType<typeof contestsState>>["upcoming"];
  atcoder: Awaited<ReturnType<typeof atcoderUpcoming>>;
  divs: (typeof minidivs.$inferSelect)[];
}) {
  const feed = `${base}/api/contests.ics`;
  const webcal = feed.replace(/^https?:/, "webcal:");
  const google = `https://calendar.google.com/calendar/render?cid=${encodeURIComponent(webcal)}`;
  const only = (s: string) => `${webcal}?only=${s}`;

  const cfItems: TimelineItem[] = cfRounds.map((c) => {
    const running = c.start <= now;
    return {
      key: `cf-${c.id}`,
      site: "codeforces",
      startMs: c.start,
      live: running,
      badge: "CF",
      badgeClass: "bg-navy text-paper",
      title: c.name,
      href: `https://codeforces.com/contests/${c.id}`,
      external: true,
      meta: `${length(c.durationSec)}`,
      actions: running ? (
        <Link href="/contests?tab=live" className="btn btn-danger">
          ● WATCH PSUT LIVE
        </Link>
      ) : (
        <>
          <a href={`https://codeforces.com/contestRegistration/${c.id}`} target="_blank" rel="noreferrer" className="btn btn-ghost">
            REGISTER ↗
          </a>
          <a href={`/api/contests.ics?id=${c.id}`} className="btn btn-ghost" aria-label={`Add ${c.name} to your calendar`}>
            + CALENDAR
          </a>
        </>
      ),
    };
  });

  const acItems: TimelineItem[] = atcoder.map((c) => {
    const running = c.start <= now;
    return {
      key: `ac-${c.id}`,
      site: "atcoder",
      startMs: c.start,
      live: running,
      badge: c.kind === "other" ? "AC" : c.kind,
      badgeClass: ATCODER_KIND[c.kind] ?? "bg-beige",
      title: c.name,
      href: `https://atcoder.jp/contests/${c.id}`,
      external: true,
      meta: `${length(c.durationSec)} · rated: ${c.rated || "-"}`,
      actions: (
        <>
          <a href={`https://atcoder.jp/contests/${c.id}`} target="_blank" rel="noreferrer" className="btn btn-ghost">
            ATCODER ↗
          </a>
          {!running && (
            <a href={`/api/contests.ics?atcoder=${c.id}`} className="btn btn-ghost" aria-label={`Add ${c.name} to your calendar`}>
              + CALENDAR
            </a>
          )}
        </>
      ),
    };
  });

  const divItems: TimelineItem[] = divs.map((d) => {
    const running = d.status === "running";
    return {
      key: `div-${d.id}`,
      site: "minidivs",
      startMs: d.startsAt ? d.startsAt.getTime() : Number.MAX_SAFE_INTEGER,
      live: running,
      badge: "MINI DIV",
      badgeClass: "bg-grape text-white",
      title: d.title,
      href: `/minidiv/${d.id}`,
      external: false,
      meta: `${d.problemCount} problems · ${d.durationMin} min`,
      actions: (
        <Link href={`/minidiv/${d.id}`} className={running ? "btn btn-ghost" : "btn"}>
          {running ? "STANDINGS ▶" : "JOIN ▶"}
        </Link>
      ),
    };
  });

  const allItems = [...cfItems, ...acItems, ...divItems].sort((a, b) => {
    if (a.live !== b.live) return a.live ? -1 : 1;
    return a.startMs - b.startMs;
  });

  const visible = site === "all" ? allItems : allItems.filter((i) => i.site === site);

  const filters: { id: SiteFilter; label: string; count: number; live: boolean }[] = [
    { id: "all", label: "ALL", count: allItems.length, live: allItems.some((i) => i.live) },
    { id: "codeforces", label: "CODEFORCES", count: cfItems.length, live: cfItems.some((i) => i.live) },
    { id: "atcoder", label: "ATCODER", count: acItems.length, live: acItems.some((i) => i.live) },
    { id: "minidivs", label: "MINI DIVS", count: divItems.length, live: divItems.some((i) => i.live) },
  ];

  const filterHref = (s: SiteFilter) => (s === "all" ? "/contests?tab=upcoming" : `/contests?tab=upcoming&site=${s}`);

  const windowTitle =
    site === "all"
      ? "UPCOMING.SCHEDULE"
      : site === "codeforces"
        ? "CODEFORCES.ROUNDS"
        : site === "atcoder"
          ? "ATCODER.CONTESTS"
          : "PSUT_MINI_DIVS";

  return (
    <div className="space-y-6">
      <Window title={windowTitle} tour="contests-cf">
        <div role="group" aria-label="Filter by platform" className="mb-4 flex flex-wrap items-center gap-2 border-b-2 border-ink/10 pb-3">
          {filters.map((f) => {
            const active = f.id === site;
            return (
              <Link
                key={f.id}
                href={filterHref(f.id)}
                aria-current={active ? "page" : undefined}
                className={`inline-flex items-center gap-1.5 border-2 border-line px-2.5 py-1 text-xs font-semibold ${
                  active ? "bg-acm text-white" : "bg-surface text-ink hover:bg-sky/60"
                }`}
              >
                <span>{f.label}</span>
                <span className={`font-term text-base leading-none ${active ? "text-white/90" : "text-ink/70"}`}>({f.count})</span>
                {f.live && <span className="h-2 w-2 bg-signal" aria-label="live" />}
              </Link>
            );
          })}
        </div>

        {visible.length === 0 ? (
          <p className="font-term text-xl text-ink/70">
            &gt; {site === "minidivs" ? "no Mini Divs scheduled right now." : "no rounds announced for the next two weeks."}
          </p>
        ) : (
          <ul className="divide-y-2 divide-ink/10">
            {visible.map((item) => (
              <li key={item.key} className="flex flex-wrap items-center gap-3 py-3">
                {item.startMs !== Number.MAX_SAFE_INTEGER ? (
                  <When at={item.startMs} live={item.live} />
                ) : (
                  <div className="w-20 shrink-0 border-2 border-dashed border-ink/30 px-1 py-2 text-center text-xs text-ink/70">
                    time TBA
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`inline-block shrink-0 border-2 border-line px-1.5 font-pixel text-[8px] leading-relaxed ${item.badgeClass}`}>
                      {item.badge}
                    </span>
                    {item.external ? (
                      <a href={item.href} target="_blank" rel="noreferrer" className="font-semibold hover:underline">
                        {item.title}
                      </a>
                    ) : (
                      <Link href={item.href} className="font-semibold hover:underline">
                        {item.title}
                      </Link>
                    )}
                  </div>
                  <div className="mt-0.5 text-sm text-ink/75">
                    {item.meta} ·{" "}
                    {item.live ? (
                      <span className="font-semibold text-signal">running now</span>
                    ) : item.startMs !== Number.MAX_SAFE_INTEGER ? (
                      until(item.startMs - now)
                    ) : (
                      "lobby open"
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">{item.actions}</div>
              </li>
            ))}
          </ul>
        )}

        <p className="mt-3 flex flex-wrap items-center gap-2 text-sm text-ink/80">
          Times are Amman time.
          {site === "codeforces" && (
            <a href={only("codeforces")} className="chip">
              📅 CODEFORCES CALENDAR
            </a>
          )}
          {site === "atcoder" && (
            <a href={only("atcoder")} className="chip">
              📅 ATCODER CALENDAR
            </a>
          )}
          {site === "minidivs" && (
            <Link href="/minidiv?tab=host" className="chip">
              HOST A MINI DIV ▶
            </Link>
          )}
        </p>
      </Window>

      <Window title="REMINDERS.CFG" tour="contests-cal">
        <p className="mb-3">
          Subscribe once and your phone&apos;s calendar reminds you <strong>1 hour</strong> and <strong>10 minutes</strong> before
          every <strong>Codeforces</strong> round, <strong>AtCoder</strong> contest and PSUT Mini Div. New contests appear
          automatically.
        </p>
        <div className="flex flex-wrap gap-3">
          <a href={webcal} className="btn">
            📅 SUBSCRIBE TO ALL (APPLE / OUTLOOK)
          </a>
          <a href={google} target="_blank" rel="noreferrer" className="btn btn-ghost">
            GOOGLE CALENDAR ↗
          </a>
          <CopyButton text={feed} label="COPY FEED URL" />
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-ink/75">
          <span>One site only:</span>
          <a href={only("codeforces")} className="chip">
            CODEFORCES
          </a>
          <a href={only("atcoder")} className="chip">
            ATCODER
          </a>
        </div>
      </Window>
    </div>
  );
}
