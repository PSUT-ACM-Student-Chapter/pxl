import type { Metadata } from "next";
import { IBM_Plex_Mono, Inter, Press_Start_2P, VT323 } from "next/font/google";
import Link from "next/link";
import { and, eq, sql } from "drizzle-orm";
import { db, duels } from "@/db";
import { Avatar } from "@/components/Avatar";
import { HelpLink } from "@/components/HelpLink";
import { CommandPalette, SearchButton } from "@/components/nav/CommandPalette";
import { DesignSwitcher } from "@/components/nav/DesignSwitcher";
import { Dropdown, type NavItem } from "@/components/nav/Dropdown";
import { MobileTabs } from "@/components/nav/MobileTabs";
import { ThemeToggle } from "@/components/nav/ThemeToggle";
import { getAnnouncement } from "@/lib/admin";
import { currentUser } from "@/lib/auth";
import { dailySolvedToday } from "@/lib/daily";
import { currentDesign, currentTheme, designPreview } from "@/lib/design";
import { PENDING_MINUTES } from "@/lib/duels";
import { unseenReplies } from "@/lib/feedback";
import { levelFor } from "@/lib/level";
import { cachedLiveContests } from "@/lib/live";
import { wallet } from "@/lib/store";
import "./globals.css";

const pressStart = Press_Start_2P({ weight: "400", subsets: ["latin"], variable: "--font-press-start" });
const vt323 = VT323({ weight: "400", subsets: ["latin"], variable: "--font-vt323" });
const plexMono = IBM_Plex_Mono({ weight: ["400", "600"], subsets: ["latin"], variable: "--font-plex-mono" });
// The clean-modern design's font; only downloaded when a page uses it.
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", preload: false });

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
  { href: "/daily", label: "Daily Gud", hint: "today's four problems and the calendar" },
  { href: "/duels", label: "Duels", hint: "challenge someone 1v1" },
  { href: "/minidiv", label: "Mini Div", hint: "small contests between members" },
  { href: "/gitgud?tab=training", label: "Training", hint: "timed practice runs" },
  { href: "/gitgud?tab=store", label: "Store", hint: "spend your GP on looks and perks" },
  { href: "/live", label: "Live", hint: "watch a Codeforces round with PSUT" },
  { href: "/contests", label: "Contests", hint: "upcoming Codeforces and AtCoder rounds" },
  { href: "/wrapup", label: "Weekly wrap-up", hint: "every week's headlines" },
  { href: "/leaderboard", label: "Scoreboards", hint: "GP, rating, streaks, duels" },
  { href: "/stalk", label: "Stalk", hint: "anyone's solved list" },
  { href: "/ide", label: "PXL IDE", hint: "write, run and test code" },
  { href: "/me", label: "Settings", hint: "handle, batch, privacy, API key" },
  { href: "/help", label: "Help", hint: "suggest an add-on or report a bug" },
  { href: "/privacy", label: "Privacy", hint: "what the Arena stores" },
];

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const user = await currentUser();
  const member = user?.cfHandle ? { ...user, cfHandle: user.cfHandle } : null;
  const [design, theme, incoming, live, announcement, purse, replies, dailyDone] = await Promise.all([
    currentDesign(),
    currentTheme(),
    user ? incomingChallenges(user.id) : 0,
    cachedLiveContests(),
    getAnnouncement(),
    member ? wallet(member.id) : null,
    user ? unseenReplies(user.id, user.helpSeenAt) : 0,
    member ? dailySolvedToday(member.id) : 1,
  ]);
  const dailyDot = dailyDone === 0;

  // The top bar: four groups, then search, colors, help and you.
  const groups: { label: string; items: NavItem[] }[] = [
    {
      label: "play",
      items: [
        { href: "/gitgud", label: "Git gud", hint: "roll a problem, earn GP" },
        { href: "/daily", label: "Daily Gud", hint: dailyDot ? "today's drop is waiting" : "four problems a day", dot: dailyDot },
        { href: "/duels", label: "Duels", hint: "1v1 with CPC scoring", badge: incoming },
        { href: "/minidiv", label: "Mini Div", hint: "small contests between members" },
      ],
    },
    {
      label: "compete",
      items: [
        { href: "/live", label: live.length ? "● Live now" : "Live", hint: live.length ? live.map((c) => c.name).join(" + ") : "watch a round with PSUT", dot: live.length > 0 },
        { href: "/contests", label: "Contests", hint: "upcoming rounds and calendars" },
        { href: "/wrapup", label: "Weekly wrap-up", hint: "every week's headlines" },
      ],
    },
    {
      label: "ranks",
      items: [
        { href: "/leaderboard", label: "Scoreboards", hint: "GP, rating, streaks, duels" },
        { href: "/stalk", label: "Stalk", hint: "anyone's solved list" },
      ],
    },
    {
      label: "code",
      items: [
        { href: "/ide", label: "PXL IDE", hint: "write, run and test code" },
        { href: REVIEWS_URL, label: "PXL Reviews ↗", hint: "anonymous lecture reviews", external: true },
      ],
    },
  ];
  const account: NavItem[] = user
    ? [
        ...(member ? [{ href: `/u/${member.cfHandle}`, label: "Your profile", hint: member.cfHandle }] : [{ href: "/me", label: "Link your handle", hint: "to get on the scoreboards" }]),
        ...(purse ? [{ href: "/gitgud?tab=store", label: "Store", hint: `${purse.balance} GP to spend` }] : []),
        { href: "/me", label: "Settings", hint: "batch, privacy, API key" },
        { href: "/help", label: "Help", hint: replies ? "the committee replied" : "ideas and bug reports", badge: replies },
        ...(user.isAdmin ? [{ href: "/admin", label: "Admin panel", hint: "committee tools" }] : []),
      ]
    : [];
  const lvl = purse ? levelFor(purse.earned) : null;

  return (
    <html
      lang="en"
      data-design={design}
      data-theme={theme}
      className={`${pressStart.variable} ${vt323.variable} ${plexMono.variable} ${inter.variable} h-full`}
    >
      <body className="flex min-h-full flex-col pb-14 font-sans antialiased md:pb-0">
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-amber focus:p-2 focus:font-pixel focus:text-[10px]">
          Skip to content
        </a>
        <header className="site-header sticky top-0 z-30 border-b-[3px] border-ink bg-navy text-paper">
          <div className="mx-auto flex max-w-6xl items-center gap-x-5 gap-y-2 px-4 py-2.5">
            <Link href="/" className="flex shrink-0 items-center gap-3" aria-label="PXL Arena home">
              <span className="grid h-9 w-9 rotate-45 place-items-center border-[3px] border-ink bg-acm">
                <span className="brand-pixel -rotate-45 text-[8px] text-white">acm</span>
              </span>
              <span className="brand-pixel hidden text-[10px] leading-relaxed sm:inline sm:text-xs">
                PSUT ACM <span className="text-phosphor">{"// ARENA"}</span>
              </span>
            </Link>
            {/* Phones: every page in one menu (the bottom tabs cover the main ones). */}
            <nav aria-label="Site" className="font-term text-xl md:hidden">
              <Dropdown label="☰ menu" items={groups.flatMap((g) => g.items.map((i) => ({ ...i, hint: `${g.label} · ${i.hint ?? ""}` })))} />
            </nav>
            <nav aria-label="Site" className="hidden items-center gap-x-5 font-term text-xl md:flex">
              {groups.map((g) => (
                <Dropdown key={g.label} label={g.label} items={g.items} />
              ))}
            </nav>
            {live.length > 0 && (
              <Link href="/live" className="hidden border-2 border-signal px-2 font-term text-lg text-signal lg:inline">
                <span className="blink">●</span> LIVE
              </Link>
            )}
            <div className="ml-auto flex items-center gap-2 font-term text-xl sm:gap-3">
              <SearchButton />
              <ThemeToggle initial={theme} />
              <HelpLink className="nav-link relative hidden border-b-[3px] border-transparent pb-0.5 hover:text-phosphor sm:inline">
                help ?
                {replies > 0 && (
                  <span className="absolute -top-1 -right-2 h-2.5 w-2.5 border border-ink bg-signal">
                    <span className="sr-only"> (a new reply)</span>
                  </span>
                )}
              </HelpLink>
              {user ? (
                <Dropdown
                  label="Your account"
                  align="right"
                  items={account}
                  trigger={
                    <span className="flex items-center gap-2 text-glow">
                      {member && <Avatar seed={member.cfHandle} size={26} equipped={member.equipped} />}
                      <span className="hidden sm:inline">{member?.cfHandle ?? "link handle"}</span>
                      {purse && <span className="hidden border border-current/50 px-1 font-sans text-xs lg:inline">{purse.balance} GP</span>}
                      <span className="sr-only">: your account menu</span>
                    </span>
                  }
                  footer={
                    <form action="/auth/logout" method="post" className="border-t-2 border-ink/15 px-3 py-2">
                      <button className="font-sans text-sm font-semibold text-signal hover:underline">Log out</button>
                    </form>
                  }
                />
              ) : (
                <Link href="/login" className="nav-link border-b-[3px] border-transparent pb-0.5 text-glow hover:text-phosphor">
                  login ▶
                </Link>
              )}
            </div>
          </div>
          {design === "b" && lvl && (
            // Arcade: your level and XP (all-time GP) under the top bar.
            <div className="border-t-2 border-ink/40 bg-console">
              <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-1.5">
                <span className="font-pixel text-[9px] text-amber">LV {lvl.level}</span>
                <span
                  className="relative h-3 flex-1 border-2 border-paper/60 bg-navy"
                  role="progressbar"
                  aria-label={`Level ${lvl.level}: ${lvl.into} of ${lvl.need} GP to level ${lvl.level + 1}`}
                  aria-valuemin={0}
                  aria-valuemax={lvl.need}
                  aria-valuenow={lvl.into}
                >
                  <span className="absolute inset-y-0 left-0 bg-phosphor" style={{ width: `${Math.round(lvl.progress * 100)}%` }} />
                </span>
                <span className="font-term text-base text-paper/80">
                  {lvl.into}/{lvl.need} XP
                </span>
              </div>
            </div>
          )}
        </header>
        <div className="checker" aria-hidden />
        {announcement && (
          // Set by admins in /admin → ANNOUNCEMENT.
          <aside aria-label="Announcement" className={`announcement border-b-[3px] border-ink ${ANNOUNCEMENT_TONE[announcement.tone] ?? "bg-sky"}`}>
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
        <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-4 py-8">
          {children}
        </main>
        <footer className="site-footer border-t-[3px] border-ink bg-console px-4 py-4 text-center font-term text-lg text-phosphor">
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
            { href: "/gitgud", label: "Play", icon: "▶", match: ["/gitgud", "/daily", "/duels", "/minidiv"], dot: dailyDot || incoming > 0 },
            { href: "/leaderboard", label: "Ranks", icon: "▤", match: ["/leaderboard", "/stalk", "/contests", "/live", "/wrapup"] },
            { href: "/ide", label: "Code", icon: "⌨", match: ["/ide"] },
            { href: member ? `/u/${member.cfHandle}` : user ? "/me" : "/login", label: user ? "Me" : "Login", icon: "☺", match: ["/u", "/me", "/help"], dot: replies > 0 },
          ]}
        />
        <CommandPalette pages={PAGES} />
        {designPreview() && <DesignSwitcher current={design} />}
      </body>
    </html>
  );
}
