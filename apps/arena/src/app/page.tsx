import { Suspense } from "react";
import { and, eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { db, handleChecks, trackStudents } from "@/db";
import { CatCrewPerch } from "@/components/CatCompanions";
import { Pxl } from "@pxl/ui/pxl";
import { TourButton } from "@/components/PxlTour";
import { Ticker } from "@/components/Ticker";
import { HomeTipsBanner } from "@/components/TipsAndTricks";
import { Window } from "@pxl/ui/window";
import { ButtonLink } from "@/components/ui";
import { getGlobalHomeLayout } from "@/lib/admin";
import { currentUser } from "@/lib/auth";
import { recentUnlocks } from "@/lib/badges";
import { BATCH_MIN_YEAR, batchFromStudentEmail } from "@/lib/batch";
import { memberCount, recentSolves } from "@/lib/boards";
import { problemUrl } from "@/lib/cf";
import { serverNow } from "@/lib/clock";
import { discordOAuthConfigured } from "@/lib/discord-oauth";
import { normalizeHomeLayout } from "@/lib/home-blocks";
import { getPopularHighlights } from "@/lib/home-popular";
import { buildQuickAccessPages } from "@/lib/home-popular-model";
import { LOOKS } from "@/lib/looks";
import { sanitizeNavPrefs } from "@/lib/nav-quick-access";
import { getNotifyConfig, listNotifications, unreadNotificationCount } from "@/lib/notify";
import { allowedAdminSections, checkFeature, currentPolicy } from "@/lib/policy";
import { semesterFor } from "@/lib/semesters";
import { syncIfStale } from "@/lib/sync";
import { currentLook } from "@/lib/theme";
import { todayFor } from "@/lib/today";
import { canManageHiit, hiitSpotlight } from "@/lib/hiit";
import { allTracks } from "@/lib/tracks";
import { latestLiveWrappedYear } from "@/lib/wrapped";
import { OnboardingCard } from "./_home/OnboardingCard";
import { QuickAccessStrip } from "./_home/QuickAccessStrip";
import { RecentNotifications, RecentNotificationsBody } from "./_home/RecentNotifications";
import { TodayRetro } from "./_home/TodayRetro";
import { TodoCardBody } from "./_home/TodoCard";
import { WrappedHomeButton } from "./_home/WrappedHomeButton";

async function LiveFeedBody() {
  const [ticker, unlocks, now] = await Promise.all([recentSolves(20), recentUnlocks(8), serverNow()]);
  const tickerItems = ticker.map((s) => ({ ...s, solvedAt: s.solvedAt.getTime(), url: problemUrl(s.problemKey) }));
  const unlockItems = unlocks.map((u) => ({ ...u, at: u.at.getTime() }));
  return <Ticker items={tickerItems} unlocks={unlockItems} now={now} />;
}

async function UpdatesBody({ userId }: { userId: string }) {
  const [recentNotifs, unreadNotifs] = await Promise.all([
    listNotifications(userId, { limit: 5 }),
    unreadNotificationCount(userId),
  ]);
  return <RecentNotificationsBody items={recentNotifs} unread={unreadNotifs} />;
}

async function PublicUpdates({ userId }: { userId: string }) {
  const [recentNotifs, unreadNotifs] = await Promise.all([
    listNotifications(userId, { limit: 5 }),
    unreadNotificationCount(userId),
  ]);
  return <RecentNotifications items={recentNotifs} unread={unreadNotifs} />;
}

function BlockSkeleton() {
  return <p className="py-2 text-sm text-ink/60">Loading…</p>;
}

// Signed-in members land on "Today" (calm 3-block default, customizable).
// Everyone else gets who we are, HIIT + Training spotlights, and where to go.
export default async function Home() {
  // Already resolved & React.cache()'d in RootLayout, so this resolves immediately.
  const user = await currentUser();
  const isVerifiedMember = Boolean(user?.cfHandle);
  const needsOnboarding = Boolean(user && !user.cfHandle);

  const [look, globalLayout, todoGate, wrappedGate, trainingGate, shopGate, liveWrappedYear, nowMs, policy, cookieStore] = await Promise.all([
    currentLook(),
    getGlobalHomeLayout(),
    isVerifiedMember ? checkFeature("todo") : null,
    checkFeature("wrapped"),
    needsOnboarding ? checkFeature("training") : null,
    isVerifiedMember ? checkFeature("shop") : null,
    latestLiveWrappedYear().catch(() => null),
    serverNow(),
    currentPolicy(),
    cookies(),
    // Only checks the last sync time; the sync itself runs after the response (after()).
    syncIfStale(),
  ]);
  const wrappedYear = wrappedGate.visible ? liveWrappedYear : null;
  const daySeed = Math.floor(nowMs / 86_400_000);
  const currentYear = new Date(nowMs).getUTCFullYear();
  // On holidays PXL says so (src/lib/looks.ts).
  const greeting = look.on ? LOOKS[look.look].greeting : undefined;

  const effectiveLayout = user?.homeLayout ? normalizeHomeLayout(user.homeLayout, globalLayout) : globalLayout;
  const hiddenSet = new Set(effectiveLayout.hidden);
  const canPickOnboardingTrack = Boolean(needsOnboarding && trainingGate?.writable);

  const [today, members, publicHiit, trackList, onboardingData, popularHighlights, hiitManageAccess] = await Promise.all([
    isVerifiedMember
      ? todayFor(user!.id, {
          skipDuels: hiddenSet.has("duels"),
          skipTraining: hiddenSet.has("training"),
          skipNextRound: hiddenSet.has("next-round"),
          rating: user!.cfRating,
          userEmail: user!.email,
          studentId: user!.studentId,
          shopVisible: Boolean(shopGate?.visible),
          pinnedItemId: user!.shopPrefs?.pinnedItemId ?? null,
        })
      : null,
    isVerifiedMember ? 0 : memberCount(),
    isVerifiedMember ? null : hiitSpotlight(),
    isVerifiedMember ? [] : allTracks(),
    needsOnboarding
      ? Promise.all([
          db.select().from(handleChecks).where(eq(handleChecks.userId, user!.id)).limit(1),
          canPickOnboardingTrack
            ? semesterFor(null)
                .then((sem) =>
                  db
                    .select({ trackSlug: trackStudents.trackSlug })
                    .from(trackStudents)
                    .where(
                      and(
                        eq(trackStudents.semesterId, sem.id),
                        eq(trackStudents.userId, user!.id),
                        eq(trackStudents.addedBy, user!.id),
                      ),
                    )
                    .limit(1),
                )
                .catch(() => [] as { trackSlug: string }[])
            : Promise.resolve([] as { trackSlug: string }[]),
          getNotifyConfig().catch(() => null),
        ])
      : null,
    getPopularHighlights(policy).catch(() => []),
    user ? (policy.can("hiit.manage") ? Promise.resolve(true) : canManageHiit(user).catch(() => false)) : Promise.resolve(false),
  ]);

  const viewerScope = user?.id ?? "anon";
  const quickAccessHidden = cookieStore.get("pxl_home_quick_hidden")?.value === viewerScope;
  const quickAccessPages = buildQuickAccessPages({
    signedIn: Boolean(user),
    hasHandle: isVerifiedMember,
    isFeatureVisible: (key) => policy.feature(key).visible,
    can: (cap) => policy.can(cap as Parameters<typeof policy.can>[0]),
    hasAdminAccess: allowedAdminSections(policy).length > 0,
    canManageHiitFlag: hiitManageAccess,
    wrappedYear,
    tracks: today?.training.tracks.map((tr) => ({ slug: tr.slug, name: tr.name })) ?? [],
  });
  const sanitizedNavPrefs = user?.navPrefs ? sanitizeNavPrefs(user.navPrefs) : null;
  const quickAccessConfig = {
    viewerScope,
    initialPrefs: sanitizedNavPrefs,
    initialHidden: quickAccessHidden,
    allowedPages: quickAccessPages.map(({ href, label }) => ({ href, label })),
  };
  const quickAccessNode = (
    <QuickAccessStrip
      key={viewerScope}
      viewerScope={viewerScope}
      initialPrefs={sanitizedNavPrefs}
      initialHidden={quickAccessHidden}
      allowedPages={quickAccessPages}
      popular={popularHighlights}
    />
  );

  const onboardingCheck = onboardingData?.[0]?.[0] ?? null;
  const onboardingCheckLive = onboardingCheck && onboardingCheck.expiresAt.getTime() > nowMs ? onboardingCheck : null;
  const onboardingTrackSlug = onboardingData?.[1]?.[0]?.trackSlug ?? null;
  const onboardingDiscordInvite = onboardingData?.[2]?.discordInviteUrl ?? null;
  const onboardingDismissed = Boolean(needsOnboarding && user && cookieStore?.get("pxl_onboarding_dismissed")?.value === user.id);
  const batchYears = needsOnboarding
    ? Array.from({ length: Math.max(1, currentYear - BATCH_MIN_YEAR + 1) }, (_, i) => currentYear - i)
    : [];

  const hiddenGlobal = new Set(globalLayout.hidden);
  // Public visitors always see the welcoming 2-card HIIT + Training spotlight row,
  // plus Updates or Live Activity if opted in via the club global layout.
  const publicSections = globalLayout.order.filter(
    (id): id is "hiit" | "training" | "updates" | "live-feed" =>
      id === "hiit" ||
      id === "training" ||
      (!hiddenGlobal.has(id) && (id === "live-feed" || (id === "updates" && Boolean(user)))),
  );

  // Group adjacent hiit/training spotlight cards into a 2-column row; full-width sections stand alone.
  const publicRows: (("hiit" | "training")[] | "updates" | "live-feed")[] = [];
  for (const id of publicSections) {
    if (id === "hiit" || id === "training") {
      const prev = publicRows[publicRows.length - 1];
      if (Array.isArray(prev)) prev.push(id);
      else publicRows.push([id]);
    } else {
      publicRows.push(id);
    }
  }

  return (
    <div className="space-y-8">
      {today && user?.cfHandle ? (
        <TodayRetro
          handle={user.cfHandle}
          t={today}
          greeting={greeting}
          wrappedYear={wrappedYear}
          globalLayout={globalLayout}
          userLayout={user.homeLayout}
          isAdmin={policy.can("club.home_layout")}
          quickAccess={quickAccessNode}
          quickAccessConfig={quickAccessConfig}
          todoBlock={
            todoGate?.visible
              ? {
                  title: "📝 To-do List",
                  bodyClassName: "p-3.5 sm:p-5 bg-amber/15",
                  content: hiddenSet.has("todo") ? (
                    <BlockSkeleton />
                  ) : (
                    <Suspense fallback={<BlockSkeleton />}>
                      <TodoCardBody userId={user.id} readOnly={!todoGate.writable} />
                    </Suspense>
                  ),
                }
              : undefined
          }
          updatesBlock={{
            title: "Latest Updates",
            content: hiddenSet.has("updates") ? (
              <BlockSkeleton />
            ) : (
              <Suspense fallback={<BlockSkeleton />}>
                <UpdatesBody userId={user.id} />
              </Suspense>
            ),
          }}
          liveFeedBlock={{
            title: "Live Activity",
            content: hiddenSet.has("live-feed") ? (
              <BlockSkeleton />
            ) : (
              <Suspense fallback={<BlockSkeleton />}>
                <LiveFeedBody />
              </Suspense>
            ),
          }}
        />
      ) : (
        <>
          {needsOnboarding && user && (
            <OnboardingCard
              userId={user.id}
              firstName={user.name.trim().split(/\s+/)[0] || "Player"}
              initialDismissed={onboardingDismissed}
              activeCheck={
                onboardingCheckLive
                  ? {
                      handle: onboardingCheckLive.handle,
                      contestId: onboardingCheckLive.contestId,
                      problemIndex: onboardingCheckLive.problemIndex,
                      problemName: onboardingCheckLive.problemName,
                      problemUrl: problemUrl(`${onboardingCheckLive.contestId}-${onboardingCheckLive.problemIndex}`),
                      expiresAtMs: onboardingCheckLive.expiresAt.getTime(),
                      expiresLabel: onboardingCheckLive.expiresAt.toLocaleTimeString("en-GB", {
                        timeZone: "Asia/Amman",
                        hour: "2-digit",
                        minute: "2-digit",
                      }),
                    }
                  : null
              }
              expiredCheckHandle={onboardingCheck && !onboardingCheckLive ? onboardingCheck.handle : null}
              batch={user.batch}
              inferredBatch={user.batch == null ? batchFromStudentEmail(user.email) : null}
              batchYears={batchYears}
              enrolledTrackSlug={onboardingTrackSlug}
              tracks={
                canPickOnboardingTrack
                  ? trackList.map((tr) => ({
                      slug: tr.slug,
                      name: tr.name,
                      level: Math.max(0, tr.position - 1),
                    }))
                  : []
              }
              hasDiscord={Boolean(user.discordId)}
              discordOAuthReady={discordOAuthConfigured() && !user.testExpiresAt}
              discordInviteUrl={onboardingDiscordInvite}
            />
          )}

          <section className="grid items-center gap-8 md:grid-cols-[1fr_auto]">
            <div className="space-y-5">
              <h1 className="font-pixel text-xl leading-relaxed text-title sm:text-2xl">
                Solve. Climb. <span className="text-acm">Duel.</span>
              </h1>
              <p className="max-w-prose text-lg leading-relaxed">
                The PSUT scoreboard for Codeforces. Roll a GIT GUD quest and earn points for every problem you crack, race
                the Daily Gud, then challenge a friend to a 1v1 with real CPC scoring.
              </p>
              <div className="flex flex-wrap items-center gap-3">
                {user ? (
                  user.cfHandle ? (
                    <>
                      <ButtonLink href="/gitgud" variant="primary">
                        <span aria-hidden>▶</span> Gitgud
                      </ButtonLink>
                      <ButtonLink href="/duels" variant="secondary">
                        <span aria-hidden>⚔</span> Start a duel
                      </ButtonLink>
                      <ButtonLink href="/leaderboard" variant="ghost">
                        <span aria-hidden>▤</span> Scoreboards
                      </ButtonLink>
                    </>
                  ) : (
                    <>
                      <ButtonLink href="/leaderboard" variant="secondary">
                        <span aria-hidden>▤</span> Scoreboards
                      </ButtonLink>
                      <ButtonLink href="/daily" variant="ghost">
                        <span aria-hidden>▶</span> Preview Daily Gud
                      </ButtonLink>
                    </>
                  )
                ) : (
                  <>
                    <ButtonLink href="/login" variant="primary">
                      <span aria-hidden>▶</span> Press Start
                    </ButtonLink>
                    <TourButton />
                    <ButtonLink href="/leaderboard" variant="secondary">
                      <span aria-hidden>▤</span> Scoreboards
                    </ButtonLink>
                  </>
                )}
                {wrappedYear && <WrappedHomeButton year={wrappedYear} handle={user?.cfHandle} />}
              </div>
              <p className="font-term text-xl text-acm-dark">&gt; {members} PSUT player{members === 1 ? "" : "s"} in the arena</p>
            </div>
            <div className="flex flex-col items-center gap-3">
              <div className="crt max-w-64 px-4 py-2 text-xl break-words">
                <span>PXL: {greeting ?? (user?.cfHandle ? `ready, ${user.cfHandle}?` : "ready player 1?")}</span>
                <span className="blink">_</span>
              </div>
              <Pxl size={180} mood="happy" />
              <CatCrewPerch />
            </div>
          </section>

          {quickAccessNode}

          {publicRows.map((row) =>
            Array.isArray(row) ? (
              <div key={row.join("-")} className={`grid gap-5 ${row.length > 1 ? "md:grid-cols-2" : ""}`}>
                {row.map((id) =>
                  id === "hiit" ? (
                    <Window key="hiit" title="🌙 HIIT · Question a Day">
                      <div className="space-y-3 text-sm">
                        {publicHiit ? (
                          <>
                            <p className="font-semibold">
                              {publicHiit.name} — {publicHiit.subtitle}
                            </p>
                            <p className="text-ink/80">
                              {publicHiit.dayNumber > 0
                                ? `Day #${publicHiit.dayNumber}/${publicHiit.totalDays}: ${publicHiit.title}`
                                : `Starts ${publicHiit.startsOn} — daily curated problems, hints & streak board.`}
                            </p>
                          </>
                        ) : (
                          <p className="text-ink/80">
                            &ldquo;A question a day keeps the moon away&rdquo; — our semesterly daily problem campaign with hints, next-day editorials, and streaks.
                          </p>
                        )}
                        <ButtonLink href="/hiit" variant="primary" size="sm">
                          {publicHiit ? "Open today's HIIT" : "View HIIT archive"} <span aria-hidden>→</span>
                        </ButtonLink>
                      </div>
                    </Window>
                  ) : (
                    <Window key="training" title="📚 Training Tracks">
                      <div className="space-y-3 text-sm">
                        <p className="text-ink/80">
                          Structured tracks from your first loop to regional contests: live notes, starter code, progressive hints, and XP progression.
                        </p>
                        {trackList.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {trackList.map((tr) => (
                              <span key={tr.slug} className="border-2 border-line-soft bg-panel px-2 py-0.5 font-pixel text-[8px] text-title">
                                L{Math.max(0, tr.position - 1)} · {tr.name.toUpperCase()}
                              </span>
                            ))}
                          </div>
                        )}
                        <ButtonLink href="/training" variant="secondary" size="sm">
                          Explore tracks &amp; lectures <span aria-hidden>→</span>
                        </ButtonLink>
                      </div>
                    </Window>
                  ),
                )}
              </div>
            ) : row === "updates" && user ? (
              <Suspense key="updates" fallback={<BlockSkeleton />}>
                <PublicUpdates userId={user.id} />
              </Suspense>
            ) : row === "live-feed" ? (
              <Window key="live-feed" title="Live Activity">
                <Suspense fallback={<BlockSkeleton />}>
                  <LiveFeedBody />
                </Suspense>
              </Window>
            ) : null,
          )}
        </>
      )}
      <HomeTipsBanner seed={daySeed} />
    </div>
  );
}
