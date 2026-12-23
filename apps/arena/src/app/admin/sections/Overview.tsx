import Link from "next/link";
import { Window } from "@/components/Window";
import { overviewStats, recentAdminLog } from "@/lib/admin";
import { getAdminLinks } from "@/lib/admin-links";
import { filterAdminLinksForViewer } from "@/lib/admin-links-model";
import { pct } from "@/lib/analytics-math";
import { lastSyncedLabel } from "@/lib/boards";
import { serverNow } from "@/lib/clock";
import { currentSemester, headsOf } from "@/lib/semesters";
import { getProdDeployPauseState } from "@/lib/prod-deploy-pause";
import { trackOverview } from "@/lib/tracks";
import { AdminLinkCard } from "./LinksClient";
import { LogList } from "./Log";

function diffLabel(curr: number, prev: number) {
  const d = curr - prev;
  return d >= 0 ? `+${d}` : String(d);
}

/** Executive summary: key numbers with week-over-week deltas, things that need attention, and recent admin actions. */
export async function Overview({
  allowed,
  openFeedback: newFeedback,
  isSuper,
}: {
  allowed: (section: string, tab?: string | null) => boolean;
  openFeedback: number;
  isSuper: boolean;
}) {
  const canViewLog = allowed("system", "log");
  const semester = await currentSemester();
  const [s, synced, log, heads, trackList, now, allLinks, prodDeployPause] = await Promise.all([
    overviewStats(),
    lastSyncedLabel(),
    canViewLog ? recentAdminLog({ limit: 8 }) : Promise.resolve([]),
    headsOf(semester.id),
    trackOverview(semester.id),
    serverNow(),
    getAdminLinks(),
    isSuper ? getProdDeployPauseState() : Promise.resolve(null),
  ]);
  const pinnedLinks = filterAdminLinksForViewer(allLinks, isSuper).filter((l) => l.pinned);
  const untrained = trackList.filter((t) => t.trainers.length === 0).map((t) => t.name);
  const semesterDays = Math.floor((now - semester.startsAt.getTime()) / 86400_000);
  const stickiness = pct(s.activeThisWeek, s.mau);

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

  // Things an admin may want to act on.
  const attention = [
    prodDeployPause?.paused && {
      text: `Production auto-deploys are PAUSED${prodDeployPause.reason ? ` (${prodDeployPause.reason})` : ""} — remember to resume after the contest`,
      href: "/admin?section=system",
    },
    newFeedback > 0 && { text: `${newFeedback} new help report${newFeedback === 1 ? "" : "s"} (ideas and bugs)`, href: "/admin?section=feedback&status=new" },
    s.allowlistExpired > 0 && { text: `${s.allowlistExpired} allowlist entr${s.allowlistExpired === 1 ? "y has" : "ies have"} expired`, href: "/admin?section=people&tab=access" },
    s.unlinked > 0 && { text: `${s.unlinked} member${s.unlinked === 1 ? " hasn't" : "s haven't"} linked a Codeforces handle`, href: "/admin?section=people&tab=members&status=unlinked" },
    s.banned > 0 && { text: `${s.banned} banned member${s.banned === 1 ? "" : "s"}`, href: "/admin?section=people&tab=members&status=banned" },
    // Training: the things a new committee most often forgets each semester (HANDOVER.md).
    heads.length === 0 && { text: `No head of training for ${semester.name} yet`, href: "/admin?section=training" },
    untrained.length > 0 && { text: `No trainers yet for ${untrained.join(", ")} (${semester.name})`, href: "/admin?section=training" },
    semesterDays > 150 && { text: `${semester.name} started ${semesterDays} days ago: time to start the next semester?`, href: "/admin?section=training" },
    s.pendingChecks > 0 && { text: `${s.pendingChecks} handle verification${s.pendingChecks === 1 ? "" : "s"} in progress`, href: null },
  ].filter(Boolean) as { text: string; href: string | null }[];
  const open = (href: string | null | undefined) => {
    if (!href) return null;
    const params = new URL(href, "http://x").searchParams;
    return allowed(params.get("section") ?? "", params.get("tab")) ? href : null;
  };

  return (
    <div className="space-y-6">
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
          <Link href="/admin?section=overview&tab=links" className="font-pixel text-[8px] text-paper/85 hover:underline">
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

      <div className={canViewLog ? "grid gap-6 md:grid-cols-2 [&>*]:min-w-0" : "grid gap-6 [&>*]:min-w-0"}>
        <Window title="NEEDS_ATTENTION">
          {attention.length === 0 ? (
            <p className="font-term text-xl text-ink/70">&gt; all clear. nothing to do.</p>
          ) : (
            <ul className="space-y-2">
              {attention.map((a) => (
                <li key={a.text} className="flex flex-wrap items-center justify-between gap-2">
                  <span>⚠ {a.text}</span>
                  {open(a.href) && (
                    <Link href={a.href!} className="chip">
                      REVIEW ▶
                    </Link>
                  )}
                </li>
              ))}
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
    </div>
  );
}
