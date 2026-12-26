import { asc, inArray } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { CopyButton } from "@/components/CopyButton";
import { dayMonthFmt } from "@/components/format";
import { Pxl } from "@/components/Pxl";
import { RoundAnalysisView } from "@/components/RoundAnalysisView";
import { CONTEST_TABS as TABS } from "@/components/sections";
import { Tabs } from "@/components/Tabs";
import { Badge, ButtonLink, FilterBar, PageHeader, buttonClasses, resolveSafeHref, type BadgeTone } from "@/components/ui";
import { Window } from "@/components/Window";
import { db, minidivs } from "@/db";
import { atcoderUpcoming } from "@/lib/atcoder";
import { currentUser } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { serverNow } from "@/lib/clock";
import { formatParticipantModeLabel } from "@/lib/icpc-registration";
import { listUpcomingIcpcContestsForUser, type UpcomingIcpcContestForUser } from "@/lib/icpc-upcoming";
import { contestsState, hiddenRounds, liveTick, liveView } from "@/lib/live";
import { currentPolicy } from "@/lib/policy";
import { roundAnalysis } from "@/lib/rated-rounds";
import type { AnalysisWindow } from "@/lib/round-analysis";
import { setLiveRoundHidden } from "../admin/actions";
import { ConfirmButton } from "../admin/forms";
import { LiveTerminal } from "../live/LiveTerminal";
import { RoundResultsView } from "./RoundResultsView";

export const metadata: Metadata = { title: "Rounds · PXL Arena" };

const VALID_WINDOWS = new Set<AnalysisWindow>(["10", "30", "semester", "all"]);

const dayFmt = new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "Asia/Amman" });
const timeFmt = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Amman" });

type Tab = keyof typeof TABS;
type SiteFilter = "all" | "psut" | "codeforces" | "atcoder" | "minidivs";

const LEGACY_SITE_TABS = new Set<SiteFilter>(["psut", "codeforces", "atcoder", "minidivs"]);

const ATCODER_TONE: Record<string, BadgeTone> = {
  ABC: "info",
  ARC: "warning",
  AGC: "danger",
  AHC: "success",
  other: "neutral",
};

const TAB_SUBTITLE: Record<Tab, string> = {
  upcoming: "Upcoming PSUT ICPC contests, Codeforces rounds, AtCoder contests, and Mini Divs — never miss a start.",
  live: "Follow every PSUT submission, live standings, and round awards in real time.",
  results: "After every rated round: who climbed, who slipped, and who ranked up.",
  analysis: "Club-wide round trends, division splits, upsolve follow-through, and problem walls.",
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
    <div
      className={`w-20 shrink-0 rounded-[2px] border-2 px-1 py-1 text-center leading-tight ${
        live ? "border-signal bg-signal text-white" : "border-line-soft bg-sky/50 text-ink"
      }`}
    >
      <div className="font-pixel text-[8px]">{live ? "LIVE" : dayFmt.format(at).toUpperCase()}</div>
      <div className="text-sm font-semibold">{dayMonthFmt.format(at)}</div>
      <div className="font-mono text-xs font-semibold tabular-nums">{timeFmt.format(at)}</div>
    </div>
  );
}

