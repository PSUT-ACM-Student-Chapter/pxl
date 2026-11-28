import Link from "next/link";
import { ClubHealthCharts } from "@/components/ClubHealthCharts";
import { Window } from "@/components/Window";
import { clubAnalytics, overviewStats, recentAdminLog } from "@/lib/admin";
import { lastSyncedLabel } from "@/lib/boards";
import { newFeedbackCount } from "@/lib/feedback";
import { serverNow } from "@/lib/clock";
import { currentSemester, headsOf } from "@/lib/semesters";
import { trackOverview } from "@/lib/tracks";
import { LogList } from "./Log";

/** Numbers at a glance, things that need attention, and the latest admin actions. Links only to sections `allowed` (developers see fewer). */
export async function Overview({ allowed }: { allowed: (section: string) => boolean }) {
  const semester = await currentSemester();
  const [s, analytics, synced, log, newFeedback, heads, trackList, now] = await Promise.all([
    overviewStats(),
    clubAnalytics(),
    lastSyncedLabel(),
    recentAdminLog({ limit: 8 }),
    newFeedbackCount(),
    headsOf(semester.id),
    trackOverview(semester.id),
    serverNow(),
  ]);
  const untrained = trackList.filter((t) => t.trainers.length === 0).map((t) => t.name);
  const semesterDays = Math.floor((now - semester.startsAt.getTime()) / 86400_000);

  const tiles: { label: string; value: number; hint: string; href?: string }[] = [
    { label: "MEMBERS", value: s.members, hint: `${s.verified} with a verified handle`, href: "/admin?section=members" },
    { label: "ACTIVE THIS WEEK", value: s.activeThisWeek, hint: `${s.solvesThisWeek} problems solved` },
    { label: "JOINED THIS WEEK", value: s.joinedThisWeek, hint: "new accounts since Sunday" },
    { label: "ALLOWLISTED", value: s.allowlisted, hint: s.allowlistExpired ? `${s.allowlistExpired} expired` : "non-PSUT sign-ins", href: "/admin?section=access" },
    { label: "OPEN DUELS", value: s.openDuels, hint: "pending or running", href: "/admin?section=games" },
    { label: "OPEN MINI DIVS", value: s.openMinidivs, hint: "in the lobby or running", href: "/admin?section=games" },
  ];

  // Things an admin may want to act on.
  const attention = [
    newFeedback > 0 && { text: `${newFeedback} new help report${newFeedback === 1 ? "" : "s"} (ideas and bugs)`, href: "/admin?section=feedback&status=new" },
    s.allowlistExpired > 0 && { text: `${s.allowlistExpired} allowlist entr${s.allowlistExpired === 1 ? "y has" : "ies have"} expired`, href: "/admin?section=access" },
    s.unlinked > 0 && { text: `${s.unlinked} member${s.unlinked === 1 ? " hasn't" : "s haven't"} linked a Codeforces handle`, href: "/admin?section=members&status=unlinked" },
    s.banned > 0 && { text: `${s.banned} banned member${s.banned === 1 ? "" : "s"}`, href: "/admin?section=members&status=banned" },
    // Training: the things a new committee most often forgets each semester (HANDOVER.md).
    heads.length === 0 && { text: `No head of training for ${semester.name} yet`, href: "/admin?section=training" },
    untrained.length > 0 && { text: `No trainers yet for ${untrained.join(", ")} (${semester.name})`, href: "/admin?section=training" },
    semesterDays > 150 && { text: `${semester.name} started ${semesterDays} days ago: time to start the next semester?`, href: "/admin?section=training" },
    s.pendingChecks > 0 && { text: `${s.pendingChecks} handle verification${s.pendingChecks === 1 ? "" : "s"} in progress`, href: null },
  ].filter(Boolean) as { text: string; href: string | null }[];
  const open = (href: string | null | undefined) => (href && allowed(new URL(href, "http://x").searchParams.get("section") ?? "") ? href : null);

  return (
    <div className="space-y-6">
      <ul className="grid grid-cols-2 gap-3 md:grid-cols-3">
        {tiles.map((t) => {
          const body = (
            <>
              <span className="block font-pixel text-[8px] tracking-widest text-ink/70">{t.label}</span>
              <span className="mt-1 block font-pixel text-xl text-title">{t.value}</span>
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

      <ClubHealthCharts data={analytics} />

      <div className="grid gap-6 md:grid-cols-2 [&>*]:min-w-0">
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
        <Window title="RECENT_ADMIN_ACTIONS">
          <LogList entries={log} compact />
          <Link href="/admin?section=log" className="chip mt-3">
            FULL ACTIVITY LOG ▶
          </Link>
        </Window>
      </div>
    </div>
  );
}
