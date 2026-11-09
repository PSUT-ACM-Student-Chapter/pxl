import type { Metadata } from "next";
import { Gochi_Hand, IBM_Plex_Mono, Press_Start_2P, VT323 } from "next/font/google";
import Link from "next/link";
import { and, eq, sql } from "drizzle-orm";
import { db, duels } from "@/db";
import { Avatar } from "@/components/Avatar";
import { FallingGifts } from "@/components/FallingGifts";
import { HelpLink } from "@/components/HelpLink";
import { CommandPalette, SearchButton } from "@/components/nav/CommandPalette";
import { Dropdown, type NavItem } from "@/components/nav/Dropdown";
import { MobileTabs } from "@/components/nav/MobileTabs";
import { PxlTour } from "@/components/PxlTour";
import { LookFx } from "@/components/LookFx";
import { ThemeToggle } from "@/components/nav/ThemeToggle";
import { getAnnouncement } from "@/lib/admin";
import { currentUser } from "@/lib/auth";
import { dailySolvedToday } from "@/lib/daily";
import { outfitCss } from "@/lib/look-fx";
import { LOOKS } from "@/lib/looks";
import { currentLook, currentTheme } from "@/lib/theme";
import { PENDING_MINUTES } from "@/lib/duels";
import { unseenReplies } from "@/lib/feedback";
import { cachedLiveContests } from "@/lib/live";
import { allTimeGp } from "@/lib/quests";
import { trainingMenu } from "@/lib/tracks";
import { giftSeason } from "@/lib/gifts";
import "./globals.css";

const pressStart = Press_Start_2P({ weight: "400", subsets: ["latin"], variable: "--font-press-start" });
const vt323 = VT323({ weight: "400", subsets: ["latin"], variable: "--font-vt323" });
const plexMono = IBM_Plex_Mono({ weight: ["400", "600"], subsets: ["latin"], variable: "--font-plex-mono" });
// Handwriting for December's gift boxes; not preloaded, so only gift-pile pages download it.
const hand = Gochi_Hand({ weight: "400", subsets: ["latin"], variable: "--font-hand", preload: false });

export const metadata: Metadata = {
  title: "PXL Arena · ACM PSUT",
  description: "Codeforces scoreboards and 1v1 duels for PSUT students, by the PSUT ACM Student Chapter.",
};

// The anonymous lecture-review app, same chapter, deliberately separate (see README "Privacy rules").
const REVIEWS_URL = process.env.NEXT_PUBLIC_REVIEWS_URL ?? "https://reviews.psutacm.com/";

async function incomingChallenges(userId: string) {
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(duels)
    .where(
      and(
        eq(duels.opponentId, userId),
        eq(duels.status, "pending"),
        sql`${duels.createdAt} > now() - make_interval(mins => ${PENDING_MINUTES})`,
      ),
    );
  return n;
}

const ANNOUNCEMENT_TONE: Record<string, string> = { info: "bg-sky", celebrate: "bg-phosphor", warning: "bg-amber" };

