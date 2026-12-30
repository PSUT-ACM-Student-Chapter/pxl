"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { isAllowedDuringIcpcContest } from "@/lib/icpc-rules";
import { Pxl } from "@pxl/ui/pxl";

const CLIENT_LOG_TTL_MS = 60_000;

export type LockedIcpcContestSummary = {
  slug: string;
  shortCode: string;
  title: string;
  teamName: string;
  studentId: string | null;
};

export function IcpcContestLockoutCard({
  contest,
  pathname,
}: {
  contest: LockedIcpcContestSummary;
  pathname: string;
}) {
  return (
    <div className="mx-auto max-w-lg py-10">
      <div className="border-2 border-signal bg-panel p-6 shadow-pixel space-y-5 text-center">
        <div className="flex justify-center">
          <Pxl mood="think" size={100} />
        </div>
        <div className="space-y-1.5">
          <span className="inline-block border border-signal bg-signal/15 px-2.5 py-0.5 font-mono text-xs font-bold uppercase text-signal">
            🔒 CONTEST LOCKDOWN ACTIVE
          </span>
          <h1 className="font-pixel text-base text-title sm:text-lg">{contest.title}</h1>
          <p className="font-term text-base text-ink/85">
            Regular Arena pages are locked while your ICPC contest is running. You can only access the ICPC Contest Hub and your team&apos;s contest workspace.
          </p>
        </div>

        <div className="border border-line/30 bg-surface px-4 py-2.5 font-mono text-xs text-ink/75 space-y-0.5">
          <p>
            Team: <strong className="text-title">{contest.teamName}</strong>
            {contest.studentId ? ` · Uni ID: ${contest.studentId}` : ""}
          </p>
          <p className="text-[11px] text-signal">
            Blocked path <code className="break-all font-bold">{pathname}</code> has been logged for contest admins.
          </p>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row">
          <Link
            href={`/icpc/${encodeURIComponent(contest.slug)}`}
            className="btn flex-1 text-center text-xs py-2.5"
          >
            🏆 RETURN TO CONTEST HUB
          </Link>
          <Link
            href={`/c/${encodeURIComponent(contest.shortCode)}`}
            className="btn btn-ghost flex-1 text-center text-xs py-2.5"
          >
            🔑 TEAM DESK LOGIN (/c/{contest.shortCode})
          </Link>
        </div>
      </div>
    </div>
  );
}

/**
 * Client-side SPA fallback for ICPC contest isolation: if a locked contestant navigates
 * client-side to a non-ICPC route, hides children, logs the attempt (60s TTL), and shows the lockout card.
 */
export function IcpcContestLockoutGuard({
  contest,
  children,
}: {
  contest: LockedIcpcContestSummary | null;
  children: React.ReactNode;
}) {
  const pathname = usePathname() || "/";
  const loggedAtRef = useRef<Map<string, number>>(new Map());

  const isBlocked = Boolean(contest && !isAllowedDuringIcpcContest(pathname));

  useEffect(() => {
    if (!contest || !isBlocked) return;
    const key = `${contest.slug}:${pathname}`;
    const now = Date.now();
    const prev = loggedAtRef.current.get(key) ?? 0;
    if (now - prev < CLIENT_LOG_TTL_MS) return;
    loggedAtRef.current.set(key, now);

    void fetch(`/api/icpc/${encodeURIComponent(contest.slug)}/lockout-log`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: pathname }),
    }).catch(() => {});
  }, [contest, isBlocked, pathname]);

  if (!isBlocked || !contest) {
    return <>{children}</>;
  }

  return <IcpcContestLockoutCard contest={contest} pathname={pathname} />;
}
