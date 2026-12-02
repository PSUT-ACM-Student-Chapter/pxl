import type { Metadata } from "next";
import { Gochi_Hand, IBM_Plex_Mono, Press_Start_2P, VT323 } from "next/font/google";
import Link from "next/link";
import { Suspense } from "react";
import { sql } from "drizzle-orm";
import { dailySolves, db, duels, feedback, notifications, quests } from "@/db";
import { Avatar } from "@/components/Avatar";
import { FallingGifts } from "@/components/FallingGifts";
import { HelpLink } from "@/components/HelpLink";
import { CommandPalette, SearchButton } from "@/components/nav/CommandPalette";
import { Dropdown } from "@/components/nav/Dropdown";
import { LoadingBar } from "@/components/nav/LoadingBar";
import { MobileTabs } from "@/components/nav/MobileTabs";
import { MoreSheet } from "@/components/nav/MoreSheet";
import { PxlTour, TourFooterButton, TourProvider } from "@/components/PxlTour";
import { LookFx } from "@/components/LookFx";
import { ThemeToggle } from "@/components/nav/ThemeToggle";
import { TestModeBanner } from "@/components/TestModeBanner";
import { getAnnouncement } from "@/lib/admin";
import { currentUser, hasReturnSession } from "@/lib/auth";
import { adminPanelLabel, allowedAdminSections, ARENA_FEATURE_KEYS, currentPolicy } from "@/lib/policy";
import type { ArenaFeatureKey } from "@/lib/policy-catalog";
import { serverNow } from "@/lib/clock";
import { outfitCss } from "@/lib/look-fx";
import { LOOKS } from "@/lib/looks";
import { currentLook, currentTheme } from "@/lib/theme";
import { PENDING_MINUTES } from "@/lib/duels";
import { cachedLiveContests } from "@/lib/live";
import { dailyWindow } from "@/lib/scoring";
import { recentTestReactions } from "@/lib/test-accounts";
import { trainingMenu } from "@/lib/tracks";
import { hiitSpotlight } from "@/lib/hiit";
import { giftSeason } from "@/lib/gifts";
import { coachingMenu } from "@/lib/coaching";
import { discordOAuthConfigured } from "@/lib/discord-oauth";
import { getNotifyConfig, listNotifications } from "@/lib/notify";
import { NotificationBell } from "@/components/nav/NotificationBell";
import { activeTournamentBanner, getTournamentCreatorRoles } from "@/lib/tournaments";
import { isDevSite } from "@/lib/env";
import { accountItems, navGroups, searchEntries, type Viewer } from "@/lib/nav";
import type { TourContext } from "@/lib/tours";
import { activeContestCount, findActiveContestForUser } from "@/lib/ide-contest";
import "./globals.css";

const pressStart = Press_Start_2P({ weight: "400", subsets: ["latin"], variable: "--font-press-start" });
const vt323 = VT323({ weight: "400", subsets: ["latin"], variable: "--font-vt323" });
const plexMono = IBM_Plex_Mono({ weight: ["400", "600"], subsets: ["latin"], variable: "--font-plex-mono" });
// Handwriting for December's gift boxes; not preloaded, so only gift-pile pages download it.
const hand = Gochi_Hand({ weight: "400", subsets: ["latin"], variable: "--font-hand", preload: false });

export function generateMetadata(): Metadata {
  const dev = isDevSite();
  return {
    title: dev
      ? { default: "[DEV] PXL Arena · ACM PSUT", template: "[DEV] %s" }
      : { default: "PXL Arena · ACM PSUT", template: "%s" },
    description: "Codeforces scoreboards and 1v1 duels for PSUT students, by the PSUT ACM Student Chapter.",
    icons: {
      icon: [{ url: dev ? "/icon.svg?env=dev" : "/icon.svg", type: "image/svg+xml" }],
    },
  };
}

// The anonymous lecture-review app, same chapter, deliberately separate (see README "Privacy rules").
const REVIEWS_URL = process.env.NEXT_PUBLIC_REVIEWS_URL ?? "https://reviews.psutacm.com/";
const IDE_URL = process.env.NEXT_PUBLIC_IDE_URL?.trim() || "https://ide.psutacm.com";

/** Fetch all per-user header badge counts in one SQL round trip instead of five. */
async function navCounts(userId: string, helpSeenAt: Date | null, isMember: boolean) {
  const todayDay = dailyWindow().day;
  const [row] = await db.execute<{
    incoming: number;
    gp: number | null;
    replies: number;
    daily_done: number;
    unread_notifications: number;
  }>(sql`
    select
      (select count(*)::int from ${duels}
        where ${duels.opponentId} = ${userId}
          and ${duels.status} = 'pending'
          and ${duels.createdAt} > now() - make_interval(mins => ${PENDING_MINUTES})) as incoming,
      ${
        isMember
          ? sql`(select coalesce(sum(${quests.gp}), 0)::int from ${quests} where ${quests.userId} = ${userId} and ${quests.status} = 'solved')`
          : sql`null::int`
      } as gp,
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
          and ${notifications.readAt} is null) as unread_notifications
  `);
  return {
    incoming: row?.incoming ?? 0,
    gp: row?.gp ?? null,
    replies: row?.replies ?? 0,
    dailyDone: row?.daily_done ?? 1,
    unreadNotifications: row?.unread_notifications ?? 0,
  };
}

