import type { Metadata, Viewport } from "next";
import { Gochi_Hand, IBM_Plex_Mono, IBM_Plex_Sans, Press_Start_2P, VT323 } from "next/font/google";
import { headers } from "next/headers";
import Link from "next/link";
import { Suspense } from "react";
import { sql } from "drizzle-orm";
import { dailySolves, db, duels, feedback, notifications, teamInvites, teams } from "@/db";
import { Avatar } from "@/components/Avatar";
import { FallingGifts } from "@/components/FallingGifts";
import { FormBanner } from "@/components/FormBanner";
import { IcpcContestBanner } from "@/components/IcpcContestBanner";
import { HelpLink } from "@/components/HelpLink";
import { AccountMenu } from "@/components/nav/AccountMenu";
import { ArenaNavShell } from "@/components/nav/ArenaNavShell";
import { CommandPalette, SearchButton } from "@/components/nav/CommandPalette";
import { LoadingBar } from "@/components/nav/LoadingBar";
import { isNavLayoutVariant, isNavMruVariant, sanitizeNavPrefs } from "@/lib/nav-quick-access";
import { MobileTabs } from "@/components/nav/MobileTabs";
import { MoreSheet } from "@/components/nav/MoreSheet";
import { NotificationBell } from "@/components/nav/NotificationBell";
import { CatCompanions, CatFooterButton } from "@/components/CatCompanions";
import { PxlTour, TourFooterButton, TourProvider } from "@/components/PxlTour";
import { LookFx } from "@/components/LookFx";
import { IdleScreensaverProvider } from "@/components/screensaver/IdleScreensaverProvider";
import { ThemeToggle } from "@/components/nav/ThemeToggle";
import { SolveCelebrationHost } from "@/components/SolveCelebration";
import { StaleActionGuard } from "@/components/StaleActionGuard";
import { TestModeBanner } from "@/components/TestModeBanner";
import { UndoToastHost } from "@/components/UndoToast";
import { getAnnouncement } from "@/lib/admin";
import { currentUser, hasReturnSession } from "@/lib/auth";
import { adminPanelLabel, allowedAdminSections, allowedAdminTabMap, ARENA_FEATURE_KEYS, currentPolicy } from "@/lib/policy";
import type { ArenaFeatureKey } from "@/lib/policy-catalog";
import { serverNow } from "@/lib/clock";
import { dailyWindow } from "@/lib/scoring";
import { outfitCss } from "@/lib/look-fx";
import { LOOKS } from "@/lib/looks";
import { currentLook, currentTheme, currentZenPractice } from "@/lib/theme";
import { PENDING_MINUTES } from "@/lib/duels";
import { cachedLiveContests } from "@/lib/live";
import { recentTestReactions } from "@/lib/test-accounts";
import { trainingMenu } from "@/lib/tracks";
import { hiitSpotlight } from "@/lib/hiit";
import { giftSeason } from "@/lib/gifts";
import { coachingMenu } from "@/lib/coaching";
import { discordOAuthConfigured } from "@/lib/discord-oauth";
import { activeFormBanner } from "@/lib/forms";
import { activeIcpcContestBanner } from "@/lib/icpc-upcoming";
import { getNotifyConfig, listNotifications } from "@/lib/notify";
import { activeTournamentBanner, getTournamentCreatorRoles } from "@/lib/tournaments";
import { isDevSite } from "@/lib/env";
import { accountSections, navGroups, searchEntries, staffGroup, type Viewer } from "@/lib/nav";
import { ownedItems, shopCatalog, wallet } from "@/lib/shop";
import { PACKAGE_PRICE, resolvePinnedShopTarget } from "@/lib/shop-catalog";
import type { TourContext } from "@/lib/tours";
import { PostHogAnalytics } from "@/components/PostHogAnalytics";
import { SubmitButton } from "@/components/SubmitButton";
import { ExperimentProvider } from "@pxl/experiments/react";
import { resolveArenaExperiments } from "@/lib/experiments";
import { setExperimentPreviewAction } from "@/app/admin/experiment-actions";
import { activeContestCount, findActiveContestForUser } from "@/lib/ide-contest";
import { ratingTier, readPostHogConfig } from "@/lib/posthog";
import { pushConfigured, vapidPublicKey } from "@/lib/web-push";
import "./globals.css";

const pressStart = Press_Start_2P({ weight: "400", subsets: ["latin"], variable: "--font-press-start" });
const vt323 = VT323({ weight: "400", subsets: ["latin"], variable: "--font-vt323" });
const plexSans = IBM_Plex_Sans({ weight: ["400", "500", "600", "700"], subsets: ["latin"], variable: "--font-plex-sans" });
const plexMono = IBM_Plex_Mono({ weight: ["400", "600"], subsets: ["latin"], variable: "--font-plex-mono" });
// Handwriting for December's gift boxes; not preloaded, so only gift-pile pages download it.
const hand = Gochi_Hand({ weight: "400", subsets: ["latin"], variable: "--font-hand", preload: false });

export async function generateMetadata(): Promise<Metadata> {
  const dev = isDevSite();
  const reqHeaders = await headers();
  const judgePortal = reqHeaders.get("x-pxl-portal") === "judge" || isJudgePortalProfile();
  if (judgePortal) {
    return {
      title: dev
        ? { default: "[DEV] PXL Judge · ACM PSUT", template: "[DEV] %s" }
        : { default: "PXL Judge · ACM PSUT", template: "%s" },
      description: "Contestant-first ICPC contest and judging portal by the PSUT ACM Student Chapter.",
      icons: {
        icon: [{ url: dev ? "/icon.svg?env=dev" : "/icon.svg", type: "image/svg+xml" }],
      },
      appleWebApp: {
        capable: true,
        title: dev ? "PXL Judge DEV" : "PXL Judge",
        statusBarStyle: "black-translucent",
      },
    };
  }
  return {
    title: dev
      ? { default: "[DEV] PXL Arena · ACM PSUT", template: "[DEV] %s" }
      : { default: "PXL Arena · ACM PSUT", template: "%s" },
    description: "Codeforces scoreboards and 1v1 duels for PSUT students, by the PSUT ACM Student Chapter.",
    icons: {
      icon: [{ url: dev ? "/icon.svg?env=dev" : "/icon.svg", type: "image/svg+xml" }],
    },
    appleWebApp: {
      capable: true,
      title: dev ? "PXL Arena DEV" : "PXL Arena",
      statusBarStyle: "black-translucent",
    },
  };
}

