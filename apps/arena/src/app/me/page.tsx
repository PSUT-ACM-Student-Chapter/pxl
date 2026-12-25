import { Suspense, type ReactNode } from "react";
import { eq } from "drizzle-orm";
import { db, handleChecks } from "@/db";
import { ArenaRatingProfileWindow } from "@/components/ArenaRatingProfileWindow";
import { ArenaTierBadge } from "@/components/ArenaRatingUi";
import { CatPreferenceToggle } from "@/components/CatCompanions";
import { ConfirmButton } from "@/components/ConfirmButton";
import { CopyButton } from "@/components/CopyButton";
import { Flash } from "@/components/Flash";
import { Handle } from "@/components/Handle";
import { PushToggle } from "@/components/PushToggle";
import { Pxl } from "@/components/Pxl";
import { TipsPreferenceToggle } from "@/components/TipsAndTricks";
import { Window } from "@/components/Window";
import { Button, buttonClasses, ButtonLink, Card, PageHeader } from "@/components/ui";
import { getSetupOrder } from "@/lib/admin";
import { getMemberArenaRatingProfile } from "@/lib/arena-rating";
import { requireUser } from "@/lib/auth";
import { problemUrl } from "@/lib/cf";
import { serverNow } from "@/lib/clock";
import { emailConfigured } from "@/lib/email";
import { getNotifyConfig, getUserNotifyContext, sanitizeNotifySource, unreadNotificationCount } from "@/lib/notify";
import { visibleCategoriesForRoles } from "@/lib/notify-rules";
import { allowedAdminSections, checkFeature, currentPolicy } from "@/lib/policy";
import { batchFromStudentEmail } from "@/lib/batch";
import type { SetupBlockId } from "@/lib/setup-blocks";
import { CHECK_MINUTES } from "@/lib/verify";
import { pushConfigured, vapidPublicKey } from "@/lib/web-push";
import { resolveMeTab } from "@/lib/me-tabs";
import { cancelCheck, disconnectApiKey, logoutEverywhere } from "./actions";
import { ApiKeyForm, ConfirmCheckForm, NotificationPrefsForm, SettingsForm, StartCheckForm } from "./forms";
import { MeTabs } from "./MeTabs";
import { unlinkDiscord } from "../link/discord/actions";

