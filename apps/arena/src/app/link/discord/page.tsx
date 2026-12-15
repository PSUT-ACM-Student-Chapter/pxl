import type { Metadata } from "next";
import Link from "next/link";
import { Window } from "@/components/Window";
import { currentUser } from "@/lib/auth";
import { readLinkToken } from "@/lib/discord-bot";
import { linkDiscord } from "./actions";

export const metadata: Metadata = { title: "Connect Discord · PXL Arena" };

/** Opened from the private link the PXL bot sends for /link. */
export default async function LinkDiscordPage({ searchParams }: PageProps<"/link/discord">) {
  const { t, error } = await searchParams;
  const token = typeof t === "string" ? t : "";
  const link = token ? readLinkToken(token) : null;
  const user = await currentUser();

  return (
    <div className="mx-auto max-w-lg">
      <Window title="CONNECT_DISCORD.EXE">
        {error === "expired" || !link ? (
          <p className="font-term text-xl">&gt; this link has expired or isn&apos;t valid. Run <strong>/link</strong> in Discord again for a fresh one.</p>
        ) : !user ? (
          <div className="space-y-3">
            <p>Sign in to PXL Arena first, then open the link from Discord again.</p>
            <Link href="/login" className="btn">
              SIGN IN ▶
            </Link>
          </div>
        ) : (
          <form action={linkDiscord} className="space-y-4">
            <input type="hidden" name="t" value={token} />
            <p>
              Connect the Discord account <strong>{link.username}</strong> to your Arena account <strong>{user.cfHandle ?? user.email}</strong>?
            </p>
            <p className="text-sm text-ink/80">
              The bot will then know who you are for <strong>/rank</strong>, <strong>/profile</strong> and <strong>@Arena</strong> pings (you can turn pings
              off anytime with <strong>/pings</strong> in Discord). The Arena only stores your Discord user ID. You can disconnect anytime in your settings.
            </p>
            <button className="btn">✔ CONNECT</button>
          </form>
        )}
      </Window>
    </div>
  );
}
