import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { desc, inArray, sql } from "drizzle-orm";
import { db, icpcContests } from "@/db";
import { dateTimeFmt } from "@/components/format";
import { Pxl } from "@/components/Pxl";
import { currentUser } from "@/lib/auth";
import { isJudgePortalProfile } from "@/lib/lan-profile";
import { isJudgeSsoConfigured } from "@/lib/sso";
import { PortalJoinForm } from "./PortalJoinForm";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "PXL Judge · PSUT ACM Contest Portal",
  description: "Contestant-first ICPC contest portal, live scoreboards, PXL IDE launch, and Judge Hub.",
};

type PortalContestRow = {
  id: string;
  slug: string;
  title: string;
  status: string;
  isFrozen: boolean;
  startsAt: Date;
  endsAt: Date;
};

const PORTAL_CONTESTS_TTL_MS = 15_000;
const globalPortalCache = globalThis as typeof globalThis & {
  __pxlPortalContestsCache?: { at: number; rows: PortalContestRow[] };
};

async function loadPortalContests(): Promise<PortalContestRow[]> {
  const now = Date.now();
  const cached = globalPortalCache.__pxlPortalContestsCache;
  if (cached && now - cached.at < PORTAL_CONTESTS_TTL_MS) {
    return cached.rows;
  }
  const rows = await db
    .select({
      id: icpcContests.id,
      slug: icpcContests.slug,
      title: icpcContests.title,
      status: icpcContests.status,
      isFrozen: icpcContests.isFrozen,
      startsAt: icpcContests.startsAt,
      endsAt: icpcContests.endsAt,
    })
    .from(icpcContests)
    .where(inArray(icpcContests.status, ["running", "scheduled", "ended"]))
    .orderBy(
      sql`case ${icpcContests.status} when 'running' then 0 when 'scheduled' then 1 else 2 end`,
      desc(icpcContests.startsAt),
    )
    .limit(24);
  globalPortalCache.__pxlPortalContestsCache = { at: now, rows };
  return rows;
}

function contestStatusBadge(status: string, isFrozen: boolean): { label: string; className: string } {
  if (status === "running") {
    return isFrozen
      ? { label: "LIVE · FROZEN", className: "border-acm bg-acm/15 text-acm-dark" }
      : {
          label: "LIVE NOW",
          className: "border-emerald-900 bg-emerald-700 text-white dark:border-emerald-400",
        };
  }
  if (status === "scheduled") {
    return { label: "UPCOMING", className: "border-amber bg-amber/20 text-ink" };
  }
  return { label: status.toUpperCase(), className: "border-control bg-surface text-ink/80" };
}