export const viewport: Viewport = {
  themeColor: "#0b1f4b",
  viewportFit: "cover",
};

// The chapter's sibling sites (separate Next.js apps; Reviews stays strictly anonymous).
const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "https://psutacm.com/";
const REVIEWS_URL = process.env.NEXT_PUBLIC_REVIEWS_URL ?? "https://reviews.psutacm.com/";
const JUDGE_URL = (process.env.NEXT_PUBLIC_JUDGE_URL?.trim() || process.env.JUDGE_URL?.trim() || "https://judge.psutacm.com").replace(/\/+$/, "");
const IDE_BASE_URL = (process.env.NEXT_PUBLIC_IDE_URL?.trim() || "https://ide.psutacm.com").replace(/\/+$/, "");
const IDE_URL = isDevSite() ? `${IDE_BASE_URL}/?arena=dev` : IDE_BASE_URL;

/** Fetch all per-user header badge counts in one SQL round trip. */
async function navCounts(userId: string, helpSeenAt: Date | null, isMember: boolean) {
  const todayDay = dailyWindow().day;
  const [row] = await db.execute<{
    incoming: number;
    replies: number;
    daily_done: number;
    unread_notifications: number;
    team_invites: number;
  }>(sql`
    select
      (select count(*)::int from ${duels}
        where ${duels.status} = 'pending'
          and ${duels.createdAt} > now() - make_interval(mins => ${PENDING_MINUTES})
          and (
            (${duels.opponentId} = ${userId} and ${duels.opponentAcceptedAt} is null)
            or (${duels.createdById} is not null and ${duels.challengerId} = ${userId} and ${duels.challengerAcceptedAt} is null)
          )) as incoming,
      (select count(*)::int from ${feedback}
        where ${feedback.userId} = ${userId}
          and ${feedback.reply} is not null
          ${helpSeenAt ? sql`and ${feedback.updatedAt} > ${helpSeenAt.toISOString()}::timestamptz` : sql``}) as replies,
      ${
        isMember
          ? sql`(select count(*)::int from ${dailySolves} where ${dailySolves.userId} = ${userId} and ${dailySolves.day} = ${todayDay})`
          : sql`1::int`
      } as daily_done,
      (select count(*)::int from ${notifications}
        where ${notifications.userId} = ${userId}
          and ${notifications.readAt} is null) as unread_notifications,
      (select count(*)::int from ${teamInvites} ti
        inner join ${teams} t on t.id = ti.team_id
        where ti.invitee_id = ${userId}
          and ti.status = 'pending'
          and t.archived_at is null) as team_invites
  `);
  return {
    incoming: row?.incoming ?? 0,
    replies: row?.replies ?? 0,
    dailyDone: row?.daily_done ?? 1,
    unreadNotifications: row?.unread_notifications ?? 0,
    teamInvites: row?.team_invites ?? 0,
  };
}

import { latestLiveWrappedYear } from "@/lib/wrapped";
import { getContestDayMode, getContestLockdown } from "@/lib/contest-lockdown";
import {
  DEFAULT_CONTEST_DAY_MODE,
  isContestFocusPath,
  isPathSoftPausedInContestDayMode,
} from "@/lib/contest-day-mode-core";
import { getActiveLockedIcpcContest, logIcpcLockoutAttempt } from "@/lib/icpc";
import { isAllowedDuringIcpcContest } from "@/lib/icpc-rules";
import { IcpcContestLockoutCard, IcpcContestLockoutGuard } from "@/components/IcpcContestLockoutGuard";
import { ArenaRouteMain } from "@/components/RouteChromeShell";
import { isChromelessArenaRoute, shouldPreApplyPracticeFocus } from "@/lib/route-chrome";
import { JudgePortalChrome } from "@/components/JudgePortalChrome";
import { isJudgePortalProfile } from "@/lib/lan-profile";
import { isJudgeSsoConfigured, resolveArenaPublicOrigin, resolveTrustedJudgeOrigin } from "@/lib/sso";

const ANNOUNCEMENT_TONE: Record<string, string> = { info: "bg-sky", celebrate: "bg-phosphor", warning: "bg-amber" };
const TOURNAMENT_TONE: Record<string, string> = {
  live: "bg-signal text-white",
  open: "bg-amber",
  champion: "bg-phosphor",
};
const CF_BEACON_TOKEN = process.env.NEXT_PUBLIC_CF_BEACON_TOKEN?.trim();