import { FormBanner } from "@/components/FormBanner";
import { activeFormBanner } from "@/lib/forms";

const ANNOUNCEMENT_TONE: Record<string, string> = { info: "bg-sky", celebrate: "bg-phosphor", warning: "bg-amber" };
const TOURNAMENT_TONE: Record<string, string> = {
  live: "bg-signal text-white",
  open: "bg-amber",
  champion: "bg-phosphor",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const user = await currentUser();
  const member = user?.cfHandle ? { ...user, cfHandle: user.cfHandle } : null;
  const isTest = Boolean(user?.testExpiresAt);
  const discordOAuthReady = discordOAuthConfigured();
  const [policy, theme, look, counts, live, announcement, tournamentBanner, formBanner, training, coaching, hiit, notifyGlobal, tournamentRoles, recentNotifications, nowMs, returnCookie, reactions, activeContestModes, studentContest] = await Promise.all([
    currentPolicy(),
    currentTheme(),
    currentLook(),
    user ? navCounts(user.id, user.helpSeenAt, Boolean(member)) : { incoming: 0, gp: null, replies: 0, dailyDone: 1, unreadNotifications: 0 },
    cachedLiveContests(),
    getAnnouncement(),
    activeTournamentBanner().catch(() => null),
    activeFormBanner(user ? { id: user.id, email: user.email } : null).catch(() => null),
    user ? trainingMenu(user.id) : null,
    user ? coachingMenu(user.id) : null,
    hiitSpotlight(user?.id),
    member && !user?.discordId && !discordOAuthReady ? getNotifyConfig().catch(() => null) : null,
    user && !user.isAdmin ? getTournamentCreatorRoles().catch(() => [] as string[]) : ([] as string[]),
    user ? listNotifications(user.id, { limit: 5 }) : [],
    isTest ? serverNow() : 0,
    isTest ? hasReturnSession() : false,
    isTest && user ? recentTestReactions(user.testGroupId ?? user.id, 30) : [],
    user ? activeContestCount().catch(() => 0) : 0,
    user ? findActiveContestForUser(user.id).catch(() => null) : null,
  ]);
  const { incoming, gp, replies, dailyDone, unreadNotifications } = counts;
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
    adminLabel: adminPanelLabel(policy),
    features: featureNav,
    training,
    coaching: { hasCoach: false, trainees: [], ...coaching, manager: policy.can("coaching.manage") },
    formsManager: policy.can("forms.manage"),
    contestModeManager,
    activeContestModes: contestModeManager ? activeContestModes : 0,
    gifts,
    live: live.map((c) => c.name),
    incoming,
    replies,
    unreadNotifications,
    dailyDot,
    hiit: hiit
      ? {
          name: hiit.name,
          dayNumber: hiit.dayNumber,
          title: hiit.title,
          startsOn: hiit.startsOn,
          dot: hiitDot,
        }
      : null,
    reviewsUrl: REVIEWS_URL,
    ideUrl: IDE_URL,
  };
  const discordInviteUrl = member && !user?.discordId ? (notifyGlobal?.discordInviteUrl ?? null) : null;
  const bellDiscordHref = discordOAuthReady ? "/auth/discord?src=bell" : (discordInviteUrl ?? "/me?src=bell#discord");
  const bellDiscordExternal = !discordOAuthReady && Boolean(discordInviteUrl);
  const tourContext: TourContext = {
    signedIn: Boolean(user),
    member: Boolean(member),
    profile: member ? `/u/${encodeURIComponent(member.cfHandle)}` : null,
    isAdmin: Boolean(user?.isAdmin),
    isDeveloper: Boolean(user?.isDeveloper),
    isHeadOfTraining: Boolean(training?.head),
    trainerTracks: training?.trains ?? [],
    hiitManager: Boolean(user?.isAdmin || isTrainerOrHead),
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
  const groups = navGroups(viewer);
  const account = accountItems(viewer);
  const section = (label: string) => groups.find((g) => g.label === label)?.match ?? [];
  const dev = isDevSite();

  return (
    <html
      lang="en"
      data-theme={theme}
      data-look={look.on ? look.look : undefined}
      className={`${pressStart.variable} ${vt323.variable} ${plexMono.variable} ${hand.variable} h-full`}
    >
      <body className="flex min-h-full flex-col pb-14 font-sans antialiased md:pb-0">
        {/* Today's look: the checker colors and PXL's outfit (the effects come from <LookFx>). */}
        <style>{`:root[data-look]{--look-check:${LOOKS[look.look].check[0]};--look-check-dark:${LOOKS[look.look].check[1]}}${outfitCss(look.look)}`}</style>
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-amber focus:p-2 focus:font-pixel focus:text-[10px]">
          Skip to content
        </a>
        <header
          className={`site-header sticky top-0 z-30 border-b-[3px] border-line bg-navy text-paper${dev ? " border-t-4 border-t-amber" : ""}`}
        >
          {/* A little wider than the page: logo, then the five sections with room between them, you at the right. */}
          <div className="mx-auto flex max-w-7xl items-center gap-x-5 gap-y-2 px-4 py-2.5 xl:gap-x-8">
            <Link href="/" className="flex shrink-0 items-center gap-3" aria-label={dev ? "PXL Arena DEV home" : "PXL Arena home"}>
              <span
                className={`grid h-9 w-9 rotate-45 place-items-center border-[3px] ${dev ? "border-amber bg-white" : "border-line bg-acm"}`}
              >
                <span className={`font-pixel -rotate-45 text-[8px] ${dev ? "text-acm" : "text-white"}`}>acm</span>
              </span>
              <span className="font-pixel hidden text-[10px] leading-relaxed sm:inline sm:text-xs">
                PSUT ACM <span className={dev ? "text-amber" : "text-phosphor"}>{"// ARENA"}</span>
              </span>
              {dev && (
                <span className="border-2 border-console bg-amber px-1.5 py-0.5 font-pixel text-[9px] leading-none tracking-wider text-console">
                  DEV
                </span>
              )}
            </Link>
            {/* Tablets (768–1279px): every page in one menu. Phones have the bottom tabs and MORE instead. */}
            <nav aria-label="Site" className="hidden font-term text-xl md:block xl:hidden">
              <Dropdown
                label="☰ menu"
                tour="menu"
                items={[
                  ...groups.flatMap((g) => g.items.map((i) => ({ ...i, hint: `${g.label} · ${i.hint ?? ""}` }))),
                  { href: "#tour", label: "Tour with PXL", hint: "lost? a quick walk around the Arena", event: "pxl:tour" },
                ]}
              />
            </nav>
            <nav aria-label="Site" data-tour="nav" className="hidden items-center gap-x-4 font-term text-xl xl:flex 2xl:gap-x-6">
              {groups.map((g) => (
                <Dropdown key={g.label} label={`${g.icon} ${g.label}`} items={g.items} match={g.match} tour={`nav-${g.label}`} />
              ))}
              {live.length > 0 && (
                <Link href="/contests?tab=live" className="hidden border-2 border-signal px-2 font-term text-lg text-signal lg:inline">
                  <span className="blink">●</span> LIVE
                </Link>
              )}
            </nav>
            <div className="ml-auto flex shrink-0 items-center gap-2 font-term text-xl sm:gap-3">
              <SearchButton />
              <ThemeToggle initial={theme} />
              <HelpLink tour="help" className="nav-link relative hidden border-b-[3px] border-transparent pb-0.5 hover:text-phosphor sm:inline">
                help ?
                {replies > 0 && (
                  <span className="absolute -top-1 -right-2 h-2.5 w-2.5 border border-line bg-signal">
                    <span className="sr-only"> (a new reply)</span>
                  </span>
                )}
              </HelpLink>
              {user && (
                <NotificationBell
                  unread={unreadNotifications}
                  hasDiscord={Boolean(user.discordId)}
                  discordConnectHref={bellDiscordHref}
                  discordExternal={bellDiscordExternal}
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
              {user ? (
                <Dropdown
                  tour="account"
                  label="Your account"
                  align="right"
                  items={account}
                  trigger={
                    <span className="flex items-center gap-2 text-glow">
                      {member && <Avatar seed={member.cfHandle} size={26} equipped={member.equipped} />}
                      <span className="hidden sm:inline">
                        {member?.cfHandle ?? "link handle"}
                      </span>
                      {gp != null && (
                        <span className="hidden border border-current/50 px-1 font-sans text-xs 2xl:inline">
                          {gp} GP
                        </span>
                      )}
                      <span className="sr-only">
                        : your account menu
                      </span>
                    </span>
                  }
                  footer={
                    <form key="logout" action="/auth/logout" method="post" className="border-t-2 border-ink/15 px-3 py-2">
                      <button className="font-sans text-sm font-semibold text-signal hover:underline">Log out</button>
                    </form>
                  }
                />
              ) : (
                <Link href="/login" data-tour="account" className="nav-link border-b-[3px] border-transparent pb-0.5 text-glow hover:text-phosphor">
                  login ▶
                </Link>
              )}
            </div>
          </div>
          {/* useSearchParams needs a Suspense boundary, or every page renders on the client. */}
          <Suspense>
            <LoadingBar />
          </Suspense>
        </header>
        <div className="checker" aria-hidden />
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
        {studentContest && (
          <aside aria-label="Active IDE Contest Mode" className="announcement border-b-[3px] border-line bg-signal text-white">
            <p className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 font-term text-xl">
              <span className="inline-block h-2.5 w-2.5 animate-pulse rounded-full bg-white" aria-hidden />
              <span className="min-w-0 flex-1">
                IDE Contest Mode is active: <strong>{studentContest.title}</strong>
              </span>
              <a href="/api/ide/launch" target="_blank" rel="noopener noreferrer" className="chip">
                OPEN PXL IDE (VERIFIED) ↗
              </a>
            </p>
          </aside>
        )}
        {announcement && (
          // Set by admins in /admin → ANNOUNCEMENT.
          <aside aria-label="Announcement" className={`announcement border-b-[3px] border-line ${ANNOUNCEMENT_TONE[announcement.tone] ?? "bg-sky"}`}>
            <p className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 font-term text-xl">
              <span aria-hidden>📣</span>
              <span className="min-w-0 flex-1">{announcement.text}</span>
              {announcement.link && (
                <a href={announcement.link} rel="noopener noreferrer" className="chip">
                  OPEN ↗
                </a>
              )}
            </p>
          </aside>
        )}
        {tournamentBanner && (
          <aside
            aria-label="Tournament announcement"
            className={`announcement border-b-[3px] border-line ${TOURNAMENT_TONE[tournamentBanner.tone] ?? "bg-amber"}`}
          >
            <p className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 font-term text-xl">
              <span aria-hidden>{tournamentBanner.icon}</span>
              <span className="min-w-0 flex-1">{tournamentBanner.text}</span>
              <Link href={tournamentBanner.href} className="chip">
                {tournamentBanner.cta}
              </Link>
            </p>
          </aside>
        )}
        {formBanner && (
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
        )}
        {member && member.batch == null && (
          // Batch is required: until it's set, every page asks for it.
          <aside aria-label="Pick your batch" className="announcement border-b-[3px] border-line bg-amber">
            <p className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 font-term text-xl">
              <span aria-hidden>📌</span>
              <span className="min-w-0 flex-1">Pick your batch to join your batch&apos;s scoreboard.</span>
              <Link href="/me#batch" className="chip">
                PICK MY BATCH ▶
              </Link>
            </p>
          </aside>
        )}
        <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-4 py-8">
          <TourProvider context={tourContext}>{children}</TourProvider>
        </main>
        <footer className="site-footer border-t-[3px] border-line bg-console px-4 py-4 text-center font-term text-lg text-phosphor">
          <p>
            PSUT ACM apps: <span className={dev ? "text-amber" : "text-paper"}>{dev ? "ARENA DEV" : "ARENA"}</span> ·{" "}
            <a href={REVIEWS_URL} rel="noreferrer noopener" className="underline hover:text-paper">
              REVIEWS ↗
            </a>
          </p>
          <p>
            &gt; arena knows your handle. reviews doesn&apos;t know you exist. they don&apos;t talk.
            <span className="blink">_</span>{" "}
            <Link href="/privacy" className="underline hover:text-paper">
              privacy
            </Link>{" "}
            ·{" "}
            <HelpLink className="underline hover:text-paper">suggest an add-on / report a bug</HelpLink>{" "}
            · <TourFooterButton />
          </p>
        </footer>
        {/* Phones: four sections and MORE (every page, in <MoreSheet>); the tabs light up on the same paths as the top bar's sections. */}
        <MobileTabs
          tabs={[
            { href: "/", label: "Home", icon: "⌂", match: ["/"] },
            { href: "/daily", label: "Practice", icon: "▶", match: section("practice"), dot: dailyDot },
            user ? { href: "/coach", label: "Coach", icon: "🧑‍🏫", match: section("coach") } : { href: "/training", label: "Learn", icon: "📚", match: section("learn") },
            { href: "/contests", label: "Compete", icon: "⚔", match: section("compete"), dot: incoming > 0 || live.length > 0 },
          ]}
          moreDot={replies > 0 || unreadNotifications > 0}
        />
        <MoreSheet groups={groups} account={account} />
        <CommandPalette pages={searchEntries(viewer)} />
        <LookFx look={look.look} on={look.on} />
        {/* December: gifts with the member's solved problems fall with the snowflakes (more solves, more gifts). */}
        {member && (gifts || user?.isAdmin) && <FallingGifts on={look.on} />}
        <PxlTour context={tourContext} />
      </body>
    </html>
  );
}
