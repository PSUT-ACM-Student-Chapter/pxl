import type { Metadata, Viewport } from "next";
import { Gochi_Hand, IBM_Plex_Mono, IBM_Plex_Sans, Press_Start_2P, VT323 } from "next/font/google";
import Link from "next/link";
import { Suspense } from "react";
import { sql } from "drizzle-orm";
import { dailySolves, db, duels, feedback, notifications } from "@/db";
import { Avatar } from "@/components/Avatar";
import { FallingGifts } from "@/components/FallingGifts";
import { HelpLink } from "@/components/HelpLink";
import { CommandPalette, SearchButton } from "@/components/nav/CommandPalette";
import { Dropdown } from "@/components/nav/Dropdown";
import { LoadingBar } from "@/components/nav/LoadingBar";
import { MobileTabs } from "@/components/nav/MobileTabs";
import { MoreSheet } from "@/components/nav/MoreSheet";
import { PxlTour } from "@/components/PxlTour";
import { LookFx } from "@/components/LookFx";
import { ThemeToggle } from "@/components/nav/ThemeToggle";
import { TestModeBanner } from "@/components/TestModeBanner";
import { getAnnouncement } from "@/lib/admin";
import { currentUser, DEVELOPER_SECTIONS, hasReturnSession } from "@/lib/auth";
import { serverNow } from "@/lib/clock";
import { dailyWindow } from "@/lib/scoring";
import { outfitCss } from "@/lib/look-fx";
import { LOOKS } from "@/lib/looks";
import { currentLook, currentTheme } from "@/lib/theme";
import { PENDING_MINUTES } from "@/lib/duels";
import { cachedLiveContests } from "@/lib/live";
import { recentTestReactions } from "@/lib/test-accounts";
import { trainingMenu } from "@/lib/tracks";
import { hiitSpotlight } from "@/lib/hiit";
import { giftSeason } from "@/lib/gifts";
import { coachingMenu } from "@/lib/coaching";
import { activeTournamentBanner } from "@/lib/tournaments";
import { accountItems, navGroups, searchEntries, type Viewer } from "@/lib/nav";
import { ADMIN_GROUPS } from "@/components/sections";
import "./globals.css";

const pressStart = Press_Start_2P({ weight: "400", subsets: ["latin"], variable: "--font-press-start" });
const vt323 = VT323({ weight: "400", subsets: ["latin"], variable: "--font-vt323" });
const plexSans = IBM_Plex_Sans({ weight: ["400", "500", "600", "700"], subsets: ["latin"], variable: "--font-plex-sans" });
const plexMono = IBM_Plex_Mono({ weight: ["400", "600"], subsets: ["latin"], variable: "--font-plex-mono" });
// Handwriting for December's gift boxes; not preloaded, so only gift-pile pages download it.
const hand = Gochi_Hand({ weight: "400", subsets: ["latin"], variable: "--font-hand", preload: false });

export const metadata: Metadata = {
  title: "PXL Arena · ACM PSUT",
  description: "Codeforces scoreboards and 1v1 duels for PSUT students, by the PSUT ACM Student Chapter.",
  appleWebApp: {
    capable: true,
    title: "PXL Arena",
    statusBarStyle: "black-translucent",
  },
};

export const viewport: Viewport = {
  themeColor: "#0b1f4b",
  viewportFit: "cover",
};

// The chapter's sibling sites (separate Next.js apps; Reviews stays strictly anonymous).
const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "https://psutacm.com/";
const REVIEWS_URL = process.env.NEXT_PUBLIC_REVIEWS_URL ?? "https://reviews.psutacm.com/";
const IDE_URL = process.env.NEXT_PUBLIC_IDE_URL?.trim() || "https://ide.psutacm.com";