/** Every page the command palette can jump to. */
const PAGES = [
  { href: "/", label: "Home", hint: "today in the arena" },
  { href: "/gitgud", label: "Git gud", hint: "roll a gitgud, earn GP" },
  { href: "/daily", label: "Daily Gud", hint: "today's four problems and every past round" },
  { href: "/training", label: "Training", hint: "lectures, slides and problems for each level" },
  { href: "/duels", label: "Duels", hint: "challenge someone 1v1" },
  { href: "/minidiv", label: "Mini Div", hint: "small contests between members" },
  { href: "/live", label: "Live", hint: "watch a Codeforces round with PSUT" },
  { href: "/contests", label: "Contests", hint: "upcoming Codeforces and AtCoder rounds" },
  { href: "/wrapup", label: "Weekly results (wrap-up)", hint: "every week's headlines" },
  { href: "/ratings", label: "Round results (rating changes)", hint: "who gained, lost and ranked up in each round" },
  { href: "/leaderboard", label: "Scoreboards", hint: "GP, rating, streaks, duels" },
  { href: "/u", label: "Find a player", hint: "search members by Codeforces handle, name or Discord" },
  { href: "/stalk", label: "Solved lists (stalk)", hint: "what anyone has solved" },
  { href: "/ide", label: "PXL IDE", hint: "write, run and test code" },
  { href: "/me", label: "Settings", hint: "handle, batch, privacy, API key" },
  { href: "/help", label: "Help", hint: "suggest an add-on or report a bug" },
  { href: "#tour", label: "Tour with PXL", hint: "lost? a one-minute walk around the Arena" },
  { href: "/privacy", label: "Privacy", hint: "what the Arena stores" },
];

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const user = await currentUser();
  const member = user?.cfHandle ? { ...user, cfHandle: user.cfHandle } : null;
  const [theme, look, incoming, live, announcement, gp, replies, dailyDone, training] = await Promise.all([
    currentTheme(),
    currentLook(),
    user ? incomingChallenges(user.id) : 0,
    cachedLiveContests(),
    getAnnouncement(),
    member ? allTimeGp(member.id) : null,
    user ? unseenReplies(user.id, user.helpSeenAt) : 0,
    member ? dailySolvedToday(member.id) : 1,
    user ? trainingMenu(user.id) : null,
  ]);
  const dailyDot = dailyDone === 0;

  // The top bar: four groups named after what you came to do, then search,
  // colors, help and you. Each item says in plain words what it is, so the
  // club's names (gitgud, Daily Gud, Mini Div…) never need explaining first.
  const groups: { label: string; icon: string; items: NavItem[] }[] = [
    {
      label: "practice",
      icon: "▶",
      items: [
        { href: "/daily", label: "Daily Gud", hint: dailyDot ? "today's 4 problems are waiting" : "4 problems a day, the same for everyone", dot: dailyDot },
        { href: "/gitgud", label: "Gitgud", hint: "a problem picked for you; also Gimme, Upsolve and the TLE sheet" },
        { href: "/ide", label: "PXL IDE", hint: "write, run and test your code" },
        // December's gift pile: in the menu for all of December and its last few days before (a countdown).
        ...(member && giftSeason().show ? [{ href: "/gifts", label: "🎁 Gift pile", hint: giftSeason().open ? "every problem you solve this month is a gift" : `opens December 1st (${giftSeason().daysLeft} day${giftSeason().daysLeft === 1 ? "" : "s"} to go)` }] : []),
      ],
    },
    {
      label: "learn",
      icon: "📚",
      items: [
        // Your own tracks and panels this semester first, then everything.
        ...(training?.studies ?? []).map((t) => ({ href: `/training/${t.slug}`, label: `My track: ${t.name}`, hint: training!.semester })),
        ...(training?.trains ?? []).map((t) => ({ href: `/training/${t.slug}/manage`, label: `Trainer panel: ${t.name}`, hint: "post lectures, manage students" })),
        ...(training?.head ? [{ href: "/training/announce", label: "Site announcement", hint: "head of training: a banner on every page" }] : []),
        { href: "/training", label: "Training tracks", hint: "lectures, slides and problems for every level" },
        ...(member ? [{ href: `/u/${encodeURIComponent(member.cfHandle)}?tab=progress`, label: "My progress", hint: "am I ready for harder problems? my weak topics", match: "never" as const }] : []),
        { href: REVIEWS_URL, label: "Review a lecture ↗", hint: "anonymous feedback for trainers", external: true },
      ],
    },
    {
      label: "compete",
      icon: "⚔",
      items: [
        { href: "/contests", label: "Contests", hint: "upcoming Codeforces, AtCoder and Mini Div rounds" },
        { href: "/live", label: live.length ? "● Live now" : "Live", hint: live.length ? live.map((c) => c.name).join(" + ") : "follow PSUT during a Codeforces round", dot: live.length > 0 },
        { href: "/duels", label: "Duels", hint: "race a friend on the same problem", badge: incoming },
        { href: "/minidiv", label: "Mini Div", hint: "a mini contest with friends: join or host" },
      ],
    },
    {
      label: "community",
      icon: "▤",
      items: [
        { href: "/leaderboard", label: "Scoreboards", hint: "points, rating, streaks, duels" },
        { href: "/wrapup", label: "Weekly results", hint: "each week's top players and headlines" },
        { href: "/ratings", label: "Round results", hint: "who gained and ranked up in each round" },
        { href: "/u", label: "Find a player", hint: "by Codeforces handle, name or Discord", match: "exact" },
        { href: "/stalk", label: "Solved lists", hint: "what anyone has solved, by rating and topic" },
      ],
    },
  ];
  const account: NavItem[] = user
    ? [
        ...(member ? [{ href: `/u/${member.cfHandle}`, label: "Your profile", hint: member.cfHandle }] : [{ href: "/me", label: "Link your handle", hint: "to get on the scoreboards" }]),
        { href: "/me", label: "Settings", hint: "batch, privacy, API key" },
        { href: "/help", label: "Help", hint: replies ? "the committee replied" : "ideas and bug reports", badge: replies },
        { href: "#tour", label: "Tour with PXL", hint: "lost? a quick walk around the Arena", event: "pxl:tour" },
        ...(user.isAdmin ? [{ href: "/admin", label: "Admin panel", hint: "committee tools" }] : []),
      ]
    : [];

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
        <header className="site-header sticky top-0 z-30 border-b-[3px] border-line bg-navy text-paper">
          {/* A little wider than the page: logo, then the four menus with room between them, you at the right. */}
          <div className="mx-auto flex max-w-7xl items-center gap-x-5 gap-y-2 px-4 py-2.5 xl:gap-x-8">
            <Link href="/" className="flex shrink-0 items-center gap-3" aria-label="PXL Arena home">
              <span className="grid h-9 w-9 rotate-45 place-items-center border-[3px] border-line bg-acm">
                <span className="font-pixel -rotate-45 text-[8px] text-white">acm</span>
              </span>
              <span className="font-pixel hidden text-[10px] leading-relaxed sm:inline sm:text-xs">
                PSUT ACM <span className="text-phosphor">{"// ARENA"}</span>
              </span>
            </Link>
            {/* Below 1280px: every page in one menu (on phones the bottom tabs cover the main ones). */}
            <nav aria-label="Site" className="font-term text-xl xl:hidden">
              <Dropdown
                label="☰ menu"
                tour="menu"
                items={[
                  ...groups.flatMap((g) => g.items.map((i) => ({ ...i, hint: `${g.label} · ${i.hint ?? ""}` }))),
                  { href: "#tour", label: "Tour with PXL", hint: "lost? a quick walk around the Arena", event: "pxl:tour" },
                ]}
              />
            </nav>
            <nav aria-label="Site" className="hidden items-center gap-x-6 font-term text-xl xl:flex">
              {groups.map((g) => (
                <Dropdown key={g.label} label={`${g.icon} ${g.label}`} items={g.items} tour={g.label} />
              ))}
              {live.length > 0 && (
                <Link href="/live" className="hidden border-2 border-signal px-2 font-term text-lg text-signal lg:inline">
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
              {user ? (
                <Dropdown
                  tour="account"
                  label="Your account"
                  align="right"
                  items={account}
                  trigger={
                    <span className="flex items-center gap-2 text-glow">
                      {member && <Avatar seed={member.cfHandle} size={26} />}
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
        </header>
        <div className="checker" aria-hidden />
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
          {children}
        </main>
        <footer className="site-footer border-t-[3px] border-line bg-console px-4 py-4 text-center font-term text-lg text-phosphor">
          <p>
            PSUT ACM apps: <span className="text-paper">ARENA</span> ·{" "}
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
            <HelpLink className="underline hover:text-paper">suggest an add-on / report a bug</HelpLink>
          </p>
        </footer>
        <MobileTabs
          tabs={[
            { href: "/", label: "Home", icon: "⌂", match: ["/"] },
            { href: "/daily", label: "Practice", icon: "▶", match: ["/daily", "/gitgud", "/ide", "/gifts"], dot: dailyDot },
            { href: "/training", label: "Learn", icon: "📚", match: ["/training"] },
            { href: "/contests", label: "Compete", icon: "⚔", match: ["/contests", "/live", "/duels", "/minidiv"], dot: incoming > 0 },
            { href: "/leaderboard", label: "Ranks", icon: "▤", match: ["/leaderboard", "/wrapup", "/ratings", "/stalk"] },
            { href: member ? `/u/${member.cfHandle}` : user ? "/me" : "/login", label: user ? "Me" : "Login", icon: "☺", match: ["/u", "/me", "/help"], dot: replies > 0 },
          ]}
        />
        <CommandPalette pages={PAGES} />
        <LookFx look={look.look} on={look.on} />
        {/* December: gifts with the member's solved problems fall with the snowflakes (more solves, more gifts). */}
        {member && <FallingGifts on={look.on} />}
        <PxlTour member={Boolean(member)} profile={member ? `/u/${encodeURIComponent(member.cfHandle)}` : null} />
      </body>
    </html>
  );
}