export default async function JudgePortalLandingPage() {
  const [user, contests, reqHeaders] = await Promise.all([
    currentUser(),
    loadPortalContests(),
    headers(),
  ]);

  const isJudgePortal = reqHeaders.get("x-pxl-portal") === "judge" || isJudgePortalProfile();
  const ssoUrl = isJudgePortal && isJudgeSsoConfigured() ? "/api/sso/judge/start?next=%2Fjudge" : null;
  const ideBase = (process.env["IDE_URL"] || process.env["NEXT_PUBLIC_IDE_URL"] || "https://ide.psutacm.com")
    .trim()
    .replace(/\/+$/, "");
  const ideJudgeUrl = `${ideBase}/?arena=judge`;

  const liveContests = contests.filter((c) => c.status === "running");
  const upcomingContests = contests.filter((c) => c.status === "scheduled");
  const pastContests = contests.filter((c) => c.status === "ended");

  return (
    <div className="space-y-6">
      {/* Contestant-First Hero & Quick Entry */}
      <section className="window overflow-hidden">
        <div className="window-bar flex-wrap justify-between gap-2">
          <span>PXL JUDGE · CONTEST ENTRY</span>
          <span className="font-mono text-[11px] font-bold text-ink/75">
            {liveContests.length > 0 ? `${liveContests.length} LIVE` : "READY FOR CONTEST DAY"}
          </span>
        </div>
        <div className="grid gap-6 p-5 md:grid-cols-[1.3fr_0.9fr] md:p-6">
          <div className="space-y-4">
            <div className="flex items-start gap-3">
              <span className="shrink-0" aria-hidden="true">
                <Pxl size={48} mood={liveContests.length > 0 ? "happy" : "idle"} />
              </span>
              <div className="min-w-0 space-y-1">
                <h1 className="font-pixel text-base leading-snug text-title sm:text-lg">
                  ENTER THE CONTEST ARENA
                </h1>
                <p className="text-sm text-ink/80">
                  Everyone starts here as a contestant. Enter your room code below, scan the QR on your desk,
                  or pick an active contest to open problems, submit code, and watch the live scoreboard.
                </p>
              </div>
            </div>
            <PortalJoinForm />
          </div>

          <div className="flex flex-col justify-between gap-4 border-2 border-line bg-surface p-4">
            <div className="space-y-2">
              <h2 className="font-pixel text-[10px] uppercase tracking-wider text-title">
                QUICK TOOLS
              </h2>
              <p className="text-xs text-ink/75">
                Code and submit straight from the browser with zero setup, or jump into the Judge Hub if you are on
                the contest committee.
              </p>
            </div>
            <div className="flex flex-col gap-2">
              <a
                href={ideJudgeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn w-full min-h-10 text-[10px]"
              >
                OPEN PXL IDE ↗
              </a>
              <Link href="/judge" className="btn btn-ghost w-full min-h-10 text-[10px]">
                OPEN JUDGE HUB →
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* Active & Upcoming Contests */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-pixel text-xs uppercase tracking-wider text-title">
            ACTIVE &amp; UPCOMING CONTESTS
          </h2>
          <Link href="/icpc" className="chip text-xs">
            All Contests &amp; Admin Tools →
          </Link>
        </div>

        {liveContests.length === 0 && upcomingContests.length === 0 ? (
          <div className="window p-5 text-sm text-ink/75">
            No contests are running or scheduled right now. If you have a room or practice code, enter it above,
            or browse recent finished contests below.
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {[...liveContests, ...upcomingContests].map((c) => {
              const badge = contestStatusBadge(c.status, c.isFrozen);
              return (
                <article key={c.id} className="window flex flex-col justify-between gap-4 p-4">
                  <div className="min-w-0 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className={`border-2 px-2 py-0.5 font-mono text-[11px] font-bold ${badge.className}`}>
                        {badge.label}
                      </span>
                      <span className="max-w-full truncate font-mono text-xs text-ink/70">/{c.slug}</span>
                    </div>
                    <h3 className="break-words text-lg font-bold text-title">{c.title}</h3>
                    <p className="font-mono text-xs text-ink/75">
                      <time dateTime={c.startsAt.toISOString()}>{dateTimeFmt.format(c.startsAt)}</time>
                      {" → "}
                      <time dateTime={c.endsAt.toISOString()}>{dateTimeFmt.format(c.endsAt)}</time>{" "}
                      <span className="text-ink/60">(Amman)</span>
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Link
                      href={`/icpc/${encodeURIComponent(c.slug)}`}
                      className="btn min-h-9 px-3 py-1.5 text-[10px]"
                    >
                      OPEN CONTEST →
                    </Link>
                    <Link
                      href={`/icpc/${encodeURIComponent(c.slug)}/scoreboard`}
                      className="chip text-xs"
                    >
                      Live Scoreboard
                    </Link>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Recent Finished Contests */}
      {pastContests.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-pixel text-xs uppercase tracking-wider text-title">
            RECENT CONTEST ARCHIVE
          </h2>
          <div className="window divide-y-2 divide-line/20">
            {pastContests.slice(0, 8).map((c) => (
              <div
                key={c.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
              >
                <div className="min-w-0">
                  <p className="break-words font-bold text-title">{c.title}</p>
                  <p className="font-mono text-xs text-ink/70">
                    <time dateTime={c.startsAt.toISOString()}>{dateTimeFmt.format(c.startsAt)}</time>{" "}
                    <span>(Amman)</span>
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Link href={`/icpc/${encodeURIComponent(c.slug)}`} className="chip text-xs">
                    Problems
                  </Link>
                  <Link href={`/icpc/${encodeURIComponent(c.slug)}/scoreboard`} className="chip text-xs">
                    Final Standings
                  </Link>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Staff & Judge SSO Strip */}
      <section className="window flex flex-wrap items-center justify-between gap-4 p-4">
        <div className="min-w-0 space-y-0.5">
          <h2 className="font-pixel text-[10px] uppercase text-title">
            COMMITTEE, JUDGES &amp; CONTEST ADMINS
          </h2>
          <p className="text-xs text-ink/75">
            {user
              ? `Signed in as ${user.name} (${user.email}). Open Judge Hub or Contest Admin Studio.`
              : "Sign in with your PXL Arena account or use your contest judge QR link to manage problems, judging queues, balloons, and standings."}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {user ? (
            <>
              <Link href="/judge" className="btn min-h-9 px-3 py-1.5 text-[10px]">
                JUDGE HUB →
              </Link>
              <Link href="/icpc" className="chip text-xs">
                Admin Studio
              </Link>
            </>
          ) : ssoUrl ? (
            <a href={ssoUrl} className="btn min-h-9 px-3 py-1.5 text-[10px]">
              SIGN IN WITH PXL ARENA →
            </a>
          ) : (
            <Link href="/login" className="btn min-h-9 px-3 py-1.5 text-[10px]">
              STAFF SIGN IN →
            </Link>
          )}
        </div>
      </section>
    </div>
  );
}
