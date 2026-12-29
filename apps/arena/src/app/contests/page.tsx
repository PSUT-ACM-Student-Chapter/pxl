import type { Metadata } from "next";
import Link from "next/link";
import { Empty } from "@/components/Empty";
import { dayMonthFmt } from "@/components/format";
import { PostHogTrackMount } from "@/components/PostHogTrackMount";
import { Pxl } from "@/components/Pxl";
import { RoundAnalysisView } from "@/components/RoundAnalysisView";
import { CONTEST_TABS as TABS } from "@/components/sections";
import { Tabs } from "@/components/Tabs";
import {
  Badge,
  ButtonLink,
  Card,
  FilterBar,
  PageHeader,
  buttonClasses,
  resolveSafeHref,
  type BadgeTone,
} from "@/components/ui";
import { Window } from "@/components/Window";
import { atcoderUpcoming } from "@/lib/atcoder";
import { currentUser } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { serverNow } from "@/lib/clock";
import { getContestCapabilities } from "@/lib/contest-policy";
import { listUnifiedClubContests } from "@/lib/contests-unified";
import {
  buildPsutRowMeta,
  contestKindBadge,
  filterUnifiedClubContests,
  pickRowSecondaryBadge,
  resolveContestsRoute,
  sortUnifiedClubContests,
  type ClubDeliveryFilter,
  type ClubKindFilter,
  type ClubScopeFilter,
  type ContestKind,
  type ContestsTab,
  type FeedSourceFilter,
  type ResultsSubView,
  type UnifiedClubContest,
} from "@/lib/contests-unified-rules";
import { listSeatMapTemplates } from "@/lib/icpc-seat-map-store";
import { listUpcomingIcpcContestsForUser, type UpcomingIcpcContestForUser } from "@/lib/icpc-upcoming";
import { contestsState, hiddenRounds, liveTick, liveView } from "@/lib/live";
import { checkFeature, currentPolicy } from "@/lib/policy";
import { listNativeVaultPolygonProblems } from "@/lib/problem-vault";
import { roundAnalysis } from "@/lib/rated-rounds";
import type { AnalysisWindow } from "@/lib/round-analysis";
import { setLiveRoundHidden } from "../admin/actions";
import { ConfirmButton } from "../admin/forms";
import { LiveTerminal } from "../live/LiveTerminal";
import { CalendarSubscribeMenu, OrganizerToolsMenu } from "./ContestsHeaderTools";
import { RoundResultsView } from "./RoundResultsView";
import { UnifiedContestCreator } from "./UnifiedContestCreator";

export const metadata: Metadata = { title: "Contests · PXL Arena" };

const VALID_WINDOWS = new Set<AnalysisWindow>(["10", "30", "semester", "all"]);

const dayFmt = new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "Asia/Amman" });
const timeFmt = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Amman" });

const ATCODER_TONE: Record<string, BadgeTone> = {
  ABC: "info",
  ARC: "warning",
  AGC: "danger",
  AHC: "success",
  other: "neutral",
};