export default async function MePage({ searchParams }: PageProps<"/me">) {
  const [user, policy, sp, nowMs] = await Promise.all([requireUser(), currentPolicy(), searchParams, serverNow()]);
  const [[check], notifyCtx, notifyGlobal, setupOrder, unreadNotifications, arenaRatingData] = await Promise.all([
    db.select().from(handleChecks).where(eq(handleChecks.userId, user.id)),
    getUserNotifyContext(user),
    getNotifyConfig(),
    getSetupOrder(),
    unreadNotificationCount(user.id),
    checkFeature("arena_ratings").then((g) => (g.visible ? getMemberArenaRatingProfile(user.id) : null)),
  ]);
  const checkLive = check && check.expiresAt.getTime() > nowMs;
  const visibleCategories = visibleCategoriesForRoles(notifyCtx.roles);
  const emailReady = emailConfigured() && notifyGlobal.channels.email;
  const pushPublicKey = pushConfigured() ? vapidPublicKey() : null;
  const notifySource = sanitizeNotifySource(typeof sp.src === "string" ? sp.src : null, "me");
  const discordBanner = typeof sp.discord === "string" ? sp.discord : null;
  const inferredBatch = user.batch == null ? batchFromStudentEmail(user.email) : null;
  const initialTab = resolveMeTab(sp.tab);
  const hasAdminAccess = allowedAdminSections(policy).length > 0;

  const accountBlocks: Record<"handle" | "discord" | "apikey", ReactNode> = {
    handle: (
      <div key="handle" id="handle" className="scroll-mt-20">
        <Window title="Codeforces Handle" tour="me-handle">
          {user.cfHandle && !check ? (
            <div className="space-y-3">
              <p>
                Linked to <Handle handle={user.cfHandle} rating={user.cfRating} /> on Codeforces. ✓
              </p>
              <details>
                <summary className="chip">Use a different handle</summary>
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
                  <a href={problemUrl(`${check.contestId}-${check.problemIndex}`)} target="_blank" rel="noreferrer" className="font-semibold text-acm underline">
                    {check.contestId}
                    {check.problemIndex} · {check.problemName} ↗
                  </a>{" "}
                  and submit anything that <strong>doesn&apos;t compile</strong>:
                  <span className="mt-1.5 flex flex-wrap items-center gap-2">
                    <code className="border border-line/30 bg-surface px-2 py-0.5 font-mono text-xs text-title">
                      hello pxl
                    </code>
                    <CopyButton text="hello pxl" label="📋 COPY SNIPPET" className="chip text-xs" />
                  </span>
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
                <ConfirmButton message="Cancel this Codeforces handle check?">Cancel</ConfirmButton>
              </form>
            </div>
          ) : (
            <div className="space-y-3">
              {check && <p className="text-sm text-signal">Your last check expired. Start again.</p>}
              <p className="text-sm">
                <strong>You&apos;ll use Codeforces a lot in PSUT ACM</strong> — enter your handle and prove it&apos;s
                yours with a quick compile-error submission within {CHECK_MINUTES} minutes.
              </p>
              <StartCheckForm current={check?.handle} />
              <p className="text-xs text-ink/70">
                New to Codeforces?{" "}
                <a href="https://codeforces.com/register" target="_blank" rel="noreferrer noopener" className="font-semibold text-acm underline">
                  Create a free account in 1 min ↗
                </a>
              </p>
            </div>
          )}
        </Window>
      </div>
    ),
    discord: (
      <div key="discord" id="discord" className="scroll-mt-20">
        <Window title="Discord" tour="me-discord">
          {discordBanner === "linked" && <Flash kind="ok">✓ Discord connected! PXL can now DM you directly.</Flash>}
          {discordBanner === "setup" && <Flash>1-click Discord connect isn&apos;t configured on this server yet. Use /link in #arena on the club Discord server.</Flash>}
          {discordBanner === "error" && <Flash>Couldn&apos;t connect Discord. Try again or run /link in the server.</Flash>}
          {user.discordId ? (
            <div className="flex flex-wrap items-center gap-3">
              <p className="flex-1 text-sm">
                ✓ Your Discord account is connected
                {user.discordLinkedAt ? ` (since ${user.discordLinkedAt.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Amman" })})` : ""}. The PXL
                bot knows you for /rank, /profile, and DM alerts.
              </p>
              <form action={unlinkDiscord}>
                <ConfirmButton message="Disconnect your Discord account from PXL Arena?" confirmLabel="Disconnect">
                  Disconnect
                </ConfirmButton>
              </form>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-sm">
                Connect your Discord account in 1 click to get instant DM alerts for duels, sheets, and tournaments.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={`/auth/discord?src=${notifySource}&next=${encodeURIComponent("/me#discord")}${notifySource !== "me" ? "&logged=1" : ""}`}
                  className={buttonClasses({ variant: "primary", size: "sm" })}
                >
                  <span aria-hidden>💬</span> Connect Discord (1 click) <span aria-hidden>→</span>
                </a>
                {notifyGlobal.discordInviteUrl && (
                  <ButtonLink
                    href={notifyGlobal.discordInviteUrl}
                    external
                    target="_blank"
                    variant="secondary"
                    size="sm"
                  >
                    <span aria-hidden>💬</span> Join PSUT ACM Discord <span aria-hidden>↗</span>
                  </ButtonLink>
                )}
              </div>
              <p className="text-xs text-ink/70">
                Or join the club Discord server and type <code className="bg-surface px-1">/link</code> in{" "}
                <code className="bg-surface px-1">#arena</code>.
              </p>
            </div>
          )}
        </Window>
      </div>
    ),
    apikey: user.cfHandle ? (
      <div key="apikey" id="apikey" className="scroll-mt-20">
        <Window title="Private Group Solves" tour="me-apikey">
          {user.cfApiKeyEnc ? (
            <div className="space-y-3">
              <Flash kind="ok">🔑 Key connected. Private group solves are counted (their names are never shown to others).</Flash>
              <form action={disconnectApiKey}>
                <ConfirmButton
                  message="Remove your Codeforces API key? This also deletes the private group solves it imported."
                  confirmLabel="Remove key"
                  className="btn btn-ghost"
                >
                  Remove key
                </ConfirmButton>
              </form>
              <p className="text-xs text-ink/75">Removing it also deletes the private solves it imported. You can delete the key on Codeforces too.</p>
            </div>
          ) : (
            <details>
              <summary className="cursor-pointer list-none">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold text-title">Count private ACM group &amp; mashup solves</p>
                    <p className="text-xs text-ink/70">Optional — connect a read-only Codeforces API key.</p>
                  </div>
                  <span className="chip text-xs">Connect key ▸</span>
                </div>
              </summary>
              <div className="mt-4 space-y-3 border-t-2 border-line/15 pt-3">
                <ol className="list-decimal space-y-1 pl-5 text-sm">
                  <li>
                    Open{" "}
                    <a href="https://codeforces.com/settings/api" target="_blank" rel="noreferrer" className="font-semibold text-acm underline">
                      codeforces.com/settings/api ↗
                    </a>{" "}
                    and press <strong>Add API key</strong> (name it &quot;PXL Arena&quot;).
                  </li>
                  <li>Paste the key and the secret below.</li>
                </ol>
                <ApiKeyForm />
                <p className="text-xs text-ink/75">
                  Stored encrypted, used only to read your own submissions, never shown back. Problem names from private
                  groups stay hidden on your public profile, Stalk and the live feed.
                </p>
              </div>
            </details>
          )}
        </Window>
      </div>
    ) : null,
  };

  const accountOrder = setupOrder.filter(
    (id): id is Extract<SetupBlockId, "handle" | "discord" | "apikey"> =>
      id === "handle" || id === "discord" || id === "apikey",
  );

  const accountsContent = <>{accountOrder.map((id) => accountBlocks[id])}</>;

  const profileContent = (
    <>
      <div id="settings" className="scroll-mt-20">
        <Window title="Profile & Privacy" tour="me-settings">
          <SettingsForm batch={user.batch ?? inferredBatch} batchInferred={inferredBatch != null} hidden={user.hidden} />
        </Window>
      </div>

      <Window title="Playful & Workspace">
        <div className="space-y-4">
          <div id="cats" className="scroll-mt-20">
            <CatPreferenceToggle />
          </div>
          <div id="tips" className="scroll-mt-20">
            <TipsPreferenceToggle />
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t border-line-soft pt-3">
            <ButtonLink href="/screensaver" variant="secondary" size="sm">
              <span aria-hidden>🖥</span> Screensaver &amp; CRT modes
            </ButtonLink>
            <ButtonLink href="/trash" variant="ghost" size="sm">
              <span aria-hidden>🗑</span> Trash &amp; recovery
            </ButtonLink>
          </div>
        </div>
      </Window>

      <Card padding="sm" className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-ink/75">Signed in on this device as {user.email}.</p>
        <div className="flex flex-wrap gap-2">
          <form action="/auth/logout" method="post">
            <Button type="submit" variant="secondary" size="sm">
              <span aria-hidden>⎋</span> Log out
            </Button>
          </form>
          <form action={logoutEverywhere}>
            <Button type="submit" variant="ghost" size="sm">
              Log out everywhere
            </Button>
          </form>
        </div>
      </Card>
    </>
  );

  const notificationsContent = (
    <div id="notifications" className="scroll-mt-20 space-y-5">
      <Window title="Notifications" tour="me-notifications">
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="min-w-0 flex-1 text-sm text-ink/80">
              Alerts reach you in-app, via browser/phone push, and via Discord DM — email ({user.email}) is only sent as a backup if Discord isn&apos;t working or linked.
            </p>
            <ButtonLink href="/notifications" variant="secondary" size="sm" className="shrink-0">
              <span aria-hidden>🔔</span> Open inbox{unreadNotifications > 0 ? ` (${unreadNotifications})` : ""}
            </ButtonLink>
          </div>
          {pushPublicKey && (
            <>
              <PushToggle publicKey={pushPublicKey} />
              <details className="border-2 border-line-soft bg-surface px-3.5 py-2.5 text-xs">
                <summary className="cursor-pointer font-semibold text-title">
                  📱 How to enable push notifications on iPhone, Android &amp; Desktop
                </summary>
                <div className="mt-2 space-y-1.5 border-t border-line-soft pt-2 text-ink/80">
                  <p>
                    <strong className="text-title">iPhone / iPad (iOS 16.4+ · Safari):</strong> Tap{" "}
                    <strong>Share</strong> (□↑) → <strong>Add to Home Screen</strong> → open the installed PXL Arena
                    icon → tap <strong>ENABLE PUSH</strong>.
                  </p>
                  <p>
                    <strong className="text-title">Android &amp; Desktop:</strong> Tap <strong>ENABLE PUSH</strong>{" "}
                    above and choose <strong>Allow</strong>.
                  </p>
                </div>
              </details>
            </>
          )}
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
  );

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <PageHeader
        icon={<Pxl mood={user.cfHandle ? "happy" : "think"} size={56} />}
        title={user.name}
        badge={
          arenaRatingData && arenaRatingData.allTime.rating != null ? (
            <ArenaTierBadge
              rating={arenaRatingData.allTime.rating}
              rankLadder={arenaRatingData.config.rankLadder}
              provisional={arenaRatingData.allTime.provisional}
              showRating
            />
          ) : undefined
        }
        subtitle={`${user.email} · ${user.kind}`}
        actions={
          <>
            <ButtonLink href="/notifications" variant="secondary" size="sm">
              <span aria-hidden>🔔</span> Inbox{unreadNotifications > 0 ? ` (${unreadNotifications})` : ""}
            </ButtonLink>
            {hasAdminAccess && (
              <ButtonLink href="/admin" variant="ghost" size="sm">
                <span aria-hidden>🛡</span> Admin panel
              </ButtonLink>
            )}
          </>
        }
      />

      {!user.cfHandle && arenaRatingData && arenaRatingData.allTime.ratedCount > 0 && (
        <ArenaRatingProfileWindow data={arenaRatingData} />
      )}

      <Suspense fallback={null}>
        <MeTabs
          initialTab={initialTab}
          status={{
            cfHandle: user.cfHandle,
            hasDiscord: Boolean(user.discordId),
            batch: user.batch,
            hasApiKey: Boolean(user.cfApiKeyEnc),
          }}
          accountsContent={accountsContent}
          profileContent={profileContent}
          notificationsContent={notificationsContent}
        />
      </Suspense>
    </div>
  );
}
