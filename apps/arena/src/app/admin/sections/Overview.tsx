import Link from "next/link";
import { Window } from "@/components/Window";
import { Badge } from "@/components/ui";
import { overviewStats, recentAdminLog } from "@/lib/admin";
import { getAdminLinks } from "@/lib/admin-links";
import { filterAdminLinksForViewer } from "@/lib/admin-links-model";
import { pct } from "@/lib/analytics-math";
import type { User } from "@/lib/auth";
import { lastSyncedLabel } from "@/lib/boards";
import { serverNow } from "@/lib/clock";
import { currentSemester, headsOf } from "@/lib/semesters";
import { getProdDeployPauseState } from "@/lib/prod-deploy-pause";
import { type ArenaPolicy, assembleCommitteeInbox, fetchStandaloneStaffSignals } from "@/lib/staff-inbox";
import { trackOverview } from "@/lib/tracks";
import { AdminLinkCard } from "./LinksClient";
import { LogList } from "./Log";

function diffLabel(curr: number, prev: number) {
  const d = curr - prev;
  return d >= 0 ? `+${d}` : String(d);
}

/** Executive summary: unified role-filtered Committee Inbox, staff workspace shortcuts, key metrics, and recent actions. */
export async function Overview({
  me,
  policy,
  allowed,
  openFeedback: newFeedback,
  isSuper,
}: {
  me: Pick<User, "id" | "email" | "cfHandle" | "kind" | "batch" | "isAdmin" | "isDeveloper" | "isCommittee">;
  policy: ArenaPolicy;
  allowed: (section: string, tab?: string | null) => boolean;
  openFeedback: number;
  isSuper: boolean;
}) {
  const canViewLog = allowed("system", "log");
  const semester = await currentSemester();
  const headsPromise = headsOf(semester.id);
  const trackListPromise = trackOverview(semester.id);
  const staffTrainingPromise = Promise.all([headsPromise, trackListPromise]).then(([h, tl]) => ({
    isTrainingHead: h.some((head) => head.userId === me.id),
    trainerTracks: tl
      .filter((t) => t.trainers.some((tr) => tr.userId === me.id))
      .map((t) => ({ slug: t.slug, name: t.name })),
  }));
  const [s, synced, log, heads, trackList, now, allLinks, prodDeployPause, standaloneSignals] = await Promise.all([
    overviewStats(),
    lastSyncedLabel(),
    canViewLog ? recentAdminLog({ limit: 8 }) : Promise.resolve([]),
    headsPromise,
    trackListPromise,
    serverNow(),
    getAdminLinks(),
    isSuper ? getProdDeployPauseState() : Promise.resolve(null),
    fetchStandaloneStaffSignals(me, policy, staffTrainingPromise),
  ]);
  const pinnedLinks = filterAdminLinksForViewer(allLinks, isSuper).filter((l) => l.pinned);
  const untrained = trackList.filter((t) => t.trainers.length === 0).map((t) => t.name);
  const semesterDays = Math.floor((now - semester.startsAt.getTime()) / 86400_000);
  const stickiness = pct(s.activeThisWeek, s.mau);

  const inbox = assembleCommitteeInbox({
    standalone: standaloneSignals,
    allowedAdmin: allowed,
    adminSignals: {
      prodDeployPaused: prodDeployPause,
      openFeedback: newFeedback,
      allowlistExpired: s.allowlistExpired,
      unlinkedMembers: s.unlinked,
      bannedMembers: s.banned,
      pendingHandleChecks: s.pendingChecks,
      semesterName: semester.name,
      semesterDays,
      hasTrainingHeads: heads.length > 0,
      untrainedTracks: untrained,
    },
  });

  const tiles: { label: string; value: number | string; hint: string; delta?: { text: string; up: boolean }; href?: string }[] = [
    {
      label: "MEMBERS",
      value: s.members,
      hint: `${s.verified} verified (${pct(s.verified, s.members)}%)`,
      href: "/admin?section=people&tab=members",
    },
    {
      label: "ACTIVE THIS WEEK",
      value: s.activeThisWeek,
      hint: `${s.mau} active in 30d (${stickiness}% WAU/MAU)`,
      delta: { text: `${diffLabel(s.activeThisWeek, s.activeLastWeek)} vs last wk`, up: s.activeThisWeek >= s.activeLastWeek },
      href: "/admin?section=overview&tab=growth",
    },
    {
      label: "SOLVES THIS WEEK",
      value: s.solvesThisWeek,
      hint: "accepted problems since Sunday",
      delta: { text: `${diffLabel(s.solvesThisWeek, s.solvesLastWeek)} vs last wk`, up: s.solvesThisWeek >= s.solvesLastWeek },
      href: "/admin?section=overview&tab=growth",
    },
    {
      label: "JOINED THIS WEEK",
      value: s.joinedThisWeek,
      hint: "new accounts since Sunday",
      delta: { text: `${diffLabel(s.joinedThisWeek, s.joinedLastWeek)} vs last wk`, up: s.joinedThisWeek >= s.joinedLastWeek },
      href: "/admin?section=overview&tab=growth",
    },
    {
      label: "ALLOWLISTED",
      value: s.allowlisted,
      hint: s.allowlistExpired ? `${s.allowlistExpired} expired` : "non-PSUT sign-ins",
      href: "/admin?section=people&tab=access",
    },
    {
      label: "OPEN GAMES",
      value: s.openDuels + s.openMinidivs,
      hint: `${s.openDuels} duel${s.openDuels === 1 ? "" : "s"} · ${s.openMinidivs} mini div${s.openMinidivs === 1 ? "" : "s"}`,
      href: "/admin?section=club&tab=games",
    },
  ];

  const open = (href: string | null | undefined) => {
    if (!href) return null;
    if (!href.startsWith("/admin")) return href;
    const params = new URL(href, "http://x").searchParams;
    return allowed(params.get("section") ?? "", params.get("tab")) ? href : null;
  };

  return (
    <div className="space-y-6">
      {/* Unified Committee Inbox + Recent Admin Actions */}
      <div className={canViewLog ? "grid gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] [&>*]:min-w-0" : "grid gap-6 [&>*]:min-w-0"}>
        <Window
          title="COMMITTEE_INBOX"
          barRight={
            <span className="font-mono text-[11px] font-semibold text-title/80">
              {inbox.actionableCount > 0 ? `${inbox.actionableCount} pending` : "All clear"}
            </span>
          }
        >
          {inbox.items.length === 0 ? (
            <p className="font-term text-xl text-ink/70">&gt; all clear across admin &amp; staff tools. nothing waiting on you.</p>
          ) : (
            <ul className="space-y-2.5">
              {inbox.items.map((item) => {
                const target = open(item.href);
                const rowTone =
                  item.urgency === "urgent"
                    ? "border-signal/60 bg-signal/10"
                    : item.urgency === "action"
                      ? "border-line bg-panel"
                      : "border-line-soft bg-surface";
                const areaTone = item.urgency === "urgent" ? "danger" : item.urgency === "action" ? "warning" : "neutral";
                return (
                  <li
                    key={item.id}
                    className={`flex flex-wrap items-center justify-between gap-2.5 rounded-[2px] border-2 px-3 py-2.5 ${rowTone}`}
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={areaTone}>{item.area}</Badge>
                        <span className="text-sm font-semibold text-title">{item.title}</span>
                      </div>
                      {item.detail && <p className="text-xs text-ink/75">{item.detail}</p>}
                    </div>
                    {target && (
                      <Link
                        href={target}
                        className="chip shrink-0 pointer-coarse:min-h-10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber"
                      >
                        {(item.cta ?? "Review").toUpperCase()} ▶
                      </Link>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          <p className="mt-4 font-term text-lg text-ink/75">&gt; {synced}</p>
        </Window>

        {canViewLog && (
          <Window title="RECENT_ADMIN_ACTIONS">
            <LogList entries={log} compact />
            <Link href="/admin?section=system&tab=log" className="chip mt-3">
              FULL ACTIVITY LOG ▶
            </Link>
          </Window>
        )}
      </div>

      {/* Role-filtered standalone Staff Workspaces so officers have one unified jump-off point */}
      {inbox.workspaces.length > 0 && (
        <Window title="STAFF_WORKSPACES">
          <ul className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {inbox.workspaces.map((ws) => (
              <li key={ws.id}>
                <Link
                  href={ws.href}
                  className="flex h-full items-start justify-between gap-2.5 rounded-[2px] border-2 border-line-soft bg-surface p-3 transition-colors hover:border-line hover:bg-panel focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5 text-sm font-semibold text-title">
                      <span aria-hidden>{ws.icon}</span>
                      <span className="truncate">{ws.label}</span>
                    </div>
                    <p className="text-xs text-ink/70">{ws.hint}</p>
                  </div>
                  {ws.badge && (
                    <Badge tone={ws.badgeTone === "warn" ? "warning" : ws.badgeTone === "info" ? "info" : "neutral"} className="shrink-0">
                      {ws.badge}
                    </Badge>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        </Window>
      )}

      {/* Key metrics */}
      <ul className="grid grid-cols-2 gap-3 md:grid-cols-3">
        {tiles.map((t) => {
          const body = (
            <>
              <span className="block font-pixel text-[8px] tracking-widest text-ink/70">{t.label}</span>
              <span className="mt-1 flex flex-wrap items-baseline gap-x-2">
                <span className="font-pixel text-xl text-title">{t.value}</span>
                {t.delta && (
                  <span className={`font-term text-sm ${t.delta.up ? "text-acm-dark" : "text-signal"}`}>{t.delta.text}</span>
                )}
              </span>
              <span className="block font-term text-base leading-tight text-ink/75">{t.hint}</span>
            </>
          );
          const box = "block h-full border-[3px] border-line bg-surface p-3 shadow-[3px_3px_0_0_var(--color-shadow)]";
          return (
            <li key={t.label}>
              {open(t.href) ? (
                <Link href={t.href!} className={`${box} hover:bg-panel`}>
                  {body}
                </Link>
              ) : (
                <div className={box}>{body}</div>
              )}
            </li>
          );
        })}
      </ul>

      <div className="flex flex-wrap items-center justify-between gap-3 border-[3px] border-line bg-panel px-4 py-3 shadow-[3px_3px_0_0_var(--color-shadow)]">
        <p className="font-term text-xl">
          &gt; want signups, activation funnel, retention, rating momentum &amp; feature adoption?
        </p>
        <Link href="/admin?section=overview&tab=growth" className="btn">
          GROWTH &amp; ANALYTICS ▶
        </Link>
      </div>

      <Window
        title="QUICK_LINKS"
        barRight={
          <Link href="/admin?section=overview&tab=links" className="font-pixel text-[8px] text-title/80 hover:underline">
            {isSuper ? "MANAGE LINKS ▶" : "ALL LINKS ▶"}
          </Link>
        }
      >
        {pinnedLinks.length === 0 ? (
          <p className="font-term text-lg text-ink/75">
            &gt; no pinned dashboards yet.{" "}
            <Link href="/admin?section=overview&tab=links" className="underline">
              Open Links &amp; Dashboards
            </Link>{" "}
            to pin PostHog, Cloudflare, Coolify or other panels here.
          </p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {pinnedLinks.map((link) => (
              <li key={link.id}>
                <AdminLinkCard link={link} compact />
              </li>
            ))}
          </ul>
        )}
      </Window>
    </div>
  );
}
