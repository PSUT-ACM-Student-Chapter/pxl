import { cookies, headers } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SSO_PAUSE_COOKIE } from "@pxl/auth/server";
import { Flash } from "@/components/Flash";
import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";
import { TestAccountsClient } from "@/app/admin/sections/TestAccountsClient";
import { currentUser, STUDENT_DOMAIN } from "@/lib/auth";
import { isJudgePortalProfile } from "@/lib/lan-profile";
import { googleAuthHref, sanitizeNextPath } from "@/lib/safe-next";
import { isJudgeSsoConfigured } from "@/lib/sso";

const ERRORS: Record<string, string> = {
  domain: `Only @${STUDENT_DOMAIN} accounts can join. Graduated or a trainer? Ask the committee for an invite link or to add your email.`,
  banned: "This account has been suspended. Contact the PSUT ACM committee.",
  expired: "Your guest access has ended. Ask the committee to extend it.",
  google: "Google sign-in didn't finish. Try again.",
  setup: "Google sign-in isn't configured on this server yet (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET).",
  invite_invalid: "That invite link is invalid. Double-check the URL or ask the committee for a new one.",
  invite_revoked: "That invite link has been revoked by an admin.",
  invite_expired: "That invite link has expired. Ask the committee for a fresh one.",
  invite_full: "That invite link has reached its maximum number of uses.",
  icpc_locked:
    "Arena sign-in is locked while your ICPC contest is running. This attempt has been logged. Use your team desk login or ICPC contest hub instead.",
  sso_disabled: "Arena SSO is not configured on this Judge Portal yet (PXL_JUDGE_SSO_SECRET).",
  sso_invalid: "Your Arena sign-in link expired or is invalid. Please try again.",
  sso_replayed: "That Arena sign-in link was already used. Please start sign-in again.",
  sso_csrf: "Sign-in session check failed. Please click Staff SSO again from this browser.",
  sso_forbidden: "Only contest committee, judges, and admins can sign in via Arena SSO. Contestants should join using their contest room code.",
  sso_test_account: "Ephemeral test accounts cannot use cross-site SSO. Sign in with your real account.",
  sso_banned: "This account has been suspended. Contact the PSUT ACM committee.",
};

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const [{ e, next: rawNext, contest: rawContest, code: rawCode }, reqHeaders, jar] = await Promise.all([
    searchParams,
    headers(),
    cookies(),
  ]);
  const next = sanitizeNextPath(typeof rawNext === "string" ? rawNext : null);
  if (await currentUser()) redirect(next ?? "/");
  const isJudgePortal = reqHeaders.get("x-pxl-portal") === "judge" || isJudgePortalProfile();
  const judgeSsoReady = isJudgeSsoConfigured();
  const errParam = typeof e === "string" ? e : null;
  const ssoPaused = jar.get(SSO_PAUSE_COOKIE)?.value === "1";

  // Zero-click silent Arena SSO on Judge Portal /login (skipped after explicit sign-out or quiet miss).
  if (isJudgePortal && judgeSsoReady && !errParam && !ssoPaused) {
    redirect(`/api/sso/judge/start?prompt=none&next=${encodeURIComponent(next ?? "/judge")}`);
  }

  const error = errParam ? ERRORS[errParam] : undefined;
  const lockedSlug = typeof rawContest === "string" && /^[a-z0-9-]+$/i.test(rawContest) ? rawContest : null;
  const lockedCode = typeof rawCode === "string" && /^[a-z0-9-]+$/i.test(rawCode) ? rawCode : null;
  const devLogin = process.env.NODE_ENV !== "production" && process.env.DEV_LOGIN === "1";
  const isFormRedirect = Boolean(next?.startsWith("/forms/"));
  const judgeSsoHref = `/api/sso/judge/start?next=${encodeURIComponent(next ?? "/judge")}`;

  return (
    <div className="flex flex-col items-center gap-6">
      <Pxl mood={error ? "think" : "happy"} size={120} />
      <Window title={isJudgePortal ? "JUDGE_LOGIN.EXE" : "LOGIN.EXE"} className="w-full max-w-md">
        <div className="space-y-4">
          <p>
            {isJudgePortal ? (
              <>
                Contestants don&apos;t need an account here — enter your contest room code on the{" "}
                <Link href="/" className="font-bold text-acm-dark underline">
                  Judge Portal home page
                </Link>
                . Committee members and judges can sign in below using PXL Arena.
              </>
            ) : isFormRedirect ? (
              <>
                Sign in with your PSUT student Google account. Only <strong>@{STUDENT_DOMAIN}</strong> accounts are
                allowed — we&apos;ll send you right back to your form.
              </>
            ) : (
              <>
                Sign in with your PSUT student Google account. Only <strong>@{STUDENT_DOMAIN}</strong> accounts are
                allowed. Quick 3-step setup — Discord &amp; Codeforces are optional.
              </>
            )}
          </p>
          {error && <Flash>{error}</Flash>}
          {e === "icpc_locked" && (lockedCode || lockedSlug) && (
            <div className="flex flex-col gap-2 sm:flex-row">
              {lockedCode && (
                <Link href={`/c/${encodeURIComponent(lockedCode)}`} className="btn flex-1 text-center text-xs">
                  🔑 TEAM DESK LOGIN (/c/{lockedCode})
                </Link>
              )}
              {lockedSlug && (
                <Link href={`/icpc/${encodeURIComponent(lockedSlug)}`} className="btn btn-ghost flex-1 text-center text-xs">
                  🏆 CONTEST HUB
                </Link>
              )}
            </div>
          )}
          {isJudgePortal ? (
            <div className="space-y-2">
              {judgeSsoReady ? (
                <a href={judgeSsoHref} className="btn w-full">
                  ▶ SIGN IN WITH PXL ARENA
                </a>
              ) : (
                <Link href="/" className="btn w-full">
                  ← ENTER BY CONTEST CODE
                </Link>
              )}
              <Link href="/" className="btn btn-ghost w-full text-xs">
                JOIN AS CONTESTANT (ROOM CODE)
              </Link>
            </div>
          ) : (
            <a href={googleAuthHref(next)} className="btn w-full">
              ▶ SIGN IN WITH GOOGLE
            </a>
          )}
          <p className="text-xs text-ink/70">
            {isJudgePortal
              ? "Your PXL Judge session stays strictly on this domain and is never shared with external sites."
              : "We only receive your name and university email from Google. Nothing here is shared with PXL Reviews."}
          </p>
        </div>
      </Window>

      {devLogin && (
        <>
          <Window title="DEV_LOGIN (local only)" className="w-full max-w-md">
            <form action="/auth/dev" method="post" className="space-y-3">
              {next && <input type="hidden" name="next" value={next} />}
              <label className="label block" htmlFor="email">Email</label>
              <input id="email" name="email" type="email" required className="field" placeholder={`you@${STUDENT_DOMAIN}`} />
              <label className="label block" htmlFor="name">Name</label>
              <input id="name" name="name" className="field" placeholder="Test Student" />
              <button className="btn btn-ghost w-full">SIGN IN (DEV)</button>
            </form>
          </Window>

          <Window title="EPHEMERAL TEST ACCOUNT (local dev)" className="w-full max-w-4xl">
            <TestAccountsClient kinds={[]} tracks={[]} compact />
          </Window>
        </>
      )}
    </div>
  );
}
