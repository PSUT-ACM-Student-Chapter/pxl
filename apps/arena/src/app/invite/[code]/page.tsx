import type { Metadata } from "next";
import Link from "next/link";
import { fullDateFmt } from "@/components/format";
import { PostHogTrackMount } from "@/components/PostHogTrackMount";
import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";
import { currentUser } from "@/lib/auth";
import { remainingInviteUses } from "@/lib/invite-rules";
import { findInviteByCode } from "@/lib/invites";

export const metadata: Metadata = {
  title: "Invite · PXL Arena",
  robots: { index: false, follow: false },
};

const UNAVAILABLE_COPY: Record<"revoked" | "expired" | "full", { title: string; body: string }> = {
  revoked: {
    title: "INVITE REVOKED",
    body: "This invite link was deactivated by an admin. Ask the PSUT ACM committee for a fresh link if you still need access.",
  },
  expired: {
    title: "INVITE EXPIRED",
    body: "This invite link has passed its expiry date. Ask the PSUT ACM committee for a new link.",
  },
  full: {
    title: "INVITE FULL",
    body: "All available seats on this invite link have been claimed. Ask the PSUT ACM committee if you need another spot.",
  },
};

export default async function InvitePage({ params }: PageProps<"/invite/[code]">) {
  const [{ code }, user] = await Promise.all([params, currentUser()]);
  const invite = await findInviteByCode(code);
  const devLogin = process.env.NODE_ENV !== "production" && process.env.DEV_LOGIN === "1";

  if (!invite) {
    return (
      <div className="flex flex-col items-center gap-6 py-4">
        <Pxl mood="think" size={112} />
        <Window title="INVITE_NOT_FOUND.EXE" className="w-full max-w-md">
          <div className="space-y-4">
            <p className="font-term text-xl text-signal">&gt; that invite link doesn&apos;t exist.</p>
            <p className="text-sm text-ink/80">
              Double-check that you copied the full URL, or ask the PSUT ACM committee to send you a new invite link.
            </p>
            <div className="flex flex-wrap gap-2">
              <Link href="/login" className="btn">
                GO TO SIGN IN ▶
              </Link>
              <Link href="/" className="btn btn-ghost">
                HOME
              </Link>
            </div>
          </div>
        </Window>
      </div>
    );
  }

  if (user) {
    return (
      <div className="flex flex-col items-center gap-6 py-4">
        <Pxl mood="happy" size={112} />
        <Window title="ALREADY_SIGNED_IN.EXE" className="w-full max-w-md">
          <div className="space-y-4">
            <p className="font-term text-xl text-acm-dark">
              &gt; you&apos;re already signed in as <strong>{user.cfHandle ? `@${user.cfHandle}` : user.email}</strong>.
            </p>
            <p className="text-sm text-ink/80">
              This invite (<strong>{invite.label}</strong>) is for letting new accounts sign in. You already have access to PXL Arena!
            </p>
            <div className="flex flex-wrap gap-2">
              <Link href={user.cfHandle ? "/" : "/me"} className="btn">
                {user.cfHandle ? "OPEN ARENA ▶" : "FINISH SETUP ▶"}
              </Link>
            </div>
          </div>
        </Window>
      </div>
    );
  }

  if (invite.status !== "active") {
    const info = UNAVAILABLE_COPY[invite.status];
    return (
      <div className="flex flex-col items-center gap-6 py-4">
        <Pxl mood="think" size={112} />
        <Window title={`${info.title}.EXE`} className="w-full max-w-md">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="border-2 border-signal bg-signal/15 px-2 py-0.5 font-pixel text-[8px] text-signal">
                {info.title}
              </span>
              <span className="font-semibold text-title">{invite.label}</span>
            </div>
            <p className="text-sm text-ink/85">{info.body}</p>
            <div className="flex flex-wrap gap-2">
              <Link href="/login" className="btn btn-ghost">
                SIGN IN NORMALLY ▶
              </Link>
            </div>
          </div>
        </Window>
      </div>
    );
  }

  const remaining = remainingInviteUses(invite);

  return (
    <div className="flex flex-col items-center gap-6 py-4">
      <PostHogTrackMount event="invite_link_viewed" properties={{ code_valid: true, kind: invite.kind }} />
      <Pxl mood="happy" size={120} />
      <Window title="INVITATION.EXE" className="w-full max-w-md">
        <div className="space-y-4">
          <div className="space-y-2 border-2 border-line bg-sky/25 p-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="border border-line bg-phosphor px-1.5 py-0.5 font-pixel text-[8px] text-ink">
                YOU&apos;RE INVITED
              </span>
              <span className="border border-line bg-surface px-1.5 py-0.5 font-pixel text-[8px] text-title uppercase">
                {invite.kindLabel}
              </span>
            </div>
            <h1 className="font-pixel text-xs leading-relaxed text-title sm:text-sm">{invite.label}</h1>
            {invite.note && <p className="text-sm text-ink/85">{invite.note}</p>}
            <div className="flex flex-wrap gap-x-3 gap-y-1 pt-1 font-term text-base text-ink/75">
              {remaining != null && (
                <span>
                  &gt; {remaining} seat{remaining === 1 ? "" : "s"} left
                </span>
              )}
              {invite.accessExpiresAt && (
                <span>&gt; access until {fullDateFmt.format(invite.accessExpiresAt)}</span>
              )}
              {invite.expiresAt && (
                <span>&gt; link expires {fullDateFmt.format(invite.expiresAt)}</span>
              )}
            </div>
          </div>

          <p className="text-sm text-ink/85">
            Sign in with any Google account to join <strong>PXL Arena</strong> as a{" "}
            <strong>{invite.kindLabel.toLowerCase()}</strong>. After signing in, link your Codeforces handle and you&apos;re all set.
          </p>

          <a href={`/auth/google?invite=${encodeURIComponent(invite.code)}`} className="btn w-full">
            ▶ SIGN IN WITH GOOGLE TO JOIN
          </a>

          <p className="text-xs text-ink/70">
            We only receive your name and email from Google to add you to the PSUT ACM Arena allowlist.
          </p>
        </div>
      </Window>

      {devLogin && (
        <Window title="DEV_INVITE_LOGIN (local only)" className="w-full max-w-md">
          <form action="/auth/dev" method="post" className="space-y-3">
            <input type="hidden" name="invite" value={invite.code} />
            <label className="label block" htmlFor="dev-invite-email">
              Email (any domain)
            </label>
            <input
              id="dev-invite-email"
              name="email"
              type="email"
              required
              className="field"
              placeholder="guest@example.com"
            />
            <label className="label block" htmlFor="dev-invite-name">
              Name
            </label>
            <input id="dev-invite-name" name="name" className="field" placeholder="Invited Guest" />
            <button className="btn btn-ghost w-full">ACCEPT INVITE (DEV)</button>
          </form>
        </Window>
      )}
    </div>
  );
}
