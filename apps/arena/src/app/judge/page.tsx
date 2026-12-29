import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { and, count, desc, eq, gt, inArray, ne } from "drizzle-orm";
import { db, icpcContests, icpcJudgeRequests, icpcStaff, kv } from "@/db";
import { dateTimeFmt } from "@/components/format";
import { JudgeEntryClient } from "@/app/j/JudgeEntryClient";
import { currentUser, isTestUser } from "@/lib/auth";
import { serverNow } from "@/lib/clock";
import {
  icpcRolePolicyKvKey,
  parseIcpcRolePolicy,
  resolveStaffCapabilities,
  type IcpcStaffRole,
} from "@/lib/icpc-roles";
import { isJudgePortalProfile } from "@/lib/lan-profile";
import { policyForUser } from "@/lib/policy";

export const metadata: Metadata = {
  title: "Judge Hub · PXL Arena",
  description:
    "Open live ICPC Judge Consoles, share judge access via QR/Room Code, delegate judge roles via Policy Engine, or join as a judge.",
};

type JudgeContestCard = {
  id: string;
  slug: string;
  title: string;
  status: string;
  isFrozen: boolean;
  startsAt: Date;
  endsAt: Date;
  canJudge: boolean;
  canDelegate: boolean;
  canManage: boolean;
  pendingRequests: number;
  roleLabel: string;
};

function statusBadge(status: string, isFrozen: boolean): { label: string; className: string } {
  if (status === "running") {
    return isFrozen
      ? {
          label: "Running · Frozen",
          className: "border-sky-500/70 bg-sky-500/15 text-sky-900 dark:text-sky-200",
        }
      : {
          label: "Live Now",
          className: "border-emerald-600/70 bg-emerald-500/15 text-emerald-800 dark:text-emerald-200",
        };
  }
  if (status === "scheduled" || status === "draft") {
    return {
      label: status === "draft" ? "Draft" : "Scheduled",
      className: "border-amber-500/70 bg-amber-500/15 text-amber-900 dark:text-amber-200",
    };
  }
  return {
    label: status.charAt(0).toUpperCase() + status.slice(1),
    className: "border-line/35 bg-surface text-ink/75",
  };
}

