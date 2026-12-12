import type { ReactNode } from "react";
import { eq } from "drizzle-orm";
import Link from "next/link";
import { db, handleChecks } from "@/db";
import { ConfirmButton } from "@/components/ConfirmButton";
import { Flash } from "@/components/Flash";
import { Handle } from "@/components/Handle";
import { PushToggle } from "@/components/PushToggle";
import { Pxl } from "@/components/Pxl";
import { CatPreferenceToggle } from "@/components/CatCompanions";
import { PostActionTip, TipsPreferenceToggle } from "@/components/TipsAndTricks";
import { Window } from "@/components/Window";
import { getSetupOrder } from "@/lib/admin";
import { requireUser } from "@/lib/auth";
import { batchFromStudentEmail } from "@/lib/batch";
import { problemUrl } from "@/lib/cf";
import { discordOAuthConfigured } from "@/lib/discord-oauth";
import { emailConfigured } from "@/lib/email";
import { getNotifyConfig, getUserNotifyContext, sanitizeNotifySource, unreadNotificationCount } from "@/lib/notify";
import { visibleCategoriesForRoles } from "@/lib/notify-rules";
import type { SetupBlockId } from "@/lib/setup-blocks";
import { CHECK_MINUTES } from "@/lib/verify";
import { pushConfigured, vapidPublicKey } from "@/lib/web-push";
import { cancelCheck, disconnectApiKey, logoutEverywhere } from "./actions";
import { ApiKeyForm, ConfirmCheckForm, NotificationPrefsForm, SettingsForm, StartCheckForm } from "./forms";
import { unlinkDiscord } from "../link/discord/actions";

