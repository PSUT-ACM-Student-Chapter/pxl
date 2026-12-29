// PXL's modular product tours and contextual nudges, in one pure module so
// layout, PxlTour, Help and unit tests share the exact same definitions.

export type TourContext = {
  signedIn: boolean;
  member: boolean;
  /** The member's own profile path (`/u/<handle>`), or null if no handle linked. */
  profile: string | null;
  isAdmin: boolean;
  isDeveloper: boolean;
  isHeadOfTraining: boolean;
  trainerTracks: { slug: string; name: string }[];
  hiitManager: boolean;
  formsManager: boolean;
  contestModeManager: boolean;
  tournamentCreator: boolean;
  coachingManager: boolean;
  hasCoach: boolean;
  trainees: string[];
  hasDiscord: boolean;
  discordInviteUrl: string | null;
  discordOAuthReady?: boolean;
};

export type TourAudience = "everyone" | "member" | "trainer" | "manager" | "admin" | "dev";

export type TourStep = {
  section: string;
  title: string;
  text: string;
  /** Page to navigate to (supports `@profile`, `@trainerTrack`, `@coachPlan`); none = stay on current page. */
  path?: string;
  /** One or more `data-tour` IDs; the first visible one is spotlighted. */
  targets: string[];
  /** Needs a linked member account. */
  member?: boolean;
  /** Optional predicate for role-specific extra steps inside a shared tour. */
  when?: (ctx: TourContext) => boolean;
};

export type TourDef = {
  id: string;
  title: string;
  summary: string;
  icon: string;
  audience: TourAudience;
  /** Path prefixes that make this tour "Relevant to this page" in the picker. */
  matchPaths: string[];
  /** Who can see and run this tour. */
  available: (ctx: TourContext) => boolean;
  steps: TourStep[];
};

export type ResolvedTourStep = Omit<TourStep, "when">;

export type ResolvedTour = {
  id: string;
  title: string;
  summary: string;
  icon: string;
  audience: TourAudience;
  matchPaths: string[];
  steps: ResolvedTourStep[];
};

export type PageNudge = {
  id: string;
  tourId?: string;
  headline: string;
  tip: string;
  cta: string;
  /** Optional direct action URL (used instead of launching a tour, e.g. 1-click Discord connect). */
  href?: string;
  external?: boolean;
  logSource?: string;
};

export type QuickTip = {
  id: string;
  icon: string;
  title: string;
  text: string;
  href?: string;
  hrefLabel?: string;
  external?: boolean;
};

const enc = encodeURIComponent;