export default async function JudgeHubPage() {
  const [user, nowMs, reqHeaders] = await Promise.all([currentUser(), serverNow(), headers()]);
  const isJudgePortal = reqHeaders.get("x-pxl-portal") === "judge" || isJudgePortalProfile();

  let canManagePolicy = false;
  let globalJudge = false;
  let globalDelegate = false;
  let globalManage = false;
  let cards: JudgeContestCard[] = [];

  if (user && !user.banned) {
    const [policy, staffRows] = await Promise.all([
      policyForUser(user),
      db
        .select({
          contestId: icpcStaff.contestId,
          role: icpcStaff.role,
        })
        .from(icpcStaff)
        .where(eq(icpcStaff.userId, user.id)),
    ]);

    canManagePolicy = !isTestUser(user) && policy.can("policy.manage");
    globalManage = policy.can("icpc.manage");
    globalDelegate = globalManage || policy.can("icpc.judge.delegate");
    globalJudge = globalManage || policy.can("icpc.judge");

    const rolesByContest = new Map<string, IcpcStaffRole[]>();
    for (const r of staffRows) {
      const list = rolesByContest.get(r.contestId) ?? [];
      list.push(r.role);
      rolesByContest.set(r.contestId, list);
    }

    const staffContestIds = [...rolesByContest.keys()];
    const candidateContests =
      globalJudge || globalManage
        ? await db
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
            .where(ne(icpcContests.status, "archived"))
            .orderBy(desc(icpcContests.startsAt))
            .limit(40)
        : staffContestIds.length > 0
          ? await db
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
              .where(
                and(
                  inArray(icpcContests.id, staffContestIds),
                  ne(icpcContests.status, "archived"),
                ),
              )
              .orderBy(desc(icpcContests.startsAt))
              .limit(40)
          : [];

    if (candidateContests.length > 0) {
      const policyKeys = candidateContests.map((c) => icpcRolePolicyKvKey(c.id));
      const policyRows = await db
        .select({ key: kv.key, value: kv.value })
        .from(kv)
        .where(inArray(kv.key, policyKeys));
      const policyByKey = new Map(policyRows.map((r) => [r.key, r.value]));

      const evaluated = candidateContests
        .map((c) => {
          const staffRoles = rolesByContest.get(c.id) ?? [];
          const rolePolicy = parseIcpcRolePolicy(policyByKey.get(icpcRolePolicyKvKey(c.id)));
          const staffCaps = resolveStaffCapabilities(staffRoles, rolePolicy);

          const canManage = globalManage || staffCaps.has("icpc.manage");
          const canJudge = canManage || globalJudge || staffCaps.has("icpc.judge");
          const canDelegate = canManage || globalDelegate || staffCaps.has("icpc.judge.delegate");

          // Only list contests where the user can open the Judge Console or Admin Studio (never dead links).
          if (!canJudge && !canManage) return null;

          const roleLabel = canManage
            ? "Contest Admin"
            : canDelegate
              ? "Judge · Delegator"
              : "Judge";

          return {
            contest: c,
            canJudge,
            canDelegate,
            canManage,
            roleLabel,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      const delegatableIds = evaluated.filter((e) => e.canDelegate).map((e) => e.contest.id);
      const pendingByContest = new Map<string, number>();

      if (delegatableIds.length > 0) {
        const nowDate = new Date(nowMs);
        const pendingRows = await db
          .select({
            contestId: icpcJudgeRequests.contestId,
            n: count(),
          })
          .from(icpcJudgeRequests)
          .where(
            and(
              inArray(icpcJudgeRequests.contestId, delegatableIds),
              eq(icpcJudgeRequests.status, "pending"),
              gt(icpcJudgeRequests.expiresAt, nowDate),
            ),
          )
          .groupBy(icpcJudgeRequests.contestId);
        for (const r of pendingRows) pendingByContest.set(r.contestId, Number(r.n));
      }

      cards = evaluated.map((e) => ({
        id: e.contest.id,
        slug: e.contest.slug,
        title: e.contest.title,
        status: e.contest.status,
        isFrozen: e.contest.isFrozen,
        startsAt: e.contest.startsAt,
        endsAt: e.contest.endsAt,
        canJudge: e.canJudge,
        canDelegate: e.canDelegate,
        canManage: e.canManage,
        pendingRequests: e.canDelegate ? (pendingByContest.get(e.contest.id) ?? 0) : 0,
        roleLabel: e.roleLabel,
      }));
    }
  }

  return (
    <div className="mx-auto max-w-5xl py-6 sm:py-10 space-y-6">
      {/* Header */}
      <header className="flex flex-wrap items-end justify-between gap-4 border-2 border-line bg-panel px-5 py-4 shadow-pixel">
        <div className="space-y-1">
          <p className="font-mono text-xs font-bold uppercase tracking-wider text-acm-dark dark:text-acm">
            ICPC Judging Operations
          </p>
          <h1 className="font-pixel text-base sm:text-lg text-title">JUDGE HUB</h1>
          <p className="font-term text-sm text-ink/75">
            Real-time submission review, clarification desk, and Policy Engine judge delegation.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
          {canManagePolicy && (
            <Link
              href="/admin?section=roles"
              className="border-2 border-line bg-surface px-3 py-1.5 font-bold text-title hover:border-acm hover:text-acm-dark dark:hover:text-acm"
            >
              Policy Engine (Roles) →
            </Link>
          )}
          <Link
            href="/icpc"
            className="border-2 border-line/50 bg-surface px-3 py-1.5 font-bold text-ink hover:border-line"
          >
            ICPC Contests →
          </Link>
        </div>
      </header>

      <div className="grid gap-6 lg:grid-cols-[1fr_360px] lg:items-start">
        {/* LEFT COLUMN: Active & Assigned Judge Consoles */}
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-mono text-xs font-bold uppercase tracking-wider text-title">
              Your Judging Contests ({cards.length})
            </h2>
            {!user && (
              <a
                href={isJudgePortal ? "/api/sso/judge/start?next=%2Fjudge" : "/auth/google?next=/judge"}
                className="font-mono text-xs font-bold text-acm-dark dark:text-acm hover:underline"
              >
                {isJudgePortal ? "Sign in with PXL Arena →" : "Sign in with Google →"}
              </a>
            )}
          </div>

          {cards.length === 0 ? (
            <div className="border-2 border-line/50 bg-panel p-6 space-y-2">
              <p className="font-mono text-xs font-bold text-title">
                {user
                  ? "No active ICPC contests assigned to your account yet."
                  : "Sign in or enter a 6-character Judge Room Code to start judging."}
              </p>
              <p className="text-xs text-ink/70 leading-relaxed">
                {user
                  ? "Ask a Contest Admin or delegated Judge to share a Room Code / QR link, or assign the Judge role to your account."
                  : "Have a Judge Room Code from an organizer? Enter it in the Join as Judge panel — works on both personal laptops and shared lab PCs."}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {cards.map((c) => {
                const badge = statusBadge(c.status, c.isFrozen);
                const shareHref = c.canJudge
                  ? `/icpc/${encodeURIComponent(c.slug)}/judge?panel=share`
                  : `/icpc/${encodeURIComponent(c.slug)}/admin?tab=roles`;
                return (
                  <article
                    key={c.id}
                    className="border-2 border-line bg-panel p-4 shadow-pixel space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-mono text-sm font-bold text-title break-words">
                            {c.title}
                          </h3>
                          <span
                            className={`border px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${badge.className}`}
                          >
                            {badge.label}
                          </span>
                          <span className="border border-acm/50 bg-acm/10 px-1.5 py-0.5 font-mono text-[10px] font-bold text-acm-dark dark:text-acm">
                            {c.roleLabel}
                          </span>
                        </div>
                        <p className="font-mono text-[11px] text-ink/65">
                          {dateTimeFmt.format(c.startsAt)} — {dateTimeFmt.format(c.endsAt)}
                        </p>
                      </div>

                      {c.pendingRequests > 0 && (
                        <Link
                          href={shareHref}
                          className="shrink-0 border border-amber-600 bg-amber-400 px-2 py-0.5 font-mono text-[11px] font-black text-slate-950 hover:brightness-95"
                        >
                          {c.pendingRequests} Pending Request{c.pendingRequests === 1 ? "" : "s"}
                        </Link>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1 font-mono text-xs">
                      {c.canJudge && (
                        <Link
                          href={`/icpc/${encodeURIComponent(c.slug)}/judge`}
                          className="border-2 border-line bg-acm px-3 py-1.5 font-bold text-white shadow-[2px_2px_0_0_var(--color-shadow)] hover:opacity-90"
                        >
                          Open Judge Console →
                        </Link>
                      )}
                      {c.canDelegate && (
                        <Link
                          href={shareHref}
                          className="border-2 border-line/60 bg-surface px-3 py-1.5 font-bold text-title hover:border-acm hover:text-acm-dark dark:hover:text-acm"
                        >
                          Share &amp; Delegate Access
                        </Link>
                      )}
                      {c.canManage && (
                        <Link
                          href={`/icpc/${encodeURIComponent(c.slug)}/admin?tab=roles`}
                          className="border border-line/40 bg-surface px-2.5 py-1.5 font-semibold text-ink/80 hover:border-line"
                        >
                          Role Policy
                        </Link>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          {/* Policy Engine Delegation Guide */}
          <div className="border-2 border-line/40 bg-surface p-4 space-y-2">
            <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-acm-dark dark:text-acm">
              Policy Engine Delegation
            </p>
            <p className="text-xs text-ink/80 leading-relaxed">
              Grant the <code className="font-mono font-semibold">icpc.judge.delegate</code> capability (paired with <code className="font-mono font-semibold">icpc.judge</code> in global Policy Engine roles, or toggled per contest) so trusted head judges can share QR/Room Codes, approve Lab PC judge passes, and add/remove contest judges directly from the Judge Console — without granting full Contest Admin or DOMjudge access.
            </p>
          </div>
        </section>

        {/* RIGHT COLUMN: Join via Room Code (Laptop or Shared Lab PC) */}
        <aside className="border-2 border-line bg-panel p-5 shadow-pixel space-y-4">
          <div className="space-y-1 border-b border-line/20 pb-3">
            <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-acm-dark dark:text-acm">
              Quick Judge Onboarding
            </p>
            <h2 className="font-pixel text-sm text-title">JOIN WITH ROOM CODE</h2>
            <p className="text-xs text-ink/70">
              Works on laptops, alumni/faculty Google accounts, and shared lab PCs without Google sign-in.
            </p>
          </div>

          <JudgeEntryClient />

          <p className="border-t border-line/20 pt-2.5 font-mono text-[11px] text-ink/60">
            Short link: <code className="font-semibold text-ink">/j</code> or{" "}
            <code className="font-semibold text-ink">/judge</code>
          </p>
        </aside>
      </div>
    </div>
  );
}
