import Link from "next/link";
import { and, eq } from "drizzle-orm";
import { db, icpcJudgeRequests } from "@/db";
import { currentUser, isTestUser } from "@/lib/auth";
import { hasIcpcPermission } from "@/lib/icpc";
import {
  getActiveIcpcJudgeSeat,
  getContestJudgeInviteConfig,
  getJudgeRequestCookie,
  isJudgeInviteActive,
  projectJudgeRequestStatus,
  verifyClientTokenHash,
  verifyJudgeInviteLinkCode,
} from "@/lib/icpc-judge-invite";
import { JoinJudgeClient, type InitialPendingRequestView } from "./JoinJudgeClient";

export async function renderJoinJudgeShell({
  contest,
  code,
  room,
  error,
}: {
  contest: { id: string; slug: string; shortCode: string; title: string; status: string };
  code: string;
  room: string;
  error: string | null;
}) {
  if (contest.status === "archived") {
    return (
      <div className="mx-auto max-w-md py-10">
        <div className="border-2 border-line bg-panel p-6 shadow-pixel space-y-3">
          <p className="font-mono text-xs font-bold uppercase text-ink/70">CONTEST ARCHIVED</p>
          <h1 className="font-pixel text-base text-title">{contest.title}</h1>
          <p className="font-term text-base text-ink/80">
            Judge onboarding is closed because this contest has been archived.
          </p>
          <Link href={`/icpc/${encodeURIComponent(contest.slug)}`} className="btn btn-ghost inline-flex text-xs">
            OPEN CONTEST HUB →
          </Link>
        </div>
      </div>
    );
  }

  const [user, inviteCfg, activeSeat, reqCookie] = await Promise.all([
    currentUser(),
    getContestJudgeInviteConfig(contest.id),
    getActiveIcpcJudgeSeat(contest.id),
    getJudgeRequestCookie(),
  ]);

  const alreadyJudge = Boolean(
    user && !user.banned && !isTestUser(user) && (await hasIcpcPermission(user, "icpc.judge", contest.id)),
  );
  const inviteActive = isJudgeInviteActive(inviteCfg, Date.now());
  const linkCodeVerified = verifyJudgeInviteLinkCode(inviteCfg, code);

  let initialPendingRequest: InitialPendingRequestView | null = null;
  if (reqCookie && reqCookie.contestId === contest.id) {
    const [row] = await db
      .select()
      .from(icpcJudgeRequests)
      .where(and(eq(icpcJudgeRequests.id, reqCookie.requestId), eq(icpcJudgeRequests.contestId, contest.id)))
      .limit(1);
    if (row && verifyClientTokenHash(reqCookie.token, row.clientTokenHash)) {
      initialPendingRequest = {
        status: projectJudgeRequestStatus(row.status, row.expiresAt.getTime()),
        mode: row.mode,
        displayName: row.displayName,
        email: row.email,
        pairingCode: row.pairingCode,
        grantDomjudge: row.grantDomjudge,
        decidedByName: row.decidedByName,
      };
    }
  }

  const eligibleSignedIn =
    user && !user.banned && !isTestUser(user)
      ? { name: user.name || user.email, email: user.email }
      : null;

  return (
    <div className="mx-auto max-w-lg py-8 sm:py-12">
      <div className="border-2 border-line bg-panel p-6 shadow-pixel sm:p-7 space-y-5">
        <div className="space-y-1.5 border-b-2 border-line/25 pb-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-mono text-xs font-bold uppercase tracking-wider text-acm-dark">
              ⚖️ ICPC JUDGE ONBOARDING
            </p>
            <span className="border border-line/40 bg-surface px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-ink/75">
              {contest.shortCode}
            </span>
          </div>
          <h1 className="font-pixel text-base leading-relaxed text-title sm:text-lg">{contest.title}</h1>
        </div>

        <JoinJudgeClient
          contest={{
            slug: contest.slug,
            shortCode: contest.shortCode,
            title: contest.title,
            status: contest.status,
          }}
          inviteMeta={{
            active: inviteActive,
            hasPasscode: Boolean(inviteCfg?.passcodeHash),
            allowLabPass: Boolean(inviteCfg?.allowLabPass),
            allowExternalGuests: Boolean(inviteCfg?.allowExternalGuests),
            allowJudgeApprovals: Boolean(inviteCfg?.allowJudgeApprovals),
            grantDomjudge: Boolean(inviteCfg?.grantDomjudge),
          }}
          initialLinkCode={linkCodeVerified ? code : ""}
          initialRoomCode={room}
          linkCodeVerified={linkCodeVerified}
          signedInUser={eligibleSignedIn}
          alreadyJudge={alreadyJudge}
          hasActiveLabSeat={Boolean(activeSeat)}
          initialError={error}
          initialPendingRequest={initialPendingRequest}
        />
      </div>
    </div>
  );
}