const TAB_SUBTITLE: Record<ContestsTab, string> = {
  all: "PSUT contests, Codeforces rounds, and AtCoder contests in one timeline.",
  live: "Follow every PSUT submission, live standings, and round awards in real time.",
  results: "Rated round deltas, rank-ups, and club-wide division analysis.",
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

type UnifiedFeedRow = {
  key: string;
  source: "psut" | "codeforces" | "atcoder";
  startMs: number | null;
  sortTimeMs: number;
  live: boolean;
  isActive: boolean;
  primaryBadge: { label: string; tone: BadgeTone };
  secondaryBadge?: { label: string; tone: BadgeTone } | null;
  title: string;
  href: string;
  external: boolean;
  meta: string;
  actions: React.ReactNode;
};

export default async function ContestsPage({ searchParams }: PageProps<"/contests">) {
  const sp = await searchParams;
  const [state, now, user, policy, icpcGate, tourneyGate, minidivGate] = await Promise.all([
    contestsState({ backgroundRefresh: true }),
    serverNow(),
    currentUser(),
    currentPolicy(),
    checkFeature("icpc"),
    checkFeature("tournaments"),
    checkFeature("minidiv"),
  ]);

  const cfRounds = [...state.live, ...state.upcoming].filter((c) => c.start + c.durationSec * 1000 > now);
  const liveRounds = cfRounds.filter((c) => c.start <= now);
  const isCfLive = liveRounds.length > 0;

  const roundParam = typeof sp.round === "string" ? sp.round : undefined;
  const rawWindow = typeof sp.window === "string" ? sp.window : undefined;
  const analysisWindow: AnalysisWindow =
    rawWindow && VALID_WINDOWS.has(rawWindow as AnalysisWindow) ? (rawWindow as AnalysisWindow) : "30";

  const route = resolveContestsRoute(
    {
      tab: sp.tab,
      view: sp.view,
      source: sp.source,
      site: sp.site,
      kind: sp.kind,
      delivery: sp.delivery,
      scope: sp.scope,
      round: roundParam,
    },
    isCfLive,
  );

  const rawCreate = typeof sp.create === "string" ? sp.create.trim().toLowerCase() : "";
  const defaultOpenCreate = rawCreate === "1" || rawCreate === "icpc" || rawCreate === "tournament" || rawCreate === "minidiv";
  const defaultCreateKind: ContestKind | undefined =
    rawCreate === "icpc" || rawCreate === "tournament" || rawCreate === "minidiv" ? rawCreate : undefined;
  const rawCreateSource = typeof sp.source === "string" ? sp.source.trim().toLowerCase() : "";
  const defaultCreateSource = defaultOpenCreate && rawCreateSource === "polygon" ? ("polygon" as const) : undefined;

  const caps = await getContestCapabilities(user, policy, {
    icpcWritable: icpcGate.writable,
    tournamentsWritable: tourneyGate.writable,
    minidivWritable: minidivGate.writable,
  });
  const creatorPermissions = {
    minidiv: caps.canCreateMinidiv,
    tournament: caps.canCreateTournament,
    icpc: caps.canCreateIcpc,
    canProctorIde: caps.canProctorIde,
    canUsePolygon: caps.canUsePolygon,
    canManageVault: caps.canManageVault,
    hasCfHandle: Boolean(user?.cfHandle),
  };

  // Load only the data needed for the active tab (club snapshot uses a 20s TTL cache).
  const needClubData = route.tab === "all" || !isCfLive;
  const needFeedExtras = route.tab === "all";
  const needActiveExternal = needFeedExtras && route.scope === "active";
  const needIcpcViewerInfo =
    needActiveExternal &&
    (icpcGate.visible || caps.canManageIcpc) &&
    (route.source === "all" || route.source === "psut") &&
    (route.kind === "all" || route.kind === "icpc");
  const needVaultPicker = caps.canCreateMinidiv && caps.canUsePolygon;
  const [clubData, seatMapTemplates, vaultPolygonProblems, feedExtras, liveData, analysisData] = await Promise.all([
    needClubData
      ? listUnifiedClubContests({
          includeIcpc: icpcGate.visible || caps.canManageIcpc,
          includeTournaments: tourneyGate.visible,
          includeMinidivs: minidivGate.visible,
          canManageIcpc: caps.canManageIcpc,
          canManageTournaments: caps.canManageTournaments,
          nowMs: now,
        })
      : Promise.resolve([] as UnifiedClubContest[]),
    caps.canCreateIcpc ? listSeatMapTemplates().catch(() => []) : Promise.resolve([]),
    needVaultPicker ? listNativeVaultPolygonProblems(80).catch(() => []) : Promise.resolve([]),
    needFeedExtras
      ? Promise.all([
          baseUrl(),
          needActiveExternal ? atcoderUpcoming({ backgroundRefresh: true }) : Promise.resolve([]),
          needIcpcViewerInfo
            ? listUpcomingIcpcContestsForUser(
                user ? { id: user.id, email: user.email, studentId: user.studentId } : null,
                now,
              ).catch(() => [] as UpcomingIcpcContestForUser[])
            : Promise.resolve([] as UpcomingIcpcContestForUser[]),
        ])
      : null,
    route.tab === "live"
      ? (async () => {
          await liveTick().catch(() => {});
          return liveView();
        })()
      : null,
    route.tab === "results" && route.resultsView === "analysis" ? roundAnalysis(analysisWindow) : null,
  ]);

  const clubLiveCount = clubData.filter((c) => c.isLive).length;
  const totalLiveCount = liveRounds.length + clubLiveCount;

  return (
    <div className="space-y-6">
      <PostHogTrackMount
        key={`contest-hub:${route.tab}`}
        event="contest_hub_viewed"
        properties={{ tab: route.tab }}
      />
      <PageHeader
        icon={<Pxl mood={totalLiveCount > 0 ? "wow" : "happy"} size={56} />}
        title="Contests"
        badge={
          isCfLive ? (
            <Link href="/contests?tab=live" className="hover:brightness-110">
              <Badge tone="danger">
                <span className="blink">●</span> {liveRounds.length} live now
              </Badge>
            </Link>
          ) : clubLiveCount > 0 ? (
            <Badge tone="live">
              <span className="blink">●</span> {clubLiveCount} PSUT live
            </Badge>
          ) : undefined
        }
        subtitle={TAB_SUBTITLE[route.tab]}
        actions={
          <>
            {isCfLive && route.tab !== "live" && (
              <ButtonLink href="/contests?tab=live" variant="danger" size="sm">
                ● Watch PSUT live
              </ButtonLink>
            )}
            {caps.canManageVault && (
              <ButtonLink href="/contests/vault" variant="secondary" size="sm">
                Problem Vault
              </ButtonLink>
            )}
            {(caps.canManageSeatMaps || caps.canAccessBackupJudges) && (
              <OrganizerToolsMenu
                canManageSeatMaps={caps.canManageSeatMaps}
                canAccessBackupJudges={caps.canAccessBackupJudges}
              />
            )}
            {caps.canCreateAny && (
              <UnifiedContestCreator
                permissions={creatorPermissions}
                nowMs={now}
                seatMapTemplates={seatMapTemplates}
                vaultPolygonProblems={vaultPolygonProblems}
                defaultOpen={defaultOpenCreate}
                defaultKind={defaultCreateKind}
                defaultSource={defaultCreateSource}
              />
            )}
          </>
        }
      />

      <Tabs
        label="Contests sections"
        tour="contests-tabs"
        tabs={(Object.keys(TABS) as ContestsTab[]).map((t) => ({
          ...TABS[t],
          href: t === "all" && !isCfLive ? "/contests" : `/contests?tab=${t}`,
          current: t === route.tab,
          live: (t === "live" && isCfLive) || (t === "all" && totalLiveCount > 0),
        }))}
      />

      {route.tab === "all" && feedExtras && (
        <UnifiedFeedView
          now={now}
          base={feedExtras[0]}
          clubItems={clubData}
          cfRounds={cfRounds}
          atcoder={feedExtras[1]}
          icpcViewerInfo={feedExtras[2]}
          source={route.source}
          kind={route.kind}
          delivery={route.delivery}
          scope={route.scope}
        />
      )}

      {route.tab === "live" && liveData && (
        <div data-tour="live" className="space-y-6">
          <LiveOverride running={liveRounds} />
          <LiveTerminal initial={liveData} />
        </div>
      )}

      {route.tab === "results" && (
        <ResultsAndAnalysisView
          view={route.resultsView}
          roundParam={roundParam}
          analysisWindow={analysisWindow}
          analysisData={analysisData}
        />
      )}
    </div>
  );
}

function parseSafeOrigin(raw: string): string {
  try {
    const u = new URL(raw.trim());
    if (u.protocol === "http:" || u.protocol === "https:") return u.origin;
  } catch {
    // Fall back to relative paths
  }
  return "";
}

function filterPillCls(active: boolean) {
  return `inline-flex min-h-8 items-center gap-1.5 rounded-[2px] border-2 px-2.5 py-1 font-mono text-xs font-semibold transition-colors focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber pointer-coarse:min-h-11 ${
    active
      ? "border-control bg-acm text-white"
      : "border-line-soft bg-surface text-ink hover:border-control hover:bg-subtle"
  }`;
}

function UnifiedFeedView({
  now,
  base,
  clubItems,
  cfRounds,
  atcoder,
  icpcViewerInfo,
  source,
  kind,
  delivery,
  scope,
}: {
  now: number;
  base: string;
  clubItems: UnifiedClubContest[];
  cfRounds: Awaited<ReturnType<typeof contestsState>>["upcoming"];
  atcoder: Awaited<ReturnType<typeof atcoderUpcoming>>;
  icpcViewerInfo: UpcomingIcpcContestForUser[];
  source: FeedSourceFilter;
  kind: ClubKindFilter;
  delivery: ClubDeliveryFilter;
  scope: ClubScopeFilter;
}) {
  const safeOrigin = parseSafeOrigin(base);
  const feed = safeOrigin ? `${safeOrigin}/api/contests.ics` : "/api/contests.ics";
  const webcal = safeOrigin ? feed.replace(/^https?:/i, "webcal:") : "/api/contests.ics";
  const google = safeOrigin ? `https://calendar.google.com/calendar/render?cid=${encodeURIComponent(webcal)}` : "";
  const only = (s: string) => `${webcal}?only=${s}`;

  const icpcById = new Map(icpcViewerInfo.map((c) => [c.id, c]));

  const activeClubAll = clubItems.filter((c) => c.isActive);
  const pastClubAll = clubItems.filter((c) => !c.isActive);

  // Build PSUT rows respecting kind/delivery when scoped to PSUT or Past.
  const effectiveKind: ClubKindFilter = source === "psut" || scope === "past" ? kind : "all";
  const effectiveDelivery: ClubDeliveryFilter = source === "psut" || scope === "past" ? delivery : "all";

  const scopedClub = sortUnifiedClubContests(
    filterUnifiedClubContests(clubItems, {
      kind: effectiveKind,
      delivery: effectiveDelivery,
      scope,
    }),
    scope,
  );

  const psutRows: UnifiedFeedRow[] = scopedClub.map((item) => {
    const viewerIcpc = item.kind === "icpc" ? icpcById.get(item.id) : undefined;
    const primaryBadge = contestKindBadge(item.kind);
    const secondaryBadge = pickRowSecondaryBadge({
      status: item.status,
      deliveryMode: item.deliveryMode,
      venue: item.venue,
      registered: viewerIcpc?.registered,
    });
    const meta = buildPsutRowMeta({
      kind: item.kind,
      problemSource: item.problemSource,
      meta: item.meta,
      isRated: item.isRated,
      deliveryMode: item.deliveryMode,
      venue: item.venue,
      status: item.status,
      registered: viewerIcpc?.registered,
    });

    const primaryAction =
      viewerIcpc && !viewerIcpc.registered && viewerIcpc.canRegisterNow ? (
        <ButtonLink href={viewerIcpc.registerHref} variant="primary" size="sm">
          Register →
        </ButtonLink>
      ) : (
        <ButtonLink href={item.href} variant={item.primaryVariant} size="sm">
          {item.primaryCta}
        </ButtonLink>
      );

    return {
      key: item.key,
      source: "psut",
      startMs: item.startsAtMs,
      sortTimeMs: item.sortTimeMs,
      live: item.isLive,
      isActive: item.isActive,
      primaryBadge,
      secondaryBadge,
      title: item.title,
      href: item.href,
      external: false,
      meta,
      actions: (
        <>
          {item.secondaryHref && item.secondaryLabel && (
            <ButtonLink href={item.secondaryHref} variant="ghost" size="sm">
              {item.secondaryLabel}
            </ButtonLink>
          )}
          {primaryAction}
        </>
      ),
    };
  });

  const cfRows: UnifiedFeedRow[] =
    scope === "active"
      ? cfRounds.map((c) => {
          const running = c.start <= now;
          return {
            key: `cf:${c.id}`,
            source: "codeforces",
            startMs: c.start,
            sortTimeMs: c.start,
            live: running,
            isActive: true,
            primaryBadge: { label: "CF", tone: "info" },
            title: c.name,
            href: `https://codeforces.com/contests/${c.id}`,
            external: true,
            meta: length(c.durationSec),
            actions: running ? (
              <ButtonLink href="/contests?tab=live" variant="danger" size="sm">
                ● Watch live
              </ButtonLink>
            ) : (
              <>
                <a
                  href={`/api/contests.ics?id=${c.id}`}
                  className={buttonClasses({ variant: "ghost", size: "sm" })}
                  aria-label={`Add ${c.name} to your calendar`}
                >
                  + Cal
                </a>
                <ButtonLink href={`https://codeforces.com/contestRegistration/${c.id}`} external variant="secondary" size="sm">
                  Register ↗
                </ButtonLink>
              </>
            ),
          };
        })
      : [];

  const acRows: UnifiedFeedRow[] =
    scope === "active"
      ? atcoder
          .filter((c) => c.start + c.durationSec * 1000 > now)
          .map((c) => {
            const running = c.start <= now;
            const encodedId = encodeURIComponent(c.id);
            return {
              key: `ac:${c.id}`,
              source: "atcoder",
              startMs: c.start,
              sortTimeMs: c.start,
              live: running,
              isActive: true,
              primaryBadge: {
                label: c.kind === "other" ? "AC" : c.kind,
                tone: ATCODER_TONE[c.kind] ?? "neutral",
              },
              title: c.name,
              href: `https://atcoder.jp/contests/${encodedId}`,
              external: true,
              meta: `${length(c.durationSec)}${c.rated && c.rated !== "-" ? ` · rated ${c.rated}` : ""}`,
              actions: (
                <>
                  {!running && (
                    <a
                      href={`/api/contests.ics?atcoder=${encodedId}`}
                      className={buttonClasses({ variant: "ghost", size: "sm" })}
                      aria-label={`Add ${c.name} to your calendar`}
                    >
                      + Cal
                    </a>
                  )}
                  <ButtonLink href={`https://atcoder.jp/contests/${encodedId}`} external variant="secondary" size="sm">
                    AtCoder ↗
                  </ButtonLink>
                </>
              ),
            };
          })
      : [];

  const combinedActive = [...psutRows, ...cfRows, ...acRows].sort((a, b) => {
    if (a.live !== b.live) return a.live ? -1 : 1;
    const aStart = a.startMs ?? Number.MAX_SAFE_INTEGER;
    const bStart = b.startMs ?? Number.MAX_SAFE_INTEGER;
    if (aStart !== bStart) return aStart - bStart;
    return b.sortTimeMs - a.sortTimeMs;
  });

  const visible: UnifiedFeedRow[] =
    scope === "past"
      ? psutRows
      : source === "all"
        ? combinedActive
        : source === "psut"
          ? psutRows
          : source === "codeforces"
            ? cfRows
            : acRows;

  // Live spotlight shows currently running contests cleanly pinned above the list when viewing Active.
  const spotlightLive = scope === "active" ? visible.filter((item) => item.live) : [];
  const listItems = spotlightLive.length > 0 ? visible.filter((item) => !item.live) : visible;

  const activeTotalCount = activeClubAll.length + cfRows.length + acRows.length;
  const pastTotalCount = pastClubAll.length;

  const deliveryScopedClub = filterUnifiedClubContests(clubItems, {
    kind: "all",
    delivery: effectiveDelivery,
    scope,
  });
  const clubHasOnsite = clubItems.some((c) => (scope === "active" ? c.isActive : !c.isActive) && c.deliveryMode !== "online");
  const clubHasOnline = clubItems.some((c) => (scope === "active" ? c.isActive : !c.isActive) && c.deliveryMode !== "onsite");
  const showDeliveryFilter = (source === "psut" || scope === "past") && ((clubHasOnsite && clubHasOnline) || delivery !== "all");

  function buildHref(next: {
    source?: FeedSourceFilter;
    kind?: ClubKindFilter;
    delivery?: ClubDeliveryFilter;
    scope?: ClubScopeFilter;
  }) {
    const nextScope = next.scope ?? scope;
    const nextSource = nextScope === "past" ? "psut" : (next.source ?? source);
    const nextKind = nextSource === "psut" ? (next.kind ?? kind) : "all";
    const nextDelivery = nextSource === "psut" ? (next.delivery ?? delivery) : "all";

    const p = new URLSearchParams();
    p.set("tab", "all");
    if (nextScope === "past") p.set("scope", "past");
    else if (nextSource !== "all") p.set("source", nextSource);
    if (nextKind !== "all") p.set("kind", nextKind);
    if (nextDelivery !== "all") p.set("delivery", nextDelivery);
    const qs = p.toString();
    return qs === "tab=all" ? "/contests?tab=all" : `/contests?${qs}`;
  }

  const hasFilters =
    scope === "past"
      ? kind !== "all" || delivery !== "all"
      : source !== "all" || kind !== "all" || delivery !== "all";

  const scopeToggleCls = (active: boolean) =>
    `inline-flex min-h-8 items-center rounded-[2px] px-2.5 py-1 font-mono text-xs font-semibold transition-colors focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber pointer-coarse:min-h-11 ${
      active ? "bg-acm text-white" : "text-ink/80 hover:bg-subtle hover:text-title"
    }`;

  const sourceFilters: Array<{ id: FeedSourceFilter; label: string; count: number; live: boolean }> = [
    { id: "all", label: "All", count: activeTotalCount, live: activeClubAll.some((c) => c.isLive) || cfRows.some((c) => c.live) || acRows.some((c) => c.live) },
    { id: "psut", label: "PSUT", count: activeClubAll.length, live: activeClubAll.some((c) => c.isLive) },
    { id: "codeforces", label: "Codeforces", count: cfRows.length, live: cfRows.some((c) => c.live) },
    { id: "atcoder", label: "AtCoder", count: acRows.length, live: acRows.some((c) => c.live) },
  ];

  const kindFilters: Array<{ id: ClubKindFilter; label: string; count: number }> = [
    { id: "all", label: "All PSUT", count: deliveryScopedClub.length },
    { id: "icpc", label: "ICPC", count: deliveryScopedClub.filter((i) => i.kind === "icpc").length },
    { id: "tournament", label: "Tournaments", count: deliveryScopedClub.filter((i) => i.kind === "tournament").length },
    { id: "minidiv", label: "Mini Divs", count: deliveryScopedClub.filter((i) => i.kind === "minidiv").length },
  ];

  return (
    <div className="space-y-5">
      {spotlightLive.length > 0 && (
        <Card className="border-signal/60 bg-signal/5">
          <div className="mb-2 flex items-center gap-2 font-mono text-xs font-bold uppercase tracking-wide text-signal">
            <span className="blink" aria-hidden>●</span>
            <span>Live Now</span>
          </div>
          <ul className="divide-y divide-line-soft">
            {spotlightLive.map((item) => (
              <ContestFeedRow key={item.key} item={item} now={now} compact />
            ))}
          </ul>
        </Card>
      )}

      <Window
        title={scope === "active" ? "Active & Upcoming" : "Past PSUT Contests"}
        tour="contests-cf"
        barRight={
          <CalendarSubscribeMenu
            feedUrl={feed}
            webcalUrl={webcal}
            googleUrl={google}
            codeforcesOnlyUrl={only("codeforces")}
            atcoderOnlyUrl={only("atcoder")}
          />
        }
      >
        <FilterBar className="mb-4 items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            {scope === "active" && (
              <div role="group" aria-label="Filter by source" className="flex flex-wrap items-center gap-1.5">
                {sourceFilters.map((f) => {
                  const active = f.id === source;
                  return (
                    <Link
                      key={f.id}
                      href={buildHref({ source: f.id, kind: "all", delivery: "all" })}
                      aria-current={active ? "page" : undefined}
                      className={filterPillCls(active)}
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
            )}

            {/* Contextual PSUT sub-filters: only shown when scoped to PSUT or Past so the default view stays minimal */}
            {(source === "psut" || scope === "past") && (
              <div
                role="group"
                aria-label={scope === "past" ? "Filter past PSUT contests by type" : "Filter PSUT contests by type"}
                className="flex flex-wrap items-center gap-1.5"
              >
                {kindFilters.map((f) => (
                  <Link
                    key={f.id}
                    href={buildHref({ source: "psut", kind: f.id })}
                    aria-current={f.id === kind ? "page" : undefined}
                    className={filterPillCls(f.id === kind)}
                  >
                    <span>{f.label}</span>
                    <span className={`tabular-nums ${f.id === kind ? "text-white/85" : "text-ink/65"}`}>({f.count})</span>
                  </Link>
                ))}
              </div>
            )}

            {showDeliveryFilter && (
              <div role="group" aria-label="Filter by delivery mode" className="flex flex-wrap items-center gap-1">
                {(
                  [
                    { id: "all", label: "All modes" },
                    { id: "onsite", label: "Onsite" },
                    { id: "online", label: "Online" },
                  ] as const
                ).map((d) => (
                  <Link
                    key={d.id}
                    href={buildHref({ delivery: d.id })}
                    aria-current={d.id === delivery ? "page" : undefined}
                    className={filterPillCls(d.id === delivery)}
                  >
                    {d.label}
                  </Link>
                ))}
              </div>
            )}
          </div>

          <div
            role="group"
            aria-label="Active or past contests"
            className="inline-flex shrink-0 items-center gap-0.5 rounded-[2px] border-2 border-line-soft bg-surface p-0.5"
          >
            <Link
              href={buildHref({ scope: "active", source: "all", kind: "all", delivery: "all" })}
              aria-current={scope === "active" ? "page" : undefined}
              className={scopeToggleCls(scope === "active")}
            >
              Active{scope === "active" ? ` (${activeTotalCount})` : ""}
            </Link>
            <Link
              href={buildHref({ scope: "past", source: "psut", kind: "all", delivery: "all" })}
              aria-current={scope === "past" ? "page" : undefined}
              className={scopeToggleCls(scope === "past")}
            >
              Past ({pastTotalCount})
            </Link>
          </div>
        </FilterBar>

        {listItems.length === 0 ? (
          <Empty
            action={
              hasFilters
                ? {
                    href: buildHref({ source: "all", kind: "all", delivery: "all", scope }),
                    label: "Clear filters",
                    variant: "secondary",
                  }
                : spotlightLive.length > 0
                  ? undefined
                  : scope === "past"
                    ? {
                        href: buildHref({ scope: "active", source: "all", kind: "all", delivery: "all" }),
                        label: "View active & upcoming",
                      }
                    : {
                        href: "/daily",
                        label: "Practice today's Daily Gud",
                      }
            }
          >
            {spotlightLive.length > 0
              ? "Only live contests match this filter right now — see Live Now above."
              : scope === "past"
                ? hasFilters
                  ? "No past PSUT contests match these filters yet."
                  : "No past PSUT contests recorded yet."
                : source === "psut"
                  ? "No active or upcoming PSUT contests match these filters right now."
                  : "No upcoming rounds announced right now."}
          </Empty>
        ) : (
          <ul className="divide-y divide-line-soft">
            {listItems.map((item) => (
              <ContestFeedRow key={item.key} item={item} now={now} />
            ))}
          </ul>
        )}

        <p className="mt-3 text-xs text-ink/65">Times are shown in Amman time.</p>
      </Window>
    </div>
  );
}

function ContestFeedRow({
  item,
  now,
  compact = false,
}: {
  item: UnifiedFeedRow;
  now: number;
  compact?: boolean;
}) {
  const safe = resolveSafeHref(item.href);
  return (
    <li className={`flex flex-wrap items-center gap-3 ${compact ? "py-2 first:pt-0 last:pb-0" : "py-3"}`}>
      {item.startMs != null ? (
        <When at={item.startMs} live={item.live} />
      ) : (
        <div className="w-20 shrink-0 rounded-[2px] border-2 border-dashed border-line-soft px-1 py-2 text-center text-xs text-ink/70">
          {item.isActive ? "Open" : "Ended"}
        </div>
      )}

      <div className="min-w-44 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-1.5">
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
          <Badge tone={item.primaryBadge.tone}>{item.primaryBadge.label}</Badge>
          {item.secondaryBadge && <Badge tone={item.secondaryBadge.tone}>{item.secondaryBadge.label}</Badge>}
        </div>
        <div className="text-sm text-ink/75">
          {item.meta}
          {item.live ? (
            <>
              {" · "}
              <span className="font-semibold text-signal">running now</span>
            </>
          ) : item.isActive && item.startMs != null && item.startMs > now ? (
            <> · {until(item.startMs - now)}</>
          ) : null}
        </div>
      </div>

      <div className="flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto">{item.actions}</div>
    </li>
  );
}

function ResultsAndAnalysisView({
  view,
  roundParam,
  analysisWindow,
  analysisData,
}: {
  view: ResultsSubView;
  roundParam?: string;
  analysisWindow: AnalysisWindow;
  analysisData: Awaited<ReturnType<typeof roundAnalysis>> | null;
}) {
  return (
    <div className="space-y-4">
      <div role="group" aria-label="Results or analysis view" className="flex flex-wrap items-center gap-1.5">
        <Link href="/contests?tab=results" aria-current={view === "results" ? "page" : undefined} className={filterPillCls(view === "results")}>
          Round Results
        </Link>
        <Link
          href="/contests?tab=results&view=analysis"
          aria-current={view === "analysis" ? "page" : undefined}
          className={filterPillCls(view === "analysis")}
        >
          Club Analysis
        </Link>
      </div>

      {view === "analysis" && analysisData ? (
        <RoundAnalysisView data={analysisData.data} window={analysisWindow} semesterName={analysisData.semesterName} />
      ) : (
        <RoundResultsView roundParam={roundParam} />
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