type TimelineItem = {
  key: string;
  site: "psut" | "codeforces" | "atcoder" | "minidivs";
  startMs: number;
  live: boolean;
  badge: string;
  badgeTone: BadgeTone;
  extraBadges?: Array<{ label: string; tone: BadgeTone }>;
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
  const liveRounds = cfRounds.filter((c) => c.start <= now);
  const isLive = liveRounds.length > 0;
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
            .select({
              id: minidivs.id,
              title: minidivs.title,
              status: minidivs.status,
              startsAt: minidivs.startsAt,
              problemCount: minidivs.problemCount,
              durationMin: minidivs.durationMin,
            })
            .from(minidivs)
            .where(inArray(minidivs.status, ["lobby", "running"]))
            .orderBy(asc(minidivs.startsAt))
            .limit(50),
          currentUser().then((u) =>
            listUpcomingIcpcContestsForUser(
              u ? { id: u.id, email: u.email, studentId: u.studentId } : null,
              now,
            ).catch(() => [] as UpcomingIcpcContestForUser[]),
          ),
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
      <PageHeader
        icon={<Pxl mood={isLive ? "wow" : "happy"} size={56} />}
        title="Rounds"
        badge={
          isLive ? (
            <Link href="/contests?tab=live" className="hover:brightness-110">
              <Badge tone="danger">
                <span className="blink">●</span> {liveRounds.length} live now
              </Badge>
            </Link>
          ) : undefined
        }
        subtitle={TAB_SUBTITLE[tab]}
        actions={
          <>
            {isLive && tab !== "live" && (
              <ButtonLink href="/contests?tab=live" variant="danger" size="sm">
                ● Watch PSUT live
              </ButtonLink>
            )}
            {tab === "upcoming" && (
              <ButtonLink href="/minidiv?tab=host" variant="secondary" size="sm">
                + Host Mini Div
              </ButtonLink>
            )}
          </>
        }
      />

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
          psutContests={upcomingData[3]}
        />
      )}

      {tab === "live" && liveData && (
        <div data-tour="live" className="space-y-6">
          <LiveOverride running={liveRounds} />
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
    <div className="rounded-[2px] border-2 border-signal bg-signal/10 p-3">
      <p className="font-mono text-xs font-bold uppercase text-signal">⚠ Admin Override</p>
      <p className="mb-2 text-sm text-ink/85">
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
              <ConfirmButton message={`Hide "${c.name}" everywhere? Everyone stops seeing it as live.`}>Hide this round</ConfirmButton>
            </form>
          </li>
        ))}
        {hidden.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center gap-3 text-sm">
            <span className="min-w-0 flex-1 text-ink/70">Hidden: {c.name}</span>
            <form action={setLiveRoundHidden}>
              <input type="hidden" name="id" value={c.id} />
              <input type="hidden" name="name" value={c.name} />
              <button type="submit" className={buttonClasses({ variant: "secondary", size: "sm" })}>
                Show again
              </button>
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
  psutContests,
}: {
  now: number;
  site: SiteFilter;
  base: string;
  cfRounds: Awaited<ReturnType<typeof contestsState>>["upcoming"];
  atcoder: Awaited<ReturnType<typeof atcoderUpcoming>>;
  divs: Pick<typeof minidivs.$inferSelect, "id" | "title" | "status" | "startsAt" | "problemCount" | "durationMin">[];
  psutContests: UpcomingIcpcContestForUser[];
}) {
  const feed = `${base}/api/contests.ics`;
  const webcal = feed.replace(/^https?:/, "webcal:");
  const google = `https://calendar.google.com/calendar/render?cid=${encodeURIComponent(webcal)}`;
  const only = (s: string) => `${webcal}?only=${s}`;

  const psutItems: TimelineItem[] = psutContests.map((c) => {
    const running = c.effectiveStatus === "running";
    const durationSec = Math.max(60, Math.round((c.endsAtMs - c.startsAtMs) / 1000));
    const formatLabel = formatParticipantModeLabel(c.participantMode);
    const extraBadges: Array<{ label: string; tone: BadgeTone }> = [
      { label: formatLabel, tone: "neutral" },
    ];
    if (c.registered) {
      extraBadges.push({ label: "Registered ✓", tone: "success" });
    }
    return {
      key: `psut-${c.id}`,
      site: "psut",
      startMs: c.startsAtMs,
      live: running,
      badge: "PSUT",
      badgeTone: running ? "live" : "accent",
      extraBadges,
      title: c.title,
      href: c.hubHref,
      external: false,
      meta: length(durationSec),
      actions: c.registered ? (
        <ButtonLink href={c.hubHref} variant={running ? "primary" : "secondary"} size="sm">
          {running ? "Enter ▶" : "Contest hub"}
        </ButtonLink>
      ) : c.canRegisterNow ? (
        <>
          <ButtonLink href={c.registerHref} variant="primary" size="sm">
            Register →
          </ButtonLink>
          {c.registerHref !== c.hubHref && (
            <ButtonLink href={c.hubHref} variant="secondary" size="sm">
              Details
            </ButtonLink>
          )}
        </>
      ) : (
        <ButtonLink href={c.hubHref} variant="secondary" size="sm">
          {running ? "Enter ▶" : "Details"}
        </ButtonLink>
      ),
    };
  });

  const cfItems: TimelineItem[] = cfRounds.map((c) => {
    const running = c.start <= now;
    return {
      key: `cf-${c.id}`,
      site: "codeforces",
      startMs: c.start,
      live: running,
      badge: "CF",
      badgeTone: "info",
      title: c.name,
      href: `https://codeforces.com/contests/${c.id}`,
      external: true,
      meta: length(c.durationSec),
      actions: running ? (
        <ButtonLink href="/contests?tab=live" variant="danger" size="sm">
          ● Watch PSUT live
        </ButtonLink>
      ) : (
        <>
          <ButtonLink href={`https://codeforces.com/contestRegistration/${c.id}`} external variant="secondary" size="sm">
            Register ↗
          </ButtonLink>
          <a
            href={`/api/contests.ics?id=${c.id}`}
            className={buttonClasses({ variant: "ghost", size: "sm" })}
            aria-label={`Add ${c.name} to your calendar`}
          >
            + Calendar
          </a>
        </>
      ),
    };
  });

  const acItems: TimelineItem[] = atcoder
    .filter((c) => c.start + c.durationSec * 1000 > now)
    .map((c) => {
    const running = c.start <= now;
    const encodedId = encodeURIComponent(c.id);
    return {
      key: `ac-${c.id}`,
      site: "atcoder",
      startMs: c.start,
      live: running,
      badge: c.kind === "other" ? "AC" : c.kind,
      badgeTone: ATCODER_TONE[c.kind] ?? "neutral",
      title: c.name,
      href: `https://atcoder.jp/contests/${encodedId}`,
      external: true,
      meta: `${length(c.durationSec)} · rated: ${c.rated || "-"}`,
      actions: (
        <>
          <ButtonLink href={`https://atcoder.jp/contests/${encodedId}`} external variant="secondary" size="sm">
            AtCoder ↗
          </ButtonLink>
          {!running && (
            <a
              href={`/api/contests.ics?atcoder=${encodedId}`}
              className={buttonClasses({ variant: "ghost", size: "sm" })}
              aria-label={`Add ${c.name} to your calendar`}
            >
              + Calendar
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
      badge: "Mini Div",
      badgeTone: "accent",
      title: d.title,
      href: `/minidiv/${d.id}`,
      external: false,
      meta: `${d.problemCount} problems · ${d.durationMin} min`,
      actions: (
        <ButtonLink href={`/minidiv/${d.id}`} variant={running ? "secondary" : "primary"} size="sm">
          {running ? "Standings ▶" : "Join ▶"}
        </ButtonLink>
      ),
    };
  });

  const allItems = [...psutItems, ...cfItems, ...acItems, ...divItems].sort((a, b) => {
    if (a.live !== b.live) return a.live ? -1 : 1;
    return a.startMs - b.startMs;
  });

  const visible = site === "all" ? allItems : allItems.filter((i) => i.site === site);

  const filters: { id: SiteFilter; label: string; count: number; live: boolean }[] = [
    { id: "all", label: "All", count: allItems.length, live: allItems.some((i) => i.live) },
    ...(psutItems.length > 0 || site === "psut"
      ? [{ id: "psut" as const, label: "PSUT ICPC", count: psutItems.length, live: psutItems.some((i) => i.live) }]
      : []),
    { id: "codeforces", label: "Codeforces", count: cfItems.length, live: cfItems.some((i) => i.live) },
    { id: "atcoder", label: "AtCoder", count: acItems.length, live: acItems.some((i) => i.live) },
    { id: "minidivs", label: "Mini Divs", count: divItems.length, live: divItems.some((i) => i.live) },
  ];

  const filterHref = (s: SiteFilter) => (s === "all" ? "/contests?tab=upcoming" : `/contests?tab=upcoming&site=${s}`);

  const windowTitle =
    site === "all"
      ? "Upcoming Schedule"
      : site === "psut"
        ? "PSUT ICPC Contests"
        : site === "codeforces"
          ? "Codeforces Rounds"
          : site === "atcoder"
            ? "AtCoder Contests"
            : "PSUT Mini Divs";

  return (
    <div className="space-y-6">
      <Window title={windowTitle} tour="contests-cf">
        <FilterBar className="mb-4 items-center">
          <div role="group" aria-label="Filter by platform" className="flex flex-wrap items-center gap-2">
            {filters.map((f) => {
              const active = f.id === site;
              return (
                <Link
                  key={f.id}
                  href={filterHref(f.id)}
                  aria-current={active ? "page" : undefined}
                  className={`inline-flex min-h-8 items-center gap-1.5 rounded-[2px] border-2 px-2.5 py-1 font-mono text-xs font-semibold transition-colors pointer-coarse:min-h-11 ${
                    active
                      ? "border-control bg-acm text-white"
                      : "border-line-soft bg-surface text-ink hover:border-control hover:bg-subtle"
                  }`}
                >
                  <span>{f.label}</span>
                  <span className={`tabular-nums ${active ? "text-white/85" : "text-ink/65"}`}>({f.count})</span>
                  {f.live && (
                    <>
                      <span className={`h-2 w-2 rounded-full ${active ? "bg-white" : "bg-signal"}`} aria-hidden />
                      <span className="sr-only">(live)</span>
                    </>
                  )}
                </Link>
              );
            })}
          </div>
        </FilterBar>

        {visible.length === 0 ? (
          <p className="text-sm text-ink/75">
            {site === "psut"
              ? "No upcoming PSUT ICPC contests scheduled right now."
              : site === "minidivs"
                ? "No Mini Divs scheduled right now."
                : "No rounds announced for the next two weeks."}
          </p>
        ) : (
          <ul className="divide-y divide-line-soft">
            {visible.map((item) => {
              const safe = resolveSafeHref(item.href);
              return (
                <li key={item.key} className="flex flex-wrap items-center gap-3 py-3">
                  {item.startMs !== Number.MAX_SAFE_INTEGER ? (
                    <When at={item.startMs} live={item.live} />
                  ) : (
                    <div className="w-20 shrink-0 rounded-[2px] border-2 border-dashed border-line-soft px-1 py-2 text-center text-xs text-ink/70">
                      Time TBA
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={item.badgeTone}>{item.badge}</Badge>
                      {item.extraBadges?.map((b) => (
                        <Badge key={b.label} tone={b.tone}>
                          {b.label}
                        </Badge>
                      ))}
                      {safe ? (
                        item.external || safe.external ? (
                          <a
                            href={safe.href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-semibold text-title hover:underline"
                          >
                            {item.title}
                          </a>
                        ) : (
                          <Link href={safe.href} className="font-semibold text-title hover:underline">
                            {item.title}
                          </Link>
                        )
                      ) : (
                        <span className="font-semibold text-title">{item.title}</span>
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
                  <div className="flex flex-wrap items-center gap-2">{item.actions}</div>
                </li>
              );
            })}
          </ul>
        )}

        <p className="mt-3 flex flex-wrap items-center gap-2 text-xs text-ink/75">
          <span>Times are shown in Amman time.</span>
          {site === "codeforces" && (
            <a href={only("codeforces")} className={buttonClasses({ variant: "ghost", size: "sm" })}>
              📅 Codeforces calendar
            </a>
          )}
          {site === "atcoder" && (
            <a href={only("atcoder")} className={buttonClasses({ variant: "ghost", size: "sm" })}>
              📅 AtCoder calendar
            </a>
          )}
          {site === "minidivs" && (
            <ButtonLink href="/minidiv?tab=host" variant="ghost" size="sm">
              Host a Mini Div ▶
            </ButtonLink>
          )}
        </p>
      </Window>

      <Window title="Calendar Reminders" tour="contests-cal">
        <p className="mb-3 text-sm text-ink/85">
          Subscribe once and your phone&apos;s calendar reminds you <strong>1 hour</strong> and <strong>10 minutes</strong> before
          every <strong>Codeforces</strong> round, <strong>AtCoder</strong> contest, and PSUT Mini Div. New contests appear
          automatically.
        </p>
        <div className="flex flex-wrap items-center gap-2.5">
          <a href={webcal} className={buttonClasses({ variant: "primary", size: "sm" })}>
            📅 Subscribe to all (Apple / Outlook)
          </a>
          <ButtonLink href={google} external variant="secondary" size="sm">
            Google Calendar ↗
          </ButtonLink>
          <CopyButton text={feed} label="Copy feed URL" />
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-ink/75">
          <span>One site only:</span>
          <a href={only("codeforces")} className={buttonClasses({ variant: "ghost", size: "sm" })}>
            Codeforces
          </a>
          <a href={only("atcoder")} className={buttonClasses({ variant: "ghost", size: "sm" })}>
            AtCoder
          </a>
        </div>
      </Window>
    </div>
  );
}