export const TOURS: TourDef[] = [
  {
    id: "essentials",
    title: "Arena Essentials",
    summary: "The 1-minute walk around Today, Daily Gud, HIIT, Gitgud, Training, Rounds, Scoreboards and Search.",
    icon: "🗺",
    audience: "everyone",
    matchPaths: ["/"],
    available: () => true,
    steps: [
      {
        section: "WELCOME",
        title: "Hi, I'm PXL!",
        text: "The Arena is PSUT ACM's home for competitive programming: solve Codeforces problems, join HIIT sprints, earn GP, duel friends, and climb the scoreboards. Use Next / Back (or ← →) to move, Esc to exit, or pick any focused tour anytime from the footer or Help.",
        path: "/",
        targets: [],
      },
      {
        section: "HOME",
        title: "Today",
        text: "Your home dashboard. The big button is always the one thing to do next. Below: today's Daily Gud, active HIIT challenge, your gitgud, duels waiting for you, upcoming rounds, and your training.",
        path: "/",
        targets: ["today"],
        member: true,
      },
      {
        section: "EVERYWHERE",
        title: "Four sections",
        text: "Everything is organized by what you came to do: practice (Daily Gud, HIIT, Gitgud, Shop, To-do list, IDE), learn (training tracks and 1:1 coaching), compete (rounds, ICPC contests, duels, tournaments, Mini Divs, teams), and community (scoreboards, players, forms). Staff also get a dedicated Manage menu. On phones, use the bottom bar and More.",
        targets: ["nav", "tabs", "menu"],
      },
      {
        section: "PRACTICE · DAILY GUD",
        title: "Four problems, every midnight",
        text: "The same four problems for everyone, from warm-up to hard, refreshed at midnight Amman time. Solve fastest for first blood; solves sync automatically or press ✔ to check now.",
        path: "/daily",
        targets: ["daily-today"],
      },
      {
        section: "PRACTICE · HIIT",
        title: "A question a day",
        text: "HIIT runs themed daily problem sprints — one curated problem unlocks each day with optional hints, editorials, and a dedicated sprint leaderboard.",
        path: "/hiit",
        targets: ["hiit-today"],
      },
      {
        section: "PRACTICE · GITGUD",
        title: "Gitgud, Gimme, Upsolve & TLE Sheet",
        text: "Roll an unseen problem by rating or by contest letter (Div. 2 C, Div. 3 E…), filter with Gimme, clear contest leftovers in Upsolve, or work through the CP-31 TLE Sheet (800–1900).",
        path: "/gitgud",
        targets: ["gg-roll", "gg-menu"],
        member: true,
      },
      {
        section: "LEARN · TRAINING",
        title: "Club lectures & archive",
        text: "Every training track with slides, recordings, problem sets, resources, and past semesters kept forever as an archive.",
        path: "/training",
        targets: ["training-tracks"],
        member: true,
      },
      {
        section: "COMPETE · ROUNDS",
        title: "Before, during, and after every round",
        text: "Everything about contests lives in one place: CONTESTS (PSUT events, Codeforces & AtCoder with calendar sync), LIVE (real-time PSUT standings), and RESULTS & ANALYSIS (rating deltas & club trends).",
        path: "/contests",
        targets: ["contests-tabs"],
      },
      {
        section: "COMMUNITY · SCOREBOARDS & FORMS",
        title: "Scoreboards, weekly wrap-up & events",
        text: "Compare GP, Codeforces rating, streaks, duel rating, and the weekly wrap-up archive — overall, by semester, or within your batch. Event & contest registrations live under Forms & events.",
        path: "/leaderboard",
        targets: ["lb-tabs"],
      },
      {
        section: "EVERYWHERE",
        title: "Jump anywhere with Ctrl+K",
        text: "Lost? Press Ctrl+K (⌘K on Mac) from any page to jump straight to any page, tab (try \"tle sheet\" or \"coach notes\"), member, or problem.",
        targets: ["search"],
      },
    ],
  },
  {
    id: "practice",
    title: "Practice & HIIT",
    summary: "Daily Gud, HIIT sprints, Gitgud / Gimme / Upsolve / TLE Sheet, and honest solo progress.",
    icon: "▶",
    audience: "member",
    matchPaths: ["/daily", "/hiit", "/gitgud"],
    available: (ctx) => ctx.member,
    steps: [
      {
        section: "PRACTICE · DAILY GUD",
        title: "Today's four & the calendar",
        text: "Four tiers every midnight Amman time. Scroll down to the calendar to inspect any past day's problems and first bloods.",
        path: "/daily",
        targets: ["daily-today", "daily-cal"],
      },
      {
        section: "PRACTICE · HIIT",
        title: "Daily HIIT sprint",
        text: "Each unlocked day reveals a curated problem with hints and an editorial once you're done. Solve on time to climb the HIIT leaderboard.",
        path: "/hiit",
        targets: ["hiit-today", "hiit-board"],
      },
      {
        section: "PRACTICE · GITGUD",
        title: "Four ways to practise",
        text: "Switch between GITGUD (earn GP), GIMME (custom filters), UPSOLVE (unfinished contest problems), and TLE SHEET (the CP-31 sheet from 800 to 1900).",
        path: "/gitgud",
        targets: ["gg-menu"],
        member: true,
      },
      {
        section: "PRACTICE · GITGUD",
        title: "Roll & build a combo",
        text: "Roll BY RATING (pick a range to hide exact difficulty) or BY LETTER (Div. 2 C, Div. 3 E…). Solving consecutively builds a combo multiplier for extra GP.",
        path: "/gitgud",
        targets: ["gg-roll", "gg-stats"],
        member: true,
      },
      {
        section: "YOU · PROGRESS",
        title: "Solo rate & weakest topics",
        text: "80% solo over 10+ solves at a rating means you're ready for the next +100. Mark solves that needed a hint or editorial as 🆘 HELP so your solo numbers stay honest.",
        path: "@profile?tab=progress",
        targets: ["profile-progress", "profile-solo"],
        member: true,
      },
    ],
  },
  {
    id: "compete",
    title: "Compete & Tournaments",
    summary: "Upcoming rounds & calendar sync, Live standings, Round Results, Duels, Mini Divs, Tournaments, and Teams.",
    icon: "⚔",
    audience: "everyone",
    matchPaths: ["/contests", "/duels", "/minidiv", "/tournaments", "/teams", "/contest-mode"],
    available: () => true,
    steps: [
      {
        section: "COMPETE · ROUNDS",
        title: "Never miss a round",
        text: "See PSUT contests, Codeforces, and AtCoder rounds in one timeline. Click Calendar to subscribe once so your phone reminds you 1 hour and 10 minutes before every round.",
        path: "/contests?tab=all",
        targets: ["contests-cal", "contests-cf"],
      },
      {
        section: "COMPETE · ROUNDS",
        title: "Live standings & round results",
        text: "Follow PSUT submissions and awards live during official rounds, then switch to RESULTS & ANALYSIS afterwards to see rating gains and rank-ups.",
        path: "/contests?tab=live",
        targets: ["live", "contests-tabs"],
      },
      {
        section: "COMPETE · DUELS",
        title: "1v1 Duels",
        text: "Challenge any member by handle with a rating and time limit. Both players get the same unseen problem under ICPC penalty rules; rated duels move your duel rating.",
        path: "/duels",
        targets: ["duel-new", "duel-mine"],
        member: true,
      },
      {
        section: "COMPETE · MINI DIV",
        title: "Join or host a Mini Div",
        text: "Join an open lobby or switch to HOST to schedule a custom mini contest by average rating or by letter (Div. 2 A/B/C…). Discord pings @Arena when it opens and 1 hour before.",
        path: "/minidiv",
        targets: ["div-rounds"],
        member: true,
      },
      {
        section: "COMPETE · TOURNAMENTS",
        title: "Knockout & Swiss brackets",
        text: "Register during the window, get auto-seeded by Codeforces rating, and watch matches automatically spawn Arena duels with adaptive Easy, Medium, and Hard problems.",
        path: "/tournaments",
        targets: ["tournaments-list"],
      },
      {
        section: "COMPETE · TEAMS",
        title: "Competition teams & shared IDE rooms",
        text: "Form ICPC/PCPC teams, invite teammates by handle or shareable join link, keep verified student IDs ready, and open shared PXL IDE rooms together.",
        path: "/teams",
        targets: [],
      },
      {
        section: "COMPETE · TOURNAMENTS",
        title: "Host a tournament",
        text: "As a tournament creator, open the Create tab to configure format (Knockout or Swiss), rating gates, round schedule, and notification reach — then fill the Easy / Medium / Hard problem bank before opening registration.",
        path: "/tournaments?tab=create",
        targets: ["tournaments-create"],
        when: (ctx) => ctx.tournamentCreator,
      },
      {
        section: "COMPETE · CONTEST MODE",
        title: "IDE Contest Mode & proctoring",
        text: "Run proctored PXL IDE sessions for contests, duels, or tournaments — with verified launch links, code snapshots, replay slider, and similarity audits.",
        path: "/contest-mode",
        targets: [],
        when: (ctx) => ctx.contestModeManager,
      },
    ],
  },
  {
    id: "coaching",
    title: "Coaching",
    summary: "Get paired with a coach, use your plan & notebook, or volunteer to coach others.",
    icon: "🧑‍🏫",
    audience: "member",
    matchPaths: ["/coach"],
    available: (ctx) => ctx.signedIn,
    steps: [
      {
        section: "COACH · GET COACHED",
        title: "Find a coach",
        text: "Join the trainee pool, star coaches you'd like to work with, and accept offers here. Once paired, your personal coaching workspace opens right from the Coach menu.",
        path: "/coach?tab=trainee",
        targets: ["coach"],
      },
      {
        section: "COACH · VOLUNTEER",
        title: "Coach other members",
        text: "Any member can click Volunteer to coach to apply. Once the head of training approves you, set your capacity and send offers to members in the pool.",
        path: "/coach?tab=coach",
        targets: ["coach"],
      },
      {
        section: "COACH · YOUR PLAN",
        title: "Next, Plan, Targets, Progress & Notes",
        text: "Your coaching page opens on NEXT (what to solve now, with hints that unlock once you press START). Use PLAN for blocks and topics, TARGETS for goals, PROGRESS for submission charts, and NOTES for your personal cheat sheet and coach feedback.",
        path: "@coachPlan",
        targets: ["coach-plan"],
        when: (ctx) => Boolean((ctx.hasCoach && ctx.profile) || ctx.trainees.length > 0),
      },
    ],
  },
  {
    id: "todo",
    title: "To-do list",
    summary: "Plan what to study for each exam: blocks, tasks, notes, links and time estimates.",
    icon: "✓",
    audience: "member",
    matchPaths: ["/todo"],
    available: (ctx) => ctx.signedIn,
    steps: [
      {
        section: "COMMUNITY · TO-DO LIST",
        title: "A block per exam",
        text: "Make a block for each exam (Mid 1, Mid 2…) with a priority and an exam date. The soonest exam comes first, with a TODAY or TOMORROW badge, a countdown and how much study is left. Only you can see your list.",
        path: "/todo",
        targets: ["todo-blocks"],
      },
      {
        section: "COMMUNITY · TO-DO LIST",
        title: "Quick add",
        text: "Type what to study (a lecture, slides, a sheet) and press Enter. Open a task's details for notes, links and an estimate, and mark it TODO, DOING or DONE.",
        path: "/todo",
        targets: ["todo-add", "todo-block"],
      },
      {
        section: "COMMUNITY · TO-DO LIST",
        title: "Sort it your way",
        text: "Sort blocks by exam date or priority first, each either way. The day before an exam, at 09:00, you get a reminder if tasks are still open.",
        path: "/todo",
        targets: ["todo-sort", "todo-blocks"],
      },
    ],
  },
  {
    id: "profile",
    title: "Profile, Shop & Settings",
    summary: "All 5 profile tabs, GP Shop, private group API key, Notifications, and Discord linking.",
    icon: "☺",
    audience: "member",
    matchPaths: ["/u", "/shop", "/me", "/notifications"],
    available: (ctx) => ctx.member,
    steps: [
      {
        section: "YOU · PROFILE",
        title: "Five tabs on your profile",
        text: "OVERVIEW (card, badges, showcase), PROGRESS (solo rate & weak topics), HISTORY (rating & difficulty charts), SOLVES (filterable solves, WAs & pace), and CONTESTS (contest speed, ICPC teams & verdict DNA).",
        path: "@profile",
        targets: ["profile-card"],
        member: true,
      },
      {
        section: "YOU · SHOP",
        title: "Spend your GP",
        text: "Unlock outlines, name colors, glows, titles, skins, banners, and badges with GIT GUD points. Spending GP never lowers your scoreboard rank.",
        path: "@profile",
        targets: ["profile-shop", "profile-badges"],
        member: true,
      },
      {
        section: "YOU · SETTINGS",
        title: "Private group solves (API key)",
        text: "Codeforces hides private group & training-sheet solves from public data. Connect a read-only Codeforces API key here so those solves count too (their names stay hidden from others).",
        path: "/me?tab=appearance#apikey",
        targets: ["me-apikey", "me-handle"],
        member: true,
      },
      {
        section: "YOU · NOTIFICATIONS",
        title: "Notification inbox & controls",
        text: "Choose which categories reach you in-app, via Discord DM, or backup email, and mute individual training tracks anytime. Your inbox is always under the bell icon at the top.",
        path: "/notifications",
        targets: ["notifications-inbox"],
        member: true,
      },
      {
        section: "YOU · DISCORD",
        title: "Link your Discord",
        text: "Join the PSUT ACM Discord server and run /link so PXL can send you DM reminders for duels, tournaments, lectures, and coaching — and recognize you for /rank and /profile.",
        path: "/me?tab=notifications#discord",
        targets: ["me-discord"],
        member: true,
      },
    ],
  },
  {
    id: "trainer",
    title: "Lecture Teachers (Trainer Panel)",
    summary: "Post lectures, slides & problem sets, monitor student progress, smart reminders, and archive cloning.",
    icon: "📚",
    audience: "trainer",
    matchPaths: ["/training"],
    available: (ctx) => ctx.trainerTracks.length > 0 || ctx.isHeadOfTraining,
    steps: [
      {
        section: "TRAINER PANEL · OVERVIEW",
        title: "Five tabs for running your track",
        text: "DASHBOARD tracks active students and lecture health, LECTURES manages slides/recordings/problem sets, RESOURCES stores links, STUDENTS shows the solve matrix, and ARCHIVE lets you reuse past semesters.",
        path: "@trainerTrack",
        targets: ["trainer-tabs"],
        when: (ctx) => ctx.trainerTracks.length > 0,
      },
      {
        section: "TRAINER PANEL · DASHBOARD",
        title: "Smart reminders & lecture health",
        text: "Turn on smart reminders to automatically nudge enrolled students who haven't finished the latest lecture's problem set (cooldown-protected). Below it, see solve rates per lecture and quiet students who may need a check-in.",
        path: "@trainerTrack?tab=dashboard",
        targets: ["trainer-reminders", "trainer-health"],
        when: (ctx) => ctx.trainerTracks.length > 0,
      },
      {
        section: "TRAINER PANEL · LECTURES",
        title: "Post lectures & problem sets",
        text: "Create a lecture with slides, recording, Codeforces problem set, and anonymous review link. Publishing automatically announces it in your track's Discord channel and notifies enrolled students.",
        path: "@trainerTrack?tab=lectures",
        targets: ["trainer-lectures"],
        when: (ctx) => ctx.trainerTracks.length > 0,
      },
      {
        section: "TRAINER PANEL · STUDENTS",
        title: "Students & progress matrix",
        text: "Manage enrolled students and check the problem-by-problem solve matrix to see which topics the whole class is getting stuck on.",
        path: "@trainerTrack?tab=students",
        targets: ["trainer-students"],
        when: (ctx) => ctx.trainerTracks.length > 0,
      },
      {
        section: "TRAINER PANEL · ARCHIVE",
        title: "Clone from past semesters",
        text: "Don't rebuild lectures from scratch: open ARCHIVE to browse earlier semesters and clone lectures directly into the current semester.",
        path: "@trainerTrack?tab=archive",
        targets: ["trainer-archive"],
        when: (ctx) => ctx.trainerTracks.length > 0,
      },
      {
        section: "HEAD OF TRAINING · ANNOUNCE",
        title: "Site-wide announcements",
        text: "As Head of Training, you can publish a banner across every page of the Arena with an optional link and expiry date.",
        path: "/training/announce",
        targets: ["trainer-announce"],
        when: (ctx) => ctx.isHeadOfTraining || ctx.isAdmin,
      },
    ],
  },
  {
    id: "hiit-manage",
    title: "HIIT Campaign Creation",
    summary: "Create HIIT editions, schedule & reorder daily problems, write hints/editorials, and notify members.",
    icon: "🌙",
    audience: "manager",
    matchPaths: ["/hiit/manage"],
    available: (ctx) => ctx.hiitManager,
    steps: [
      {
        section: "HIIT MANAGER · CREATE",
        title: "Launch a new HIIT campaign",
        text: "Press + NEW to pick a name, slug, start/end dates, and theme. You can prepare the whole campaign as a draft before publishing it live.",
        path: "/hiit/manage",
        targets: ["hiit-create", "hiit-new"],
      },
      {
        section: "HIIT MANAGER · DAYS",
        title: "Schedule days, hints & editorials",
        text: "Add Codeforces problems day by day, reorder them anytime before they unlock, and pre-write hints and editorials so students get them right on schedule.",
        path: "/hiit/manage",
        targets: ["hiit-edit", "hiit-create"],
      },
      {
        section: "HIIT MANAGER · PUBLIC VIEW",
        title: "Preview what members see",
        text: "Open the public HIIT page anytime to verify the active day, unlock countdown, and sprint leaderboard.",
        path: "/hiit",
        targets: ["hiit-today", "hiit-board"],
      },
    ],
  },
  {
    id: "forms-manage",
    title: "Forms & Events Builder",
    summary: "Build event, contest & membership forms, save reusable templates, and track submissions.",
    icon: "📋",
    audience: "manager",
    matchPaths: ["/forms"],
    available: (ctx) => ctx.formsManager,
    steps: [
      {
        section: "FORMS · MANAGE",
        title: "Manage your forms",
        text: "Switch to Manage Forms to open or close registration, copy share links, duplicate forms, and view responses — while members only see Open Forms.",
        path: "/forms?view=manage",
        targets: ["forms-manage"],
      },
      {
        section: "FORMS · TEMPLATES",
        title: "Save reusable templates",
        text: "Save any recurring form (contest registration, membership, workshop) as a template so next semester takes seconds.",
        path: "/forms?view=templates",
        targets: ["forms-templates"],
      },
      {
        section: "FORMS · BUILDER",
        title: "Create a new form",
        text: "Build custom questions, set eligibility and open/close windows, and notify members when registration opens.",
        path: "/forms/new",
        targets: ["forms-builder"],
      },
    ],
  },
  {
    id: "coach-manage",
    title: "Coaching Manager",
    summary: "Approve volunteer coaches, pair members on the coaching tree, and spot red flags early.",
    icon: "🌳",
    audience: "manager",
    matchPaths: ["/coach/manage"],
    available: (ctx) => ctx.coachingManager,
    steps: [
      {
        section: "COACHING MANAGER · TREE",
        title: "Approve coaches & pair members",
        text: "Approve new volunteer coaches, inspect who coaches whom on THE TREE, or pair a trainee and coach directly when needed.",
        path: "/coach/manage?tab=tree",
        targets: ["coach-manage-tree"],
      },
      {
        section: "COACHING MANAGER · TRAINEES",
        title: "Spot red flags early",
        text: "Check the TRAINEES tab weekly to see every pair's activity, stalled trainees, and red flags in one table.",
        path: "/coach/manage?tab=trainees",
        targets: ["coach-manage-trainees"],
      },
    ],
  },
  {
    id: "admin",
    title: "Admin & Committee Panel",
    summary: "Overview to-dos, members & roles, broadcasts with reach preview, Discord bot, and semester handover.",
    icon: "🛡",
    audience: "admin",
    matchPaths: ["/admin"],
    available: (ctx) => ctx.isAdmin,
    steps: [
      {
        section: "ADMIN · OVERVIEW",
        title: "Start at Overview",
        text: "Overview surfaces live numbers, pending feedback reports from /help, and recent admin actions. Everything done in /admin is recorded in the Activity Log.",
        path: "/admin?section=overview",
        targets: ["admin-menu", "admin-section"],
      },
      {
        section: "ADMIN · PEOPLE",
        title: "Members, roles & allowlist",
        text: "Search members to grant +ADMIN, +DEV, or +COMMITTEE (form builder), re-sync Codeforces, or manage non-PSUT access under ALLOWLIST.",
        path: "/admin?section=members",
        targets: ["admin-section"],
      },
      {
        section: "ADMIN · NOTIFICATIONS",
        title: "Broadcasts & smart automations",
        text: "Configure In-App, Discord DM, and backup Email channels, set the Discord server invite URL, toggle smart reminder automations, and preview exact reach before sending any broadcast.",
        path: "/admin?section=notifications",
        targets: ["admin-section"],
      },
      {
        section: "ADMIN · TRAINING",
        title: "Semester handover & trainers",
        text: "Assign the Head of Training, add track trainers by handle, link each track's Discord channel, and start the next semester cleanly while keeping past semesters archived.",
        path: "/admin?section=training",
        targets: ["admin-section"],
      },
      {
        section: "ADMIN · DISCORD & HOME",
        title: "PXL bot & Home layout",
        text: "Use DISCORD to connect channels and slash commands, HOME LAYOUT to reorder blocks on the home page, and ANNOUNCEMENT for site-wide banners.",
        path: "/admin?section=discord",
        targets: ["admin-section"],
      },
    ],
  },
  {
    id: "dev",
    title: "Developer Tools",
    summary: "Ephemeral Test Accounts & 1-click impersonation, PXL IDE runner, Sync & Data, Feedback, and Activity Log.",
    icon: "🧪",
    audience: "dev",
    matchPaths: ["/admin"],
    available: (ctx) => ctx.isDeveloper || ctx.isAdmin,
    steps: [
      {
        section: "DEV · TEST ACCOUNTS",
        title: "Sandbox accounts & 1-click impersonation",
        text: "Spin up ephemeral test accounts from 6 presets (student, trainer, coach, admin…) with companion coach/trainee/duel accounts. Impersonate in 1 click, watch live reactions in the top banner, and return to your real session anytime.",
        path: "/admin?section=test-accounts",
        targets: ["admin-section"],
      },
      {
        section: "DEV · PXL IDE",
        title: "Code runner & usage",
        text: "Check the self-hosted Piston runner status, run Prepare Runner to install compilers (gcc, java, python), and monitor 30-day public run usage.",
        path: "/admin?section=ide",
        targets: ["admin-section"],
      },
      {
        section: "DEV · SYNC & DATA",
        title: "Manual sync & backups",
        text: "Trigger an immediate Codeforces sync, check season start dates, and jump to monthly database backups.",
        path: "/admin?section=data",
        targets: ["admin-section"],
      },
      {
        section: "DEV · FEEDBACK & LOG",
        title: "Bug reports & activity log",
        text: "Triage bug reports and feature ideas submitted on /help (reply directly so the sender gets notified) and audit every admin/dev action in ACTIVITY LOG.",
        path: "/admin?section=feedback",
        targets: ["admin-section"],
      },
    ],
  },
];

