import Link from "next/link";
import { redirect } from "next/navigation";
import { Flash } from "@/components/Flash";
import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";
import { TestAccountsClient } from "@/app/admin/sections/TestAccountsClient";
import { currentUser, STUDENT_DOMAIN } from "@/lib/auth";
import { googleAuthHref, sanitizeNextPath } from "@/lib/safe-next";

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
};

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const { e, next: rawNext, contest: rawContest, code: rawCode } = await searchParams;
  const next = sanitizeNextPath(typeof rawNext === "string" ? rawNext : null);
  if (await currentUser()) redirect(next ?? "/");
  const error = typeof e === "string" ? ERRORS[e] : undefined;
  const lockedSlug = typeof rawContest === "string" && /^[a-z0-9-]+$/i.test(rawContest) ? rawContest : null;
  const lockedCode = typeof rawCode === "string" && /^[a-z0-9-]+$/i.test(rawCode) ? rawCode : null;
  const devLogin = process.env.NODE_ENV !== "production" && process.env.DEV_LOGIN === "1";
  const isFormRedirect = Boolean(next?.startsWith("/forms/"));

  return (
    <div className="flex flex-col items-center gap-6">
      <Pxl mood={error ? "think" : "happy"} size={120} />
      <Window title="LOGIN.EXE" className="w-full max-w-md">
        <div className="space-y-4">
          <p>
            {isFormRedirect ? (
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
            <div className="flex flex-wrap gap-2">
              {lockedCode && (
                <Link href={`/c/${encodeURIComponent(lockedCode)}`} className="btn btn-primary flex-1 text-center text-xs">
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
          <a href={googleAuthHref(next)} className="btn w-full">
            ▶ SIGN IN WITH GOOGLE
          </a>
          <p className="text-xs text-ink/70">
            We only receive your name and university email from Google. Nothing here is shared with PXL Reviews.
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