/** One SQL round-trip for all per-user header badges (duels, help replies, notifications, daily dot). */
async function viewerHeaderCounts(userId: string, helpSeenAt: Date | null, hasHandle: boolean) {
  const today = dailyWindow().day;
  const seenIso = helpSeenAt ? helpSeenAt.toISOString() : null;
  const [row] = await db.execute<{
    incoming: number;
    replies: number;
    unread: number;
    daily: number;
  }>(sql`
    SELECT
      (SELECT count(*)::int FROM ${duels} WHERE ${duels.opponentId} = ${userId} AND ${duels.status} = 'pending' AND ${duels.createdAt} > now() - make_interval(mins => ${PENDING_MINUTES})) AS incoming,
      (SELECT count(*)::int FROM ${feedback} WHERE ${feedback.userId} = ${userId} AND ${feedback.reply} IS NOT NULL ${seenIso ? sql`AND ${feedback.updatedAt} > ${seenIso}::timestamptz` : sql``}) AS replies,
      (SELECT count(*)::int FROM ${notifications} WHERE ${notifications.userId} = ${userId} AND ${notifications.readAt} IS NULL) AS unread,
      ${hasHandle ? sql`(SELECT count(*)::int FROM ${dailySolves} WHERE ${dailySolves.userId} = ${userId} AND ${dailySolves.day} = ${today})` : sql`1`} AS daily
  `);
  return row ?? { incoming: 0, replies: 0, unread: 0, daily: 1 };
}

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
  const [theme, look, counts, live, announcement, tournamentBanner, training, coaching, hiit, nowMs, returnCookie, reactions] = await Promise.all([
    currentTheme(),
    currentLook(),
    user ? viewerHeaderCounts(user.id, user.helpSeenAt, Boolean(member)) : { incoming: 0, replies: 0, unread: 0, daily: 1 },
    cachedLiveContests(),
    getAnnouncement(),
    activeTournamentBanner().catch(() => null),
    user ? trainingMenu(user.id) : null,
    user ? coachingMenu(user.id) : null,
    hiitSpotlight(user?.id),
    isTest ? serverNow() : 0,
    isTest ? hasReturnSession() : false,
    isTest && user ? recentTestReactions(user.testGroupId ?? user.id, 30) : [],
  ]);
  const { incoming, replies, unread: unreadNotifications, daily: dailyDone } = counts;
  const dailyDot = dailyDone === 0;
  const hiitDot = Boolean(hiit && hiit.dayNumber > 0 && !hiit.solvedToday);

  // The top bar's sections, the account menu and the search list, all from lib/nav.ts.
  const gifts = giftSeason();
  const viewer: Viewer = {
    signedIn: Boolean(user),
    handle: member?.cfHandle ?? null,
    adminSections: user?.isAdmin ? ADMIN_GROUPS.flatMap((g) => g.items.map((s) => s.id)) : user?.isDeveloper ? DEVELOPER_SECTIONS : [],
    adminLabel: user?.isAdmin ? "committee tools" : user?.isDeveloper ? "developer tools" : null,
    training,
    // Managers: admins and the head of training (isManager), known from trainingMenu without asking again.
    coaching: { hasCoach: false, trainees: [], ...coaching, manager: Boolean(user?.isAdmin || training?.head) },
    formsManager: Boolean(user?.isAdmin || user?.isCommittee || training?.head),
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
  const groups = navGroups(viewer);
  const account = accountItems(viewer);
  const section = (label: string) => groups.find((g) => g.label === label)?.match ?? [];

  // One contextual banner at a time (highest priority wins) so banners never stack 3–4 deep.
  const topBanner: { label: string; tone: string; icon: string; text: string; href?: string; cta?: string; external?: boolean } | null =
    member && member.batch == null
      ? { label: "Pick your batch", tone: "bg-amber", icon: "📌", text: "Pick your batch to join your batch's scoreboard.", href: "/me#batch", cta: "PICK MY BATCH ▶" }
      : live.length > 0
        ? { label: "Live contest", tone: "bg-crt text-phosphor", icon: "●", text: `LIVE NOW: ${live.map((c) => c.name).join(" + ")}`, href: "/live", cta: "WATCH LIVE ▶" }
        : tournamentBanner
          ? { label: "Tournament announcement", tone: TOURNAMENT_TONE[tournamentBanner.tone] ?? "bg-amber", icon: tournamentBanner.icon, text: tournamentBanner.text, href: tournamentBanner.href, cta: tournamentBanner.cta }
          : announcement
            ? { label: "Announcement", tone: ANNOUNCEMENT_TONE[announcement.tone] ?? "bg-sky", icon: "📣", text: announcement.text, href: announcement.link ?? undefined, cta: announcement.link ? "OPEN ↗" : undefined, external: Boolean(announcement.link) }
            : null;

  return (
    <html
      lang="en"
      data-theme={theme}
      data-look={look.on ? look.look : undefined}
      className={`${pressStart.variable} ${vt323.variable} ${plexSans.variable} ${plexMono.variable} ${hand.variable} h-full`}
    >
      <body className="flex min-h-full flex-col overflow-x-clip pb-[calc(4rem+env(safe-area-inset-bottom))] font-sans antialiased md:pb-0">
        {/* Today's look: the checker colors and PXL's outfit (the effects come from <LookFx>). */}
        <style>{`:root[data-look]{--look-check:${LOOKS[look.look].check[0]};--look-check-dark:${LOOKS[look.look].check[1]}}${outfitCss(look.look)}`}</style>
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-amber focus:p-2 focus:font-pixel focus:text-[10px]">
          Skip to content
        </a>
        <header className="site-header sticky top-0 z-30 border-b-[3px] border-line bg-navy pt-[env(safe-area-inset-top)] text-paper">
          <div className="mx-auto flex max-w-7xl items-center gap-x-3 px-3 py-2 sm:gap-x-5 sm:px-4 sm:py-2.5 lg:gap-x-7">
            <Link href="/" className="flex shrink-0 items-center gap-2.5" aria-label="PXL Arena home">
              <span className="grid h-8 w-8 rotate-45 place-items-center border-2 border-line bg-acm">
                <span className="font-pixel -rotate-45 text-[7px] text-white">acm</span>
              </span>
              <span className="font-pixel text-[10px] leading-relaxed sm:hidden">
                <span className="text-phosphor">ARENA</span>
              </span>
              <span className="font-pixel hidden text-[10px] leading-relaxed sm:inline">
                PSUT ACM <span className="text-phosphor">{"// ARENA"}</span>
              </span>
            </Link>
            {/* Medium screens (768–1023px): single compact menu; laptops & desktops (1024px+): 4 clean sections. */}
            <nav aria-label="Site" className="hidden font-term text-xl md:block lg:hidden">
              <Dropdown
                label="☰ menu"
                tour="menu"
                items={[
                  ...groups.flatMap((g) => g.items.map((i) => ({ ...i, hint: `${g.label} · ${i.hint ?? ""}` }))),
                  { href: "#tour", label: "Tour with PXL", hint: "lost? a quick walk around the Arena", event: "pxl:tour" },
                ]}
              />
            </nav>
            <nav aria-label="Site" data-tour="nav" className="hidden items-center gap-x-5 font-term text-xl lg:flex xl:gap-x-7">
              {groups.map((g) => (
                <Dropdown key={g.label} label={`${g.icon} ${g.label}`} items={g.items} match={g.match} tour={`nav-${g.label}`} />
              ))}
            </nav>
            <div className="ml-auto flex shrink-0 items-center gap-2.5 font-term text-xl sm:gap-3">
              <SearchButton />
              {!user && <ThemeToggle initial={theme} />}
              {user && (
                <Link
                  href="/notifications"
                  aria-label={unreadNotifications > 0 ? `Notifications (${unreadNotifications} unread)` : "Notifications"}
                  title="Notifications"
                  className="nav-link relative border-b-[3px] border-transparent pb-0.5 hover:text-phosphor"
                >
                  <span aria-hidden>🔔</span>
                  {unreadNotifications > 0 && (
                    <span className="absolute -top-1.5 -right-2 min-w-4 border border-line bg-signal px-1 text-center font-sans text-[10px] leading-tight font-bold text-white">
                      {unreadNotifications > 99 ? "99+" : unreadNotifications}
                    </span>
                  )}
                </Link>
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
                      <span className="hidden max-w-32 truncate sm:inline">
                        {member?.cfHandle ?? "link handle"}
                      </span>
                      <span className="sr-only">: your account menu</span>
                    </span>
                  }
                  footer={
                    <div className="border-t-2 border-ink/15">
                      <ThemeToggle initial={theme} variant="menu" />
                      <form key="logout" action="/auth/logout" method="post" className="border-t border-ink/10 px-3 py-2">
                        <button className="font-sans text-sm font-semibold text-signal hover:underline">Log out</button>
                      </form>
                    </div>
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
        {topBanner && (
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
        )}
        <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-3 py-4 sm:px-4 sm:py-7">
          {children}
        </main>
        <footer className="site-footer border-t-2 border-line bg-console px-4 py-3.5 text-center text-xs text-paper/75">
          <p className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
            <a href={SITE_URL} rel="noreferrer noopener" className="hover:text-paper hover:underline">
              psutacm.com ↗
            </a>
            <span aria-hidden>·</span>
            <span className="font-semibold text-paper">Arena</span>
            <span aria-hidden>·</span>
            <a href={IDE_URL} rel="noreferrer noopener" className="hover:text-paper hover:underline">
              PXL IDE ↗
            </a>
            <span aria-hidden>·</span>
            <a href={REVIEWS_URL} rel="noreferrer noopener" className="hover:text-paper hover:underline">
              Reviews ↗
            </a>
            <span aria-hidden>·</span>
            <Link href="/privacy" className="hover:text-paper hover:underline">
              Privacy
            </Link>
            <span aria-hidden>·</span>
            <HelpLink className="hover:text-paper hover:underline">Feedback &amp; bugs</HelpLink>
          </p>
        </footer>
        {/* Phones: consistent 4 sections + MORE (every page, in <MoreSheet>). */}
        <MobileTabs
          tabs={[
            { href: "/", label: "Home", icon: "⌂", match: ["/"] },
            { href: "/daily", label: "Practice", icon: "▶", match: section("practice"), dot: dailyDot },
            { href: "/training", label: "Learn", icon: "📚", match: section("learn") },
            { href: "/contests", label: "Compete", icon: "⚔", match: section("compete"), dot: incoming > 0 || live.length > 0 },
          ]}
          moreDot={replies > 0 || unreadNotifications > 0}
        />
        <MoreSheet groups={groups} account={account} theme={theme} />
        <CommandPalette pages={searchEntries(viewer)} />
        <LookFx look={look.look} on={look.on} />
        {/* December: gifts with the member's solved problems fall with the snowflakes (more solves, more gifts). */}
        {member && (gifts || user?.isAdmin) && <FallingGifts on={look.on} />}
        <PxlTour member={Boolean(member)} profile={member ? `/u/${encodeURIComponent(member.cfHandle)}` : null} />
      </body>
    </html>
  );
}