/** Streamed spendable GP wallet pill in the top nav so RootLayout TTFB is never blocked by shop SQL. */
async function HeaderWalletPill({
  userId,
  pinnedShopId,
  renderNowMs,
}: {
  userId: string;
  pinnedShopId: string | null;
  renderNowMs: number;
}) {
  const [money, owned] = await Promise.all([wallet(userId), ownedItems(userId)]).catch(() => [null, null] as const);
  if (!money || !owned) return null;
  const cat = shopCatalog(new Date(renderNowMs));
  const pinned = resolvePinnedShopTarget(pinnedShopId, cat, owned);
  const hasPackageItems = cat.some((i) => i.onSale && !i.goal && !owned.has(i.id));
  const readyDot = pinned ? money.balance >= pinned.cost : money.balance >= PACKAGE_PRICE && hasPackageItems;
  return (
    <Link
      href="/shop"
      aria-label={`PXL Shop: ${money.balance.toLocaleString("en")} GP${readyDot ? " (item affordable)" : ""}`}
      title={readyDot ? "You can afford a Shop unlock! Open PXL Shop" : "Spendable GP wallet — open PXL Shop"}
      className="relative hidden items-center gap-1 rounded-[2px] border border-paper/25 bg-paper/10 px-2 py-1 font-mono text-xs font-semibold text-paper transition-colors hover:border-phosphor hover:bg-paper/15 hover:text-phosphor focus-visible:outline-2 focus-visible:outline-amber sm:inline-flex"
    >
      <span aria-hidden>🪙</span>
      <span className="tabular-nums">{money.balance.toLocaleString("en")}</span>
      <span className="sr-only text-[10px] opacity-80 lg:not-sr-only lg:inline">GP</span>
      {readyDot && (
        <span aria-hidden className="absolute -top-1 -right-1 h-2 w-2 rounded-full bg-phosphor ring-2 ring-navy" />
      )}
    </Link>
  );
}

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const reqHeaders = await headers();
  const nonce = CF_BEACON_TOKEN ? (reqHeaders.get("x-nonce") ?? undefined) : undefined;
  const reqPathname = reqHeaders.get("x-pathname") || "/";
  const reqSearch = reqHeaders.get("x-search") || "";
  const isJudgePortal = reqHeaders.get("x-pxl-portal") === "judge" || isJudgePortalProfile();

  // Skip ~15 chrome-only DB/cache queries and RSC nav payload on focused chromeless workspaces (e.g. Judge Console).
  if (isChromelessArenaRoute(reqPathname)) {
    const theme = await currentTheme();
    return (
      <html
        lang="en"
        data-theme={theme}
        className={`${pressStart.variable} ${vt323.variable} ${plexSans.variable} ${plexMono.variable} ${hand.variable} h-full`}
      >
        <body className="flex min-h-full flex-col overflow-x-clip font-sans antialiased">
          <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-amber focus:p-2 focus:font-pixel focus:text-[10px]">
            Skip to content
          </a>
          <div className="pointer-events-none fixed inset-x-0 top-0 z-50 h-0 print:hidden">
            <Suspense fallback={null}>
              <LoadingBar />
            </Suspense>
          </div>
          <ArenaRouteMain initialPathname={reqPathname} hasMobileTabs={false} chromelessRoot>
            {children}
          </ArenaRouteMain>
          <UndoToastHost />
          <StaleActionGuard />
          {CF_BEACON_TOKEN && (
            <script
              defer
              nonce={nonce}
              src="https://static.cloudflareinsights.com/beacon.min.js"
              data-cf-beacon={JSON.stringify({ token: CF_BEACON_TOKEN })}
            />
          )}
        </body>
      </html>
    );
  }

  // Dedicated Judge Portal (`judge.psutacm.com`): skip all community nav/banner DB queries.
  if (isJudgePortal) {
    const [theme, user] = await Promise.all([currentTheme(), currentUser()]);
    let isJudgeStaff = Boolean(user?.isAdmin);
    if (user && !isJudgeStaff) {
      const judgePolicy = await currentPolicy();
      isJudgeStaff = Boolean(
        judgePolicy.isSuper ||
          judgePolicy.can("icpc.manage") ||
          judgePolicy.can("icpc.judge") ||
          judgePolicy.can("icpc.problems.edit") ||
          judgePolicy.can("icpc.balloons.run") ||
          judgePolicy.can("icpc.balloons.manage") ||
          judgePolicy.can("judge.access") ||
          judgePolicy.can("policy.manage"),
      );
    }
    const ssoSignInUrl = isJudgeSsoConfigured() ? "/api/sso/judge/start?next=%2Fjudge" : null;
    const portalIdeUrl = `${IDE_BASE_URL}/?arena=judge`;
    const portalArenaUrl = resolveArenaPublicOrigin(resolveTrustedJudgeOrigin(reqHeaders));
    return (
      <html
        lang="en"
        data-theme={theme}
        className={`${pressStart.variable} ${vt323.variable} ${plexSans.variable} ${plexMono.variable} ${hand.variable} h-full`}
      >
        <body className="flex min-h-full flex-col overflow-x-clip font-sans antialiased">
          <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-amber focus:p-2 focus:font-pixel focus:text-[10px]">
            Skip to content
          </a>
          <JudgePortalChrome
            theme={theme}
            arenaUrl={portalArenaUrl}
            ideUrl={portalIdeUrl}
            ssoSignInUrl={ssoSignInUrl}
            user={user ? { name: user.name, email: user.email, isStaff: isJudgeStaff } : null}
          >
            {children}
          </JudgePortalChrome>
          <UndoToastHost />
          <StaleActionGuard />
        </body>
      </html>
    );
  }

  const user = await currentUser();
  const member = user?.cfHandle ? { ...user, cfHandle: user.cfHandle } : null;
  const isTest = Boolean(user?.testExpiresAt);
  const discordOAuthReady = discordOAuthConfigured();
  const [policy, theme, look, zenPractice, contestLockdown, contestDayMode, lockedIcpcContest] = await Promise.all([
    currentPolicy(),
    currentTheme(),
    currentLook(),
    currentZenPractice(),
    getContestLockdown().catch(() => false),
    getContestDayMode().catch(() => ({ ...DEFAULT_CONTEST_DAY_MODE })),
    getActiveLockedIcpcContest(user).catch(() => null),
  ]);
  const posthog = contestDayMode.enabled && contestDayMode.pausePostHog ? null : readPostHogConfig();
  const judgeAccess = Boolean(policy.can("judge.access") || policy.can("policy.manage"));
  const icpcStaff = Boolean(
    policy.isSuper ||
      judgeAccess ||
      policy.can("icpc.manage") ||
      policy.can("icpc.problems.edit") ||
      policy.can("icpc.judge") ||
      policy.can("icpc.balloons.run") ||
      policy.can("icpc.balloons.manage"),
  );
  const isContestLockedForUser = (contestLockdown && !icpcStaff) || Boolean(lockedIcpcContest);
  const skipGlobalBanners = contestLockdown || contestDayMode.enabled || isContestLockedForUser;
  const emptyCounts = { incoming: 0, replies: 0, dailyDone: 1, unreadNotifications: 0, teamInvites: 0 };

  // Contest Day Mode (#730):
  // 1. Minimal focus chrome for contestants on /icpc/* and /c/* — hides top nav, sidebar, search,
  //    footer, cats/tours, and skips all ~15 community layout DB queries!
  const useMinimalContestShell =
    !icpcStaff &&
    isContestFocusPath(reqPathname) &&
    ((contestDayMode.enabled && contestDayMode.minimalContestChrome) || isContestLockedForUser);

  // 2. Soft-pause heavy non-ICPC community routes during Contest Day Mode (admins/staff bypass).
  const isSoftPausedNonIcpc =
    !icpcStaff &&
    contestDayMode.enabled &&
    contestDayMode.pauseNonIcpcRoutes &&
    isPathSoftPausedInContestDayMode(reqPathname);

  if (useMinimalContestShell || isSoftPausedNonIcpc) {
    const isServerBlockedByIcpcEarly = Boolean(
      lockedIcpcContest && !isAllowedDuringIcpcContest(reqPathname),
    );
    if (isServerBlockedByIcpcEarly && lockedIcpcContest) {
      await logIcpcLockoutAttempt(lockedIcpcContest, {
        kind: "arena_route",
        path: reqPathname,
        userId: user?.id ?? null,
        email: user?.email ?? null,
        name: user?.name ?? null,
        ip: reqHeaders.get("x-forwarded-for")?.split(",")[0]?.trim() || null,
      });
    }
    const lockedSummaryEarly = lockedIcpcContest
      ? {
          slug: lockedIcpcContest.slug,
          shortCode: lockedIcpcContest.shortCode,
          title: lockedIcpcContest.title,
          teamName: lockedIcpcContest.teamName,
          studentId: lockedIcpcContest.emailStudentId || lockedIcpcContest.contestStudentId,
        }
      : null;

    return (
      <html
        lang="en"
        data-theme={theme}
        className={`${pressStart.variable} ${vt323.variable} ${plexSans.variable} ${plexMono.variable} ${hand.variable} h-full`}
      >
        <body className="flex min-h-full flex-col overflow-x-clip font-sans antialiased">
          <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-amber focus:p-2 focus:font-pixel focus:text-[10px]">
            Skip to content
          </a>
          <div className="pointer-events-none fixed inset-x-0 top-0 z-50 h-0 print:hidden">
            <Suspense fallback={null}>
              <LoadingBar />
            </Suspense>
          </div>
          <header className="print:hidden border-b-2 border-line bg-console px-4 py-1.5 text-paper">
            <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
              <Link
                href={lockedIcpcContest ? `/icpc/${encodeURIComponent(lockedIcpcContest.slug)}` : "/icpc"}
                className="flex items-center gap-2 font-pixel text-[11px] tracking-wide text-glow hover:text-phosphor focus-visible:outline-2 focus-visible:outline-amber focus-visible:outline-offset-2"
              >
                <span>PXL ICPC</span>
                <span className="border border-phosphor/60 bg-phosphor/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-phosphor">
                  CONTEST MODE
                </span>
              </Link>
              <div className="flex items-center gap-2">
                <ThemeToggle initial={theme} />
              </div>
            </div>
          </header>
          <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">
            {isServerBlockedByIcpcEarly && lockedSummaryEarly ? (
              <IcpcContestLockoutCard contest={lockedSummaryEarly} pathname={reqPathname} />
            ) : isSoftPausedNonIcpc ? (
              <div className="mx-auto max-w-xl py-12">
                <section className="border-2 border-line bg-panel p-6 shadow-pixel space-y-4">
                  <div className="flex items-center gap-2">
                    <span className="border border-amber bg-amber/20 px-2 py-0.5 font-mono text-[11px] font-bold uppercase text-title">
                      CONTEST DAY MODE
                    </span>
                  </div>
                  <h1 className="font-pixel text-base text-title">
                    LIVE ICPC CONTEST IN PROGRESS
                  </h1>
                  <p className="font-term text-lg text-ink/85">
                    Community features are temporarily paused to dedicate 100% of server resources to active contest teams. They will resume automatically right after the contest ends.
                  </p>
                  <div className="flex flex-wrap gap-3 pt-1">
                    <Link
                      href="/icpc"
                      className="inline-flex items-center border-2 border-line bg-acm px-4 py-2 font-mono text-xs font-bold uppercase text-white shadow-[2px_2px_0_0_var(--color-shadow)] hover:brightness-110 focus-visible:outline-2 focus-visible:outline-amber focus-visible:outline-offset-2"
                    >
                      OPEN ICPC CONTESTS ▶
                    </Link>
                  </div>
                </section>
              </div>
            ) : (
              <IcpcContestLockoutGuard contest={lockedSummaryEarly}>
                {children}
              </IcpcContestLockoutGuard>
            )}
          </main>
          <UndoToastHost />
          <StaleActionGuard />
        </body>
      </html>
    );
  }

  const renderNowMs = await serverNow();
  const icpcBannerPromise = !skipGlobalBanners
    ? activeIcpcContestBanner(
        user ? { id: user.id, email: user.email, studentId: user.studentId } : null,
        renderNowMs,
      ).catch(() => null)
    : Promise.resolve(null);
  const [counts, live, announcement, tournamentBanner, icpcBanner, formBanner, training, coaching, hiit, notifyGlobal, tournamentRoles, recentNotifications, wrappedYear, returnCookie, reactions, activeContestModes, studentContest, experiments] = await Promise.all([
    user && !isContestLockedForUser ? navCounts(user.id, user.helpSeenAt, Boolean(member)) : emptyCounts,
    !skipGlobalBanners ? cachedLiveContests() : [],
    !skipGlobalBanners ? getAnnouncement() : null,
    !skipGlobalBanners ? activeTournamentBanner().catch(() => null) : null,
    icpcBannerPromise,
    !skipGlobalBanners
      ? icpcBannerPromise.then((b) =>
          b ? null : activeFormBanner(user ? { id: user.id, email: user.email } : null).catch(() => null),
        )
      : null,
    user && !isContestLockedForUser ? trainingMenu(user.id) : null,
    user && !isContestLockedForUser ? coachingMenu(user.id) : null,
    !isContestLockedForUser ? hiitSpotlight(user?.id) : null,
    member && !user?.discordId && !discordOAuthReady && !isContestLockedForUser ? getNotifyConfig().catch(() => null) : null,
    user && !policy.can("tournaments.manage") && !isContestLockedForUser ? getTournamentCreatorRoles().catch(() => [] as string[]) : ([] as string[]),
    user && !isContestLockedForUser ? listNotifications(user.id, { limit: 5 }) : [],
    !isContestLockedForUser ? latestLiveWrappedYear().catch(() => null) : null,
    isTest ? hasReturnSession() : false,
    isTest && user ? recentTestReactions(user.testGroupId ?? user.id, 30) : [],
    user && !isContestLockedForUser ? activeContestCount().catch(() => 0) : 0,
    user ? findActiveContestForUser(user.id).catch(() => null) : null,
    !isContestLockedForUser
      ? resolveArenaExperiments(user, policy).catch(
          (): Awaited<ReturnType<typeof resolveArenaExperiments>> => ({
            decisions: {},
            variants: {},
            posthogFlags: {},
            posthogSuperProperties: {},
            exposures: [],
            hasOverrides: false,
            overrides: {},
          }),
        )
      : Promise.resolve<Awaited<ReturnType<typeof resolveArenaExperiments>>>({
          decisions: {},
          variants: {},
          posthogFlags: {},
          posthogSuperProperties: {},
          exposures: [],
          hasOverrides: false,
          overrides: {},
        }),
  ]);
  const nowMs = isTest ? renderNowMs : 0;
  const { incoming, replies, dailyDone, unreadNotifications, teamInvites: pendingTeamInvites } = counts;
  const dailyDot = dailyDone === 0;
  const hiitDot = Boolean(hiit && hiit.dayNumber > 0 && !hiit.solvedToday);
  const isTrainerOrHead = Boolean(training?.head || (training?.trains.length ?? 0) > 0);
  const contestModeManager = Boolean(policy.isSuper || policy.can("forms.manage") || isTrainerOrHead);
  const tournamentCreator = Boolean(
    policy.can("tournaments.manage") ||
      (member && tournamentRoles.includes("members")) ||
      (isTrainerOrHead && tournamentRoles.includes("training_managers")),
  );

  const featureNav = Object.fromEntries(ARENA_FEATURE_KEYS.map((k) => [k, policy.canNavFeature(k)])) as Record<ArenaFeatureKey, boolean>;

  // The top bar's sections, the account menu and the search list, all from lib/nav.ts.
  const gifts = giftSeason();
  const viewer: Viewer = {
    signedIn: Boolean(user),
    handle: member?.cfHandle ?? null,
    adminSections: allowedAdminSections(policy),
    adminTabs: allowedAdminTabMap(policy),
    adminLabel: adminPanelLabel(policy),
    features: featureNav,
    training,
    coaching: { hasCoach: false, trainees: [], pending: 0, ...coaching, manager: policy.can("coaching.manage") },
    hiitManager: Boolean(policy.can("hiit.manage") || isTrainerOrHead),
    formsManager: policy.can("forms.manage"),
    teamsManager: policy.can("teams.manage"),
    teamInvites: pendingTeamInvites,
    contestModeManager,
    icpcStaff,
    icpcManager: Boolean(policy.isSuper || policy.can("icpc.manage")),
    judgeAccess,
    activeContestModes: contestModeManager ? activeContestModes : 0,
    gifts,
    live: live.map((c) => c.name),
    incoming,
    replies,
    unreadNotifications,
    dailyDot,
    wrappedYear,
    hiit: hiit
      ? {
          name: hiit.name,
          dayNumber: hiit.dayNumber,
          title: hiit.title,
          startsOn: hiit.startsOn,
          dot: hiitDot,
        }
      : null,
    isTestUser: isTest,
    reviewsAdminAccess: Boolean(
      policy.isSuper || policy.roles.some((r) => r.capabilities.some((c) => c.startsWith("reviews."))),
    ),
    reviewsTrainerAccess: isTrainerOrHead,
    reviewsUrl: REVIEWS_URL,
    ideUrl: IDE_URL,
    judgeUrl: JUDGE_URL,
    siteUrl: SITE_URL,
  };
  const discordInviteUrl = member && !user?.discordId ? (notifyGlobal?.discordInviteUrl ?? null) : null;
  const bellDiscordHref = discordOAuthReady ? "/auth/discord?src=bell" : (discordInviteUrl ?? "/me?src=bell#discord");
  const bellDiscordExternal = !discordOAuthReady && Boolean(discordInviteUrl);
  const tourContext: TourContext = {
    signedIn: Boolean(user),
    member: Boolean(member),
    profile: member ? `/u/${encodeURIComponent(member.cfHandle)}` : null,
    isAdmin: Boolean(policy.isSuper),
    isDeveloper: Boolean(user?.isDeveloper || policy.can("admin.ide")),
    isHeadOfTraining: Boolean(training?.head),
    trainerTracks: training?.trains ?? [],
    hiitManager: Boolean(viewer.hiitManager),
    formsManager: Boolean(viewer.formsManager),
    contestModeManager,
    tournamentCreator,
    coachingManager: viewer.coaching.manager,
    hasCoach: viewer.coaching.hasCoach,
    trainees: viewer.coaching.trainees,
    hasDiscord: Boolean(user?.discordId),
    discordInviteUrl,
    discordOAuthReady,
  };
  const allGroups = navGroups(viewer);
  const staff = !isContestLockedForUser ? staffGroup(viewer) : null;
  const isServerBlockedByIcpc = Boolean(lockedIcpcContest && !isAllowedDuringIcpcContest(reqPathname));
  if (isServerBlockedByIcpc && lockedIcpcContest) {
    await logIcpcLockoutAttempt(lockedIcpcContest, {
      kind: "arena_route",
      path: reqPathname,
      userId: user?.id ?? null,
      email: user?.email ?? null,
      name: user?.name ?? null,
      ip: reqHeaders.get("x-forwarded-for")?.split(",")[0]?.trim() || null,
    });
  }
  const lockedContestSummary = lockedIcpcContest
    ? {
        slug: lockedIcpcContest.slug,
        shortCode: lockedIcpcContest.shortCode,
        title: lockedIcpcContest.title,
        teamName: lockedIcpcContest.teamName,
        studentId: lockedIcpcContest.emailStudentId || lockedIcpcContest.contestStudentId,
      }
    : null;
  const groups = isContestLockedForUser
    ? [
        {
          label: "Contest",
          icon: "🏆",
          match: ["/icpc"],
          items: [
            {
              href: lockedIcpcContest ? `/icpc/${encodeURIComponent(lockedIcpcContest.slug)}` : "/icpc",
              label: lockedIcpcContest ? lockedIcpcContest.title : "ICPC Contests",
              hint: "Active contest hub & standings",
            },
          ],
        },
      ]
    : allGroups;
  const account = accountSections(viewer);
  const pushPublicKey = pushConfigured() ? vapidPublicKey() : null;
  const section = (label: string) => groups.find((g) => g.label === label)?.match ?? [];
  const dev = isDevSite();

  // One contextual banner at a time (highest priority wins) so banners never stack 3–4 deep.
  const topBanner: { label: string; tone: string; icon: string; text: string; href?: string; cta?: string; external?: boolean } | null =
    isContestLockedForUser
      ? null
      : contestLockdown
        ? icpcStaff
          ? { label: "Contest Lockdown", tone: "bg-amber text-console", icon: "🔒", text: "CONTEST LOCKDOWN ACTIVE — Website features & cats are disabled for contestants.", href: "/icpc", cta: "ICPC HUB ▶" }
          : null
        : live.length > 0
          ? { label: "Live contest", tone: "bg-crt text-phosphor", icon: "●", text: `LIVE NOW: ${live.map((c) => c.name).join(" + ")}`, href: "/contests?tab=live", cta: "WATCH LIVE ▶" }
          : tournamentBanner
            ? { label: "Tournament announcement", tone: TOURNAMENT_TONE[tournamentBanner.tone] ?? "bg-amber", icon: tournamentBanner.icon, text: tournamentBanner.text, href: tournamentBanner.href, cta: tournamentBanner.cta }
            : announcement
              ? { label: "Announcement", tone: ANNOUNCEMENT_TONE[announcement.tone] ?? "bg-sky", icon: "📣", text: announcement.text, href: announcement.link ?? undefined, cta: announcement.link ? "OPEN ↗" : undefined, external: Boolean(announcement.link) }
              : member && member.kind === "student" && member.batch == null
                ? { label: "Pick your batch", tone: "bg-amber", icon: "📌", text: "Pick your batch to join your batch's scoreboard.", href: "/me#batch", cta: "PICK MY BATCH ▶" }
                : null;

  const rawNavLayout = experiments.variants.arena_nav_layout;
  const navLayoutVariant = isNavLayoutVariant(rawNavLayout) ? rawNavLayout : "control";
  const rawNavMru = experiments.variants.arena_nav_top_mru;
  const navMruVariant = isNavMruVariant(rawNavMru) ? rawNavMru : "off";
  const showNavFeedback = Boolean(
    experiments.decisions.arena_nav_layout?.enrolled &&
      !experiments.decisions.arena_nav_layout?.isOverride &&
      navLayoutVariant !== "control",
  );

  const pinnedShopId = user?.shopPrefs?.pinnedItemId ?? null;

  const rightControls = (
    <>
      {!isContestLockedForUser && <SearchButton />}
      {member && !isContestLockedForUser && featureNav.shop !== false && (
        <Suspense fallback={null}>
          <HeaderWalletPill userId={member.id} pinnedShopId={pinnedShopId} renderNowMs={renderNowMs} />
        </Suspense>
      )}
      {(!user || isContestLockedForUser) && <ThemeToggle initial={theme} />}
      {!isContestLockedForUser && user && featureNav.notifications !== false && (
        <NotificationBell
          unread={unreadNotifications}
          hasDiscord={Boolean(user.discordId)}
          discordConnectHref={bellDiscordHref}
          discordExternal={bellDiscordExternal}
          pushPublicKey={pushPublicKey}
          items={recentNotifications.map((n) => ({
            id: n.id,
            category: n.category,
            title: n.title,
            body: n.body,
            url: n.url,
            read: Boolean(n.readAt),
            createdAtIso: n.createdAt.toISOString(),
          }))}
        />
      )}
      {!isContestLockedForUser && (
        user && account ? (
          <AccountMenu
            sections={account}
            handle={member?.cfHandle ?? null}
            theme={theme}
            avatar={member ? <Avatar seed={member.cfHandle} size={30} equipped={member.equipped} /> : undefined}
            trigger={
              <span className="flex items-center gap-2 text-glow">
                {member && <Avatar seed={member.cfHandle} size={26} equipped={member.equipped} />}
                <span className="hidden max-w-24 truncate sm:inline xl:max-w-32">
                  {member?.cfHandle ?? "link handle"}
                </span>
                <span className="sr-only">: your account menu</span>
              </span>
            }
          />
        ) : (
          <Link href="/login" data-tour="account" className="nav-link border-b-[3px] border-transparent pb-0.5 text-glow hover:text-phosphor">
            login ▶
          </Link>
        )
      )}
    </>
  );

  const banners = (
    <>
      {isTest && user?.testExpiresAt && (
        <TestModeBanner
          name={user.name}
          handle={user.cfHandle}
          kind={user.kind}
          isAdmin={user.isAdmin}
          isDeveloper={user.isDeveloper}
          groupId={user.testGroupId ?? user.id}
          expiresAtMs={user.testExpiresAt.getTime()}
          nowMs={nowMs}
          hasReturn={returnCookie}
          reactions={reactions.map((r) => ({
            id: r.id,
            kind: r.kind,
            action: r.action,
            summary: r.summary,
            at: r.at.toISOString(),
          }))}
        />
      )}
      {experiments.hasOverrides && (
        <aside
          aria-label="Experiment preview active"
          className="border-b-2 border-line bg-amber px-3 py-1 text-xs font-medium text-console print:hidden"
        >
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-mono font-bold">⚗ EXPERIMENT PREVIEW</span>
            <span className="font-mono">
              {Object.entries(experiments.overrides)
                .map(([k, v]) => `${k}=${v}`)
                .join(" · ")}
            </span>
            <span className="text-console/80">(analytics paused)</span>
            <div className="ml-auto flex items-center gap-2">
              <Link
                href="/admin?section=policy&tab=experiments"
                className="inline-flex min-h-7 items-center px-1 font-mono underline hover:no-underline pointer-coarse:min-h-11 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-console"
              >
                Manage
              </Link>
              <form action={setExperimentPreviewAction}>
                <input type="hidden" name="mode" value="clear_all" />
                <SubmitButton
                  pendingText="Exiting…"
                  className="inline-flex min-h-7 cursor-pointer items-center border border-console bg-panel px-2.5 py-0.5 font-mono text-xs font-semibold text-ink hover:bg-surface pointer-coarse:min-h-11 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-console"
                >
                  Exit preview
                </SubmitButton>
              </form>
            </div>
          </div>
        </aside>
      )}
      {studentContest ? (
        <aside aria-label="Active IDE Contest Mode" className="announcement border-b-2 border-line bg-signal text-white">
          <p className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-1 px-4 py-1.5 text-sm font-medium">
            <span className="inline-block h-2.5 w-2.5 animate-pulse rounded-full bg-white" aria-hidden />
            <span className="min-w-0 flex-1">
              IDE Contest Mode is active: <strong>{studentContest.title}</strong>
            </span>
            <a href="/api/ide/launch" target="_blank" rel="noopener noreferrer" className="chip">
              OPEN PXL IDE (VERIFIED) ↗
            </a>
          </p>
        </aside>
      ) : topBanner ? (
        <aside aria-label={topBanner.label} className={`announcement border-b-2 border-line ${topBanner.tone}`}>
          <p className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-1 px-4 py-1.5 text-sm font-medium">
            <span aria-hidden className={topBanner.icon === "●" ? "blink text-signal" : ""}>{topBanner.icon}</span>
            <span className="min-w-0 flex-1">{topBanner.text}</span>
            {topBanner.href && topBanner.cta && (
              topBanner.external ? (
                <a href={topBanner.href} rel="noopener noreferrer" className="chip">
                  {topBanner.cta}
                </a>
              ) : (
                <Link href={topBanner.href} className="chip">
                  {topBanner.cta}
                </Link>
              )
            )}
          </p>
        </aside>
      ) : icpcBanner && !contestLockdown && !isContestLockedForUser ? (
        <div data-print-hide="true" className="print:hidden">
          <IcpcContestBanner banner={icpcBanner} nowMs={renderNowMs} />
        </div>
      ) : formBanner && !contestLockdown && !isContestLockedForUser ? (
        <div data-print-hide="true" className="print:hidden">
          <FormBanner
            id={formBanner.id}
            slug={formBanner.slug}
            title={formBanner.title}
            category={formBanner.category}
            closesAt={formBanner.closesAt}
            eventSummary={formBanner.eventSummary}
            blurb={formBanner.blurb}
            nowMs={nowMs || undefined}
          />
        </div>
      ) : null}
    </>
  );

  const footerChrome = (
    <>
      <footer className="site-footer print:hidden border-t-2 border-line bg-console px-4 py-3.5 text-center text-xs text-paper/75">
        <p className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
          <a href={SITE_URL} rel="noreferrer noopener" className="hover:text-paper hover:underline">
            psutacm.com ↗
          </a>
          <span aria-hidden>·</span>
          <span className={dev ? "font-semibold text-amber" : "font-semibold text-paper"}>{dev ? "Arena DEV" : "Arena"}</span>
          <span aria-hidden>·</span>
          <a href={IDE_URL} rel="noreferrer noopener" className="hover:text-paper hover:underline">
            PXL IDE ↗
          </a>
          <span aria-hidden>·</span>
          <a href={REVIEWS_URL} rel="noreferrer noopener" className="hover:text-paper hover:underline">
            Reviews ↗
          </a>
          <span aria-hidden>·</span>
          <Link href="/screensaver" className="hover:text-paper hover:underline">
            Screensaver
          </Link>
          <span aria-hidden>·</span>
          <Link href="/privacy" className="hover:text-paper hover:underline">
            Privacy
          </Link>
          <span aria-hidden>·</span>
          <HelpLink className="hover:text-paper hover:underline">Feedback &amp; bugs</HelpLink>
          {!contestLockdown && !isContestLockedForUser && (
            <>
              <span aria-hidden>·</span>
              <TourFooterButton />
              <span aria-hidden>·</span>
              <CatFooterButton />
            </>
          )}
        </p>
      </footer>
      <div data-print-hide="true" className="print:hidden">
        {/* Phones: consistent 4 sections + MORE (hidden for contestants during contest lockdown). */}
        {!isContestLockedForUser && (
          <MobileTabs
            tabs={[
              { href: "/", label: "Home", icon: "⌂", match: ["/"] },
              { href: "/daily", label: "Practice", icon: "▶", match: section("practice"), dot: dailyDot },
              { href: "/training", label: "Learn", icon: "📚", match: section("learn"), dot: Boolean(coaching?.pending) },
              { href: "/contests", label: "Compete", icon: "⚔", match: section("compete"), dot: incoming > 0 || live.length > 0 },
            ]}
            moreDot={
              replies > 0 ||
              (featureNav.notifications !== false && unreadNotifications > 0) ||
              Boolean(staff?.items.some((i) => i.dot || i.badge))
            }
          />
        )}
        {!isContestLockedForUser && (
          <MoreSheet
            groups={groups}
            staff={staff}
            account={account}
            notificationsEnabled={Boolean(user && featureNav.notifications !== false)}
            unreadNotifications={unreadNotifications}
            theme={theme}
          />
        )}
        {!isContestLockedForUser && (
          <CommandPalette
            key={user?.id ?? "anon"}
            pages={searchEntries(viewer)}
            viewerScope={user?.id ?? "anon"}
            initialPrefs={user?.navPrefs ? sanitizeNavPrefs(user.navPrefs) : null}
          />
        )}
        {!contestLockdown && !isContestLockedForUser && <LookFx look={look.look} on={look.on} />}
        {!contestLockdown && !isContestLockedForUser && <IdleScreensaverProvider />}
        {/* December: gifts with the member's solved problems fall with the snowflakes (more solves, more gifts). */}
        {!contestLockdown && !isContestLockedForUser && member && (gifts || user?.isAdmin) && <FallingGifts on={look.on} />}
        {!contestLockdown && !isContestLockedForUser && <CatCompanions />}
        {!contestLockdown && !isContestLockedForUser && <PxlTour context={tourContext} />}
      </div>
    </>
  );

  const ssrFocusMode = Boolean(
    zenPractice &&
      !contestLockdown &&
      !isContestLockedForUser &&
      shouldPreApplyPracticeFocus({
        pathname: reqPathname,
        search: reqSearch,
        hasCfHandle: Boolean(member),
      }),
  );

  return (
    <html
      lang="en"
      data-theme={theme}
      data-look={look.on && !contestLockdown && !isContestLockedForUser ? look.look : undefined}
      data-focus-mode={ssrFocusMode ? "on" : undefined}
      className={`${pressStart.variable} ${vt323.variable} ${plexSans.variable} ${plexMono.variable} ${hand.variable} h-full`}
    >
      <body className="flex min-h-full flex-col overflow-x-clip font-sans antialiased">
        {/* Today's look: the checker colors and PXL's outfit (the effects come from <LookFx>). */}
        {!contestLockdown && !isContestLockedForUser && (
          <style>{`:root[data-look]{--look-check:${LOOKS[look.look].check[0]};--look-check-dark:${LOOKS[look.look].check[1]}}${outfitCss(look.look)}`}</style>
        )}
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-amber focus:p-2 focus:font-pixel focus:text-[10px]">
          Skip to content
        </a>
        <ExperimentProvider
          decisions={experiments.decisions}
          variants={experiments.variants}
          hasOverrides={experiments.hasOverrides}
        >
          <ArenaNavShell
            initialPathname={reqPathname}
            viewerScope={user?.id ?? "anon"}
            isSignedIn={Boolean(user)}
            initialPrefs={user?.navPrefs ? sanitizeNavPrefs(user.navPrefs) : null}
            layoutVariant={navLayoutVariant}
            mruVariant={navMruVariant}
            showFeedbackPrompt={showNavFeedback}
            dev={dev}
            isContestLockedForUser={isContestLockedForUser}
            contestLockdown={contestLockdown}
            hasLiveContest={live.length > 0}
            groups={groups}
            staff={staff}
            rightControls={rightControls}
            banners={banners}
            footerChrome={footerChrome}
          >
            <ArenaRouteMain initialPathname={reqPathname} hasMobileTabs={!isContestLockedForUser}>
              {isServerBlockedByIcpc && lockedContestSummary ? (
                <IcpcContestLockoutCard contest={lockedContestSummary} pathname={reqPathname} />
              ) : (
                <IcpcContestLockoutGuard contest={lockedContestSummary}>
                  <TourProvider context={tourContext}>{children}</TourProvider>
                </IcpcContestLockoutGuard>
              )}
            </ArenaRouteMain>
          </ArenaNavShell>
        </ExperimentProvider>
        <div data-focus-hide="true">
          <UndoToastHost />
        </div>
        {!contestLockdown && !isContestLockedForUser && <SolveCelebrationHost />}
        {posthog && (
          <PostHogAnalytics
            apiKey={posthog.apiKey}
            uiHost={posthog.hosts.uiHost}
            signedIn={Boolean(user)}
            viewer={
              user
                ? {
                    id: user.id,
                    kind: user.kind,
                    batch: user.batch ?? null,
                    isVerified: Boolean(member),
                    hasDiscord: Boolean(user.discordId),
                    cfRatingTier: ratingTier(user.cfRating),
                    roles: [
                      ...(member ? ["member"] : []),
                      ...(training?.head ? ["head_of_training"] : []),
                      ...((training?.trains.length ?? 0) > 0 ? ["trainer"] : []),
                      ...((coaching?.trainees.length ?? 0) > 0 ? ["coach"] : []),
                      ...(user.isCommittee ? ["committee"] : []),
                      ...(user.isDeveloper ? ["developer"] : []),
                      ...(user.isAdmin ? ["admin"] : []),
                    ],
                    verifiedAtMs: user.cfVerifiedAt ? user.cfVerifiedAt.getTime() : null,
                  }
                : null
            }
            bootstrappedFlags={experiments.posthogFlags}
            experimentSuperProperties={experiments.posthogSuperProperties}
            experimentExposures={experiments.exposures}
            disabled={
              isTest ||
              experiments.hasOverrides ||
              contestLockdown ||
              isContestLockedForUser ||
              ((process.env.NODE_ENV !== "production" || dev) && process.env.POSTHOG_ALLOW_DEV !== "1")
            }
          />
        )}
        <StaleActionGuard />
        {CF_BEACON_TOKEN && (
          <script
            defer
            nonce={nonce}
            src="https://static.cloudflareinsights.com/beacon.min.js"
            data-cf-beacon={JSON.stringify({ token: CF_BEACON_TOKEN })}
          />
        )}
      </body>
    </html>
  );
}