function resolvePath(path: string | undefined, ctx: TourContext): string | undefined {
  if (!path) return undefined;
  let out = path;
  if (out.includes("@profile")) {
    out = out.replace("@profile", ctx.profile!);
  }
  if (out.includes("@trainerTrack")) {
    const slug = ctx.trainerTracks[0]?.slug;
    if (!slug) return undefined;
    out = out.replace("@trainerTrack", `/training/${enc(slug)}/manage`);
  }
  if (out.includes("@coachPlan")) {
    const targetHandle = ctx.hasCoach && ctx.profile ? ctx.profile.replace(/^\/u\//, "") : ctx.trainees[0] ? enc(ctx.trainees[0]) : null;
    if (!targetHandle) return "/coach";
    out = out.replace("@coachPlan", `/coach/${targetHandle}`);
  }
  return out;
}

/** All tours available to this viewer, with dynamic paths resolved and inaccessible steps filtered out. */
export function toursForContext(ctx: TourContext): ResolvedTour[] {
  const result: ResolvedTour[] = [];
  for (const t of TOURS) {
    if (!t.available(ctx)) continue;
    const steps: ResolvedTourStep[] = [];
    for (const s of t.steps) {
      if (s.member && !ctx.member) continue;
      if (s.when && !s.when(ctx)) continue;
      if (s.path?.includes("@profile") && !ctx.profile) continue;
      const resolved = resolvePath(s.path, ctx);
      steps.push({
        section: s.section,
        title: s.title,
        text: s.text,
        path: resolved,
        targets: s.targets,
      });
    }
    if (steps.length === 0) continue;
    result.push({
      id: t.id,
      title: t.title,
      summary: t.summary,
      icon: t.icon,
      audience: t.audience,
      matchPaths: t.matchPaths,
      steps,
    });
  }
  return result;
}

/** True when `pathname` is a good match for `tour` (used to pin relevant tours at the top of the picker). */
export function tourMatchesPath(tour: Pick<ResolvedTour, "id" | "matchPaths">, pathname: string): boolean {
  if (tour.id === "essentials") return pathname === "/";
  if (tour.id === "trainer") return /^\/training\/[^/]+\/manage/.test(pathname) || pathname === "/training/announce";
  if (tour.id === "hiit-manage") return pathname.startsWith("/hiit/manage");
  if (tour.id === "coach-manage") return pathname.startsWith("/coach/manage");
  return tour.matchPaths.some((p) => p !== "/" && (pathname === p || pathname.startsWith(`${p}/`)));
}

/** One-time contextual nudge for the current page (shown once per nudge ID unless globally muted). */
export function getPageNudge(pathname: string, ctx: TourContext): PageNudge | null {
  if (pathname === "/") {
    return {
      id: "home",
      tourId: "essentials",
      headline: "New here?",
      tip: "I can show you the essentials in about a minute — or pick a focused tour anytime.",
      cta: "🗺 START ESSENTIALS",
    };
  }
  if (/^\/training\/[^/]+\/manage/.test(pathname) && ctx.trainerTracks.length > 0) {
    return {
      id: "trainer",
      tourId: "trainer",
      headline: "Trainer tip",
      tip: "Posting slides & problems here auto-announces in Discord and notifies students. You can also clone past semesters from ARCHIVE.",
      cta: "📚 TRAINER TOUR",
    };
  }
  if (pathname.startsWith("/hiit/manage") && ctx.hiitManager) {
    return {
      id: "hiit-manage",
      tourId: "hiit-manage",
      headline: "HIIT manager tip",
      tip: "Build your whole sprint as a draft, reorder days anytime, and pre-write hints & editorials before they unlock.",
      cta: "🌙 HIIT TOUR",
    };
  }
  if ((pathname === "/forms" || pathname.startsWith("/forms/new")) && ctx.formsManager) {
    return {
      id: "forms-manage",
      tourId: "forms-manage",
      headline: "Forms tip",
      tip: "Save recurring contest or membership forms as a template so next semester takes 10 seconds.",
      cta: "📋 FORMS TOUR",
    };
  }
  if (pathname === "/tournaments" && ctx.tournamentCreator) {
    return {
      id: "tournaments-create",
      tourId: "compete",
      headline: "Tournament tip",
      tip: "Seed the Easy / Medium / Hard problem bank before opening registration so bracket duels spawn automatically.",
      cta: "⚔ TOURNAMENT TOUR",
    };
  }
  if (pathname.startsWith("/coach/manage") && ctx.coachingManager) {
    return {
      id: "coach-manage",
      tourId: "coach-manage",
      headline: "Coaching manager tip",
      tip: "Check the TRAINEES tab weekly to catch red flags and stalled pairs early.",
      cta: "🌳 MANAGER TOUR",
    };
  }
  if (pathname === "/admin" && (ctx.isAdmin || ctx.isDeveloper)) {
    if (ctx.isDeveloper && !ctx.isAdmin) {
      return {
        id: "dev-admin",
        tourId: "dev",
        headline: "Developer tip",
        tip: "Use TEST ACCOUNTS with companion accounts to test coaching, duels & roles safely — the top banner returns you in 1 click.",
        cta: "🧪 DEV TOUR",
      };
    }
    return {
      id: "admin-panel",
      tourId: "admin",
      headline: "Admin tip",
      tip: "Check Overview for pending /help reports, and always check the reach preview before sending a broadcast in Notifications.",
      cta: "🛡 ADMIN TOUR",
    };
  }
  const isManagePage = /\/manage(?:\/|$)/.test(pathname);
  const highIntentDiscordPage =
    !isManagePage &&
    (pathname === "/notifications" ||
      pathname.startsWith("/duels") ||
      pathname.startsWith("/tournaments") ||
      pathname.startsWith("/training") ||
      pathname.startsWith("/coach"));
  if (ctx.member && !ctx.hasDiscord && highIntentDiscordPage) {
    if (ctx.discordOAuthReady) {
      return {
        id: "discord-nudge",
        headline: "Get instant Discord DMs!",
        tip: "Link Discord in 1 click so I can DM you for duels, sheets, and tournaments — no more missing alerts.",
        cta: "💬 CONNECT DISCORD ▶",
        href: `/auth/discord?src=nudge&next=${encodeURIComponent(pathname)}`,
      };
    }
    return {
      id: "discord-nudge",
      headline: "Get instant Discord DMs!",
      tip: ctx.discordInviteUrl
        ? "Join the PSUT ACM Discord server and type /link in #arena so I can DM you for duels, sheets, and tournaments."
        : "Type /link in #arena on the club Discord server so I can DM you for duels, sheets, and tournaments.",
      cta: ctx.discordInviteUrl ? "💬 JOIN DISCORD ↗" : "💬 LINK DISCORD ▶",
      href: ctx.discordInviteUrl ?? "/me?src=nudge#discord",
      external: Boolean(ctx.discordInviteUrl),
      logSource: "nudge",
    };
  }
  return null;
}

/** Role-aware helpful suggestions displayed in the Tour Picker and on /help. */
export function getRoleTips(ctx: TourContext): QuickTip[] {
  const tips: QuickTip[] = [
    {
      id: "cmd-k",
      icon: "⌨",
      title: "Jump anywhere fast",
      text: "Press Ctrl+K (⌘K on Mac) on any page to jump straight to any tab, member, or problem.",
    },
  ];

  if (ctx.member && !ctx.hasDiscord) {
    tips.push({
      id: "link-discord",
      icon: "💬",
      title: "Get Discord DM reminders",
      text: ctx.discordInviteUrl
        ? "Join the PSUT ACM Discord server and type /link so PXL can DM you for duels, tournaments, and lectures."
        : "Type /link in the PSUT ACM Discord server to connect your account for DM reminders and /rank.",
      href: ctx.discordInviteUrl ?? "/me",
      hrefLabel: ctx.discordInviteUrl ? "JOIN DISCORD ↗" : "OPEN SETTINGS ▶",
      external: Boolean(ctx.discordInviteUrl),
    });
  }

  tips.push({
    id: "calendar-sync",
    icon: "📅",
    title: "Never miss a round",
    text: "Subscribe once to the calendar link on Rounds so your phone alerts you 1h and 10m before rounds.",
    href: "/contests?tab=all",
    hrefLabel: "ROUNDS ▶",
  });

  if (ctx.trainerTracks.length > 0) {
    tips.push({
      id: "trainer-clone",
      icon: "📚",
      title: "Reuse past lectures",
      text: "In your Trainer Panel's ARCHIVE tab, clone lectures from previous semesters instead of rebuilding them.",
      href: `/training/${enc(ctx.trainerTracks[0].slug)}/manage?tab=archive`,
      hrefLabel: "OPEN ARCHIVE ▶",
    });
  }

  if (ctx.hiitManager) {
    tips.push({
      id: "hiit-draft",
      icon: "🌙",
      title: "Prep HIIT ahead of time",
      text: "Draft an entire HIIT sprint with hints & editorials in advance — days stay hidden until their date.",
      href: "/hiit/manage",
      hrefLabel: "MANAGE HIIT ▶",
    });
  }

  if (ctx.formsManager) {
    tips.push({
      id: "forms-template",
      icon: "📋",
      title: "Save form templates",
      text: "Save recurring registration forms as templates so next semester's form takes 10 seconds.",
      href: "/forms?view=templates",
      hrefLabel: "TEMPLATES ▶",
    });
  }

  if (ctx.isDeveloper || ctx.isAdmin) {
    tips.push({
      id: "dev-sandbox",
      icon: "🧪",
      title: "Safe sandbox testing",
      text: "Use Test Accounts in /admin to test roles, duels, and coaching with ephemeral accounts & 1-click return.",
      href: "/admin?section=test-accounts",
      hrefLabel: "TEST ACCOUNTS ▶",
    });
  }

  if (ctx.isAdmin) {
    tips.push({
      id: "admin-reach",
      icon: "📣",
      title: "Preview broadcast reach",
      text: "In Admin → Notifications, check the live reach preview (In-App / Discord / Email) before sending.",
      href: "/admin?section=notifications",
      hrefLabel: "NOTIFICATIONS ▶",
    });
  }

  return tips;
}
