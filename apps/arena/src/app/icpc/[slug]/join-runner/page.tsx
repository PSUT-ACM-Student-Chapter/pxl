import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { currentUser, isTestUser } from "@/lib/auth";
import {
  findOrLinkIcpcTeamForUser,
  getIcpcContestBySlug,
  hasAnyIcpcPermission,
} from "@/lib/icpc";
import {
  buildRunnerJoinPath,
  isPlausibleRunnerShareRef,
  parseRunnerInviteConfig,
  runnerInviteKvKey,
  verifyRunnerInviteCode,
} from "@/lib/icpc-runner-invite";
import { getKv } from "@/lib/kv";
import { acceptRunnerInviteAction } from "./actions";
import { resolveVerifiedRunnerSharer } from "./sharer";

export const metadata: Metadata = { title: "Join as Balloon Runner · PXL Arena" };

export default async function JoinBalloonRunnerPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ code?: string; lab?: string; ref?: string; error?: string }>;
}) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const code = query.code?.trim() ?? "";
  const lab = (query.lab?.trim() ?? "").slice(0, 64);
  const rawRef = query.ref?.trim() ?? "";
  const ref = isPlausibleRunnerShareRef(rawRef) ? rawRef : "";

  const contest = await getIcpcContestBySlug(slug);
  if (!contest) notFound();

  const user = await currentUser();
  if (!user) {
    const returnPath = code
      ? buildRunnerJoinPath(contest.slug, code, lab || null, ref || null)
      : `/icpc/${encodeURIComponent(contest.slug)}/join-runner`;
    redirect(`/login?next=${encodeURIComponent(returnPath)}`);
  }

  const alreadyRunner = await hasAnyIcpcPermission(
    user,
    ["icpc.balloons.run", "icpc.balloons.manage"],
    contest.id,
  );
  const alreadyStaff =
    alreadyRunner ||
    (await hasAnyIcpcPermission(user, ["icpc.manage", "icpc.judge"], contest.id));
  const balloonsHref = `/icpc/${encodeURIComponent(contest.slug)}/balloons${lab ? `?lab=${encodeURIComponent(lab)}` : ""}`;

  if (user.banned || isTestUser(user) || query.error === "account") {
    return (
      <div className="mx-auto max-w-md py-10">
        <div className="border-2 border-signal bg-panel p-6 shadow-pixel space-y-3">
          <p className="font-mono text-xs font-bold uppercase text-signal">ACCOUNT NOT ELIGIBLE</p>
          <h1 className="font-pixel text-base text-title">{contest.title}</h1>
          <p className="font-term text-base text-ink/80">
            This Arena account cannot be assigned to contest staff. Please sign in with your regular Arena account.
          </p>
          <Link href="/" className="btn btn-ghost inline-flex">
            ← BACK TO ARENA
          </Link>
        </div>
      </div>
    );
  }

  if (contest.status === "archived" || query.error === "closed") {
    return (
      <div className="mx-auto max-w-md py-10">
        <div className="border-2 border-line bg-panel p-6 shadow-pixel space-y-3">
          <p className="font-mono text-xs font-bold uppercase text-ink/70">CONTEST ARCHIVED</p>
          <h1 className="font-pixel text-base text-title">{contest.title}</h1>
          <p className="font-term text-base text-ink/80">
            Volunteer onboarding is closed because this contest has been archived.
          </p>
          <Link href={`/icpc/${encodeURIComponent(contest.slug)}`} className="btn btn-ghost inline-flex">
            OPEN CONTEST HUB →
          </Link>
        </div>
      </div>
    );
  }

  const contestantTeam = !alreadyStaff ? await findOrLinkIcpcTeamForUser(contest.id, user) : null;
  if (contestantTeam || query.error === "contestant") {
    return (
      <div className="mx-auto max-w-md py-10">
        <div className="border-2 border-amber-500 bg-panel p-6 shadow-pixel space-y-3">
          <p className="font-mono text-xs font-bold uppercase text-amber-700 dark:text-amber-300">
            COMPETING CONTESTANT ACCOUNT
          </p>
          <h1 className="font-pixel text-base text-title">{contest.title}</h1>
          <p className="font-term text-base text-ink/80">
            Your account is registered on a competing team for this contest, so volunteer Balloon Runner self-onboarding is disabled. If you are helping organize instead, ask an admin to assign your role directly.
          </p>
          <Link href={`/icpc/${encodeURIComponent(contest.slug)}`} className="btn btn-primary inline-flex">
            OPEN CONTEST HUB →
          </Link>
        </div>
      </div>
    );
  }

  const config = parseRunnerInviteConfig(await getKv(runnerInviteKvKey(contest.id)));
  const validCode = verifyRunnerInviteCode(config, code);

  if (!validCode && !alreadyRunner) {
    return (
      <div className="mx-auto max-w-md py-10">
        <div className="border-2 border-signal bg-panel p-6 shadow-pixel space-y-3">
          <p className="font-mono text-xs font-bold uppercase text-signal">INVALID OR EXPIRED QR CODE</p>
          <h1 className="font-pixel text-base text-title">{contest.title}</h1>
          <p className="font-term text-base text-ink/80">
            This volunteer runner QR code is expired, disabled, or has been rotated. Ask the contest organizer or an authorized runner to show the latest Balloon Runner QR.
          </p>
          <Link href={`/icpc/${encodeURIComponent(contest.slug)}`} className="btn btn-ghost inline-flex">
            OPEN CONTEST HUB →
          </Link>
        </div>
      </div>
    );
  }

  const verifiedSharer =
    validCode && ref ? await resolveVerifiedRunnerSharer(contest.id, ref, user.id, config) : null;

  return (
    <div className="mx-auto max-w-md py-10">
      <div className="border-2 border-line bg-panel p-6 shadow-pixel space-y-5">
        <div className="space-y-2 border-b-2 border-line/25 pb-4">
          <p className="font-mono text-xs font-bold uppercase tracking-wider text-acm-dark">
            🎈 VOLUNTEER BALLOON RUNNER INVITE
          </p>
          <h1 className="font-pixel text-lg text-title">{contest.title}</h1>
          {(lab || verifiedSharer) && (
            <div className="flex flex-wrap gap-1.5">
              {lab && (
                <span className="inline-block max-w-full break-words border-2 border-acm/70 bg-acm/10 px-2.5 py-0.5 font-mono text-xs font-bold text-title">
                  Assigned Lab: {lab}
                </span>
              )}
              {verifiedSharer && (
                <span className="inline-block max-w-full break-words border-2 border-control/60 bg-surface px-2.5 py-0.5 font-mono text-xs font-bold text-ink/85">
                  Shared by {verifiedSharer.publicName}
                </span>
              )}
            </div>
          )}
        </div>

        <div className="border border-line/40 bg-surface px-3.5 py-3 space-y-1 font-term text-sm">
          <p className="text-ink/70">Signed in as:</p>
          <p className="font-mono text-sm font-bold text-title">{user.name || user.email}</p>
          {user.name && <p className="font-mono text-xs text-ink/65">{user.email}</p>}
        </div>

        {alreadyRunner ? (
          <div className="space-y-3">
            <p className="font-term text-base text-ink/85">
              ✓ You already have Balloon Runner access for this contest. Jump straight into the live queue!
            </p>
            <Link
              href={balloonsHref}
              className="inline-flex w-full items-center justify-center border-2 border-control bg-acm px-4 py-3 font-mono text-sm font-bold uppercase text-white shadow-pixel-sm hover:opacity-90 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber"
            >
              OPEN BALLOON QUEUE →
            </Link>
          </div>
        ) : (
          <form action={acceptRunnerInviteAction} className="space-y-3">
            <input type="hidden" name="slug" value={contest.slug} />
            <input type="hidden" name="code" value={code} />
            {lab && <input type="hidden" name="lab" value={lab} />}
            {verifiedSharer && <input type="hidden" name="ref" value={ref} />}
            <p className="font-term text-base text-ink/85">
              Tap below to join this contest as a <strong>Balloon &amp; Print Runner</strong>. On the next screen, enable Push Alerts so your phone notifies you whenever a team solves a problem.
            </p>
            <button
              type="submit"
              className="inline-flex w-full items-center justify-center border-2 border-control bg-acm px-4 py-3 font-mono text-sm font-bold uppercase text-white shadow-pixel-sm hover:opacity-90 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber"
            >
              🎈 JOIN AS BALLOON RUNNER
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