export default async function MePage({ searchParams }: PageProps<"/me">) {
  const [user, sp] = await Promise.all([requireUser(), searchParams]);
  const [[check], notifyCtx, notifyGlobal, setupOrder, unreadNotifications] = await Promise.all([
    db.select().from(handleChecks).where(eq(handleChecks.userId, user.id)),
    getUserNotifyContext(user),
    getNotifyConfig(),
    getSetupOrder(),
    unreadNotificationCount(user.id),
  ]);
  const checkLive = check && check.expiresAt > new Date();
  const visibleCategories = visibleCategoriesForRoles(notifyCtx.roles);
  const emailReady = emailConfigured() && notifyGlobal.channels.email;
  const discordOAuthReady = discordOAuthConfigured();
  const pushPublicKey = pushConfigured() ? vapidPublicKey() : null;
  const notifySource = sanitizeNotifySource(typeof sp.src === "string" ? sp.src : null, "me");
  const discordBanner = typeof sp.discord === "string" ? sp.discord : null;

  const sections: Record<SetupBlockId, ReactNode> = {
    handle: (
      <Window key="handle" title="LINK_HANDLE.EXE" tour="me-handle">
        {user.cfHandle && !check ? (
          <div className="space-y-3">
            <p>
              Linked to <Handle handle={user.cfHandle} rating={user.cfRating} /> on Codeforces. ✓
            </p>
            <details>
              <summary className="chip">USE A DIFFERENT HANDLE</summary>
              <div className="mt-3 space-y-2">
                <p className="text-sm">Your solves and rating history will be replaced by the new handle&apos;s.</p>
                <StartCheckForm />
              </div>
            </details>
          </div>
        ) : checkLive ? (
          <div className="space-y-4">
            <p className="font-term text-xl">&gt; prove <strong>{check.handle}</strong> is yours:</p>
            <ol className="list-decimal space-y-2 pl-5">
              <li>
                Log in to Codeforces as <strong>{check.handle}</strong>.
              </li>
              <li>
                Open{" "}
                <a href={problemUrl(`${check.contestId}-${check.problemIndex}`)} target="_blank" rel="noreferrer" className="font-semibold text-acm-dark underline">
                  {check.contestId}
                  {check.problemIndex} · {check.problemName}
                </a>{" "}
                and submit anything that <strong>doesn&apos;t compile</strong> (e.g. <code className="bg-surface px-1">hello pxl</code>).
              </li>
              <li>
                Come back and press the button before{" "}
                <strong>
                  {check.expiresAt.toLocaleTimeString("en-GB", { timeZone: "Asia/Amman", hour: "2-digit", minute: "2-digit" })}
                </strong>{" "}
                (Amman time).
              </li>
            </ol>
            <p className="text-xs text-ink/70">A compilation error doesn&apos;t affect your Codeforces rating or stats.</p>
            <ConfirmCheckForm />
            <form action={cancelCheck}>
              <ConfirmButton message="Cancel this Codeforces handle check?">CANCEL</ConfirmButton>
            </form>
          </div>
        ) : (
          <div className="space-y-3">
            {check && <p className="text-sm text-signal">Your last check expired. Start again.</p>}
            <p>
              Enter your Codeforces handle. You&apos;ll prove it&apos;s yours by submitting a compile error to a problem we
              pick, within {CHECK_MINUTES} minutes.
            </p>
            <StartCheckForm current={check?.handle} />
          </div>
        )}
      </Window>
    ),
    apikey: user.cfHandle ? (
      <Window key="apikey" title="PRIVATE_GROUP_SOLVES" tour="me-apikey">
        <p className="mb-3">
          Codeforces hides solves inside <strong>private groups and mashups</strong> (like ACM training sheets) from public
          data, so your Arena count can be lower than your Codeforces profile. To count them, connect your own
          <strong> read-only API key</strong>.
        </p>
        {user.cfApiKeyEnc ? (
          <div className="space-y-3">
            <Flash kind="ok">🔑 Key connected. Private group solves are counted (their names are never shown to others).</Flash>
            <form action={disconnectApiKey}>
              <ConfirmButton
                message="Remove your Codeforces API key? This also deletes the private group solves it imported."
                confirmLabel="REMOVE KEY"
                className="btn btn-ghost"
              >
                REMOVE KEY
              </ConfirmButton>
            </form>
            <p className="text-sm text-ink/75">Removing it also deletes the private solves it imported. You can delete the key on Codeforces too.</p>
          </div>
        ) : (
          <div className="space-y-3">
            <ol className="list-decimal space-y-1 pl-5 text-sm">
              <li>
                Open{" "}
                <a href="https://codeforces.com/settings/api" target="_blank" rel="noreferrer" className="font-semibold text-acm-dark underline">
                  codeforces.com/settings/api ↗
                </a>{" "}
                and press <strong>Add API key</strong> (name it &quot;PXL Arena&quot;).
              </li>
              <li>Paste the key and the secret below.</li>
            </ol>
            <ApiKeyForm />
            <p className="text-sm text-ink/75">
              Stored encrypted, used only to read your own submissions, never shown back. Problem names from private
              groups stay hidden on your public profile, Stalk and the live feed.
            </p>
          </div>
        )}
      </Window>
    ) : null,
    settings: (() => {
      const inferredBatch = user.batch == null ? batchFromStudentEmail(user.email) : null;
      return (
        <Window key="settings" title="SETTINGS.CFG" tour="me-settings">
          <div className="space-y-4">
            <SettingsForm batch={user.batch ?? inferredBatch} batchInferred={inferredBatch != null} hidden={user.hidden} />
            <TipsPreferenceToggle />
            <CatPreferenceToggle />
          </div>
        </Window>
      );
    })(),
    notifications: (
      <div key="notifications" id="notifications" className="scroll-mt-20">
        <Window title="NOTIFICATIONS.CFG" tour="me-notifications">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="min-w-0 flex-1 text-sm text-ink/80">
                Alerts reach you in-app, via browser/phone push, and via Discord DM — email ({user.email}) is only sent as a backup if Discord isn&apos;t working or linked.
              </p>
              <Link href="/notifications" className="chip shrink-0">
                🔔 OPEN INBOX{unreadNotifications > 0 ? ` (${unreadNotifications})` : ""} ▶
              </Link>
            </div>
            <PushToggle publicKey={pushPublicKey} />
            <NotificationPrefsForm
              prefs={user.notifyPrefs ?? {}}
              categories={visibleCategories}
              enrolledTracks={notifyCtx.enrolledTracks}
              hasDiscord={Boolean(user.discordId)}
              emailReady={emailReady}
              discordInviteUrl={notifyGlobal.discordInviteUrl ?? null}
              source={notifySource}
            />
          </div>
        </Window>
      </div>
    ),
    discord: (
      <div key="discord" id="discord" className="scroll-mt-20">
        <Window title="DISCORD.LNK" tour="me-discord">
          {discordBanner === "linked" && <Flash kind="ok">✓ Discord connected! PXL can now DM you directly.</Flash>}
          {discordBanner === "setup" && <Flash>1-click Discord connect isn&apos;t configured yet. Use /link in #arena on the club Discord server.</Flash>}
          {discordBanner === "error" && <Flash>Couldn&apos;t connect Discord. Try again or run /link in the server.</Flash>}
          {user.discordId ? (
            <div className="flex flex-wrap items-center gap-3">
              <p className="flex-1">
                ✓ Your Discord account is connected
                {user.discordLinkedAt ? ` (since ${user.discordLinkedAt.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Amman" })})` : ""}. The PXL
                bot knows you for /rank, /profile, and DM alerts.
              </p>
              <form action={unlinkDiscord}>
                <ConfirmButton message="Disconnect your Discord account from PXL Arena?" confirmLabel="DISCONNECT">
                  DISCONNECT
                </ConfirmButton>
              </form>
            </div>
          ) : (
            <div className="space-y-3">
              <p>
                {discordOAuthReady
                  ? "Connect your Discord account in 1 click to get instant DM alerts for duels, sheets, and tournaments."
                  : "Not connected. Join the PSUT ACM Discord server, type /link in #arena, and open the private link PXL sends you."}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                {discordOAuthReady && (
                  <a
                    href={`/auth/discord?src=${notifySource}&next=${encodeURIComponent("/me#discord")}${notifySource !== "me" ? "&logged=1" : ""}`}
                    className="btn inline-flex"
                  >
                    💬 CONNECT DISCORD ▶
                  </a>
                )}
                {notifyGlobal.discordInviteUrl && (
                  <a
                    href={notifyGlobal.discordInviteUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="btn btn-ghost inline-flex"
                  >
                    💬 JOIN PSUT ACM DISCORD ↗
                  </a>
                )}
              </div>
              {discordOAuthReady && (
                <p className="text-xs text-ink/70">
                  Or type <code className="bg-surface px-1">/link</code> in <code className="bg-surface px-1">#arena</code> on the club Discord server.
                </p>
              )}
            </div>
          )}
        </Window>
      </div>
    ),
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex items-end gap-4">
          <Pxl mood={user.cfHandle ? "happy" : "think"} size={72} />
          <div>
            <p className="font-term text-xl text-acm-dark">&gt; player 1</p>
            <h1 className="font-pixel text-sm leading-relaxed text-title sm:text-base">{user.name}</h1>
            <p className="text-sm">
              {user.email} · {user.kind}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/notifications" className="chip">
            🔔 INBOX{unreadNotifications > 0 ? ` (${unreadNotifications})` : ""} ▶
          </Link>
          {(user.isAdmin || user.isDeveloper) && (
            <Link href="/admin" className="chip">
              🛡 ADMIN PANEL ▶
            </Link>
          )}
        </div>
      </div>

      <PostActionTip surface="settings" variant="inline" heading="PXL SETTINGS TIP" />

      {setupOrder.map((id) => sections[id])}

      <div className="flex flex-wrap gap-3">
        <form action="/auth/logout" method="post">
          <button className="btn btn-ghost">⏏ LOG OUT</button>
        </form>
        <form action={logoutEverywhere}>
          <ConfirmButton
            title="LOG OUT EVERYWHERE"
            message="Sign out of PXL Arena on every browser and device? You will need to sign in again."
            confirmLabel="LOG OUT EVERYWHERE"
            className="btn btn-ghost"
          >
            ⏏ LOG OUT EVERYWHERE
          </ConfirmButton>
        </form>
      </div>
    </div>
  );
}
