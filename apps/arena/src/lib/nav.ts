import type { NavItem } from "@/components/nav/Dropdown";
import { ADMIN_GROUPS, ADMIN_TABS, COACHING_TABS, CONTEST_TABS, GIT_GUD_SECTIONS, GP_PERIODS, ICPC_TABS, LEADERBOARD_VIEWS, MANAGE_TABS, MINIDIV_TABS, PAIR_MENU, PROFILE_TABS } from "@/components/sections";
import type { ArenaFeatureKey } from "./policy-catalog";

// The site's menus and the command palette's list, built per viewer from one
// place so the two can't drift: search finds every page and every tab the
// viewer can open (nav.test.ts checks it). Pure: the layout fetches the facts.

/** What the menus depend on, fetched by the layout. */
export type Viewer = {
  signedIn: boolean;
  /** The verified Codeforces handle, if linked. */
  handle: string | null;
  /** The /admin sections they may open (none for most members). */
  adminSections: readonly string[];
  /** Allowed /admin sub-tabs per section (omitted falls back to all tabs of allowed sections). */
  adminTabs?: Record<string, readonly string[]>;
  adminLabel: string | null;
  /** Feature nav visibility resolved by the policy engine (omitted keys default to visible). */
  features?: Partial<Record<ArenaFeatureKey, boolean>>;
  training: { semester: string; studies: { slug: string; name: string }[]; trains: { slug: string; name: string }[]; head: boolean } | null;
  coaching: { hasCoach: boolean; trainees: string[]; manager: boolean; pending?: number };
  hiitManager?: boolean;
  formsManager?: boolean;
  teamsManager?: boolean;
  teamInvites?: number;
  contestModeManager?: boolean;
  icpcStaff?: boolean;
  icpcManager?: boolean;
  judgeAccess?: boolean;
  activeContestModes?: number;
  gifts: { show: boolean; open: boolean; daysLeft: number };
  live: string[];
  incoming: number;
  replies: number;
  unreadNotifications?: number;
  dailyDot: boolean;
  hiit?: { name: string; dayNumber: number; title: string | null; startsOn: string; dot: boolean } | null;
  /** Non-null only when an admin has set an annual PXL Rewind edition to LIVE. */
  wrappedYear?: number | null;
  /** True when the signed-in account is an ephemeral test account (excluded from Staff Portals). */
  isTestUser?: boolean;
  /** True for super-admins or staff holding synced `reviews.*` capabilities. */
  reviewsAdminAccess?: boolean;
  /** True for track trainers or head of training. */
  reviewsTrainerAccess?: boolean;
  reviewsUrl: string;
  ideUrl: string;
  judgeUrl?: string;
  siteUrl?: string;
};

/** Optional collapsible sub-drawer inside a nav group (e.g. Staff Portals at the bottom of `manage`). */
export type NavDrawer = { label: string; items: NavItem[] };

/** A top-bar section; `match`: the paths that mark it current (also the phone tab's), besides its items. */
export type NavGroup = { label: string; icon: string; items: NavItem[]; match: string[]; drawer?: NavDrawer };
export type SearchEntry = { href: string; label: string; hint: string; external?: boolean };

const enc = encodeURIComponent;
const featOn = (v: Viewer, key: ArenaFeatureKey) => v.features?.[key] !== false;

/** The top bar's sections: what you came to do, each item saying in plain words what it is. */
export function navGroups(v: Viewer): NavGroup[] {
  const practiceItems: NavItem[] = [
    ...(featOn(v, "daily")
      ? [{ href: "/daily", label: "Daily Gud", hint: v.dailyDot ? "today's 4 problems are waiting" : "4 problems a day, the same for everyone", dot: v.dailyDot }]
      : []),
    ...(featOn(v, "hiit")
      ? [
          {
            href: "/hiit",
            label: "🌙 HIIT",
            hint: v.hiit
              ? v.hiit.dayNumber > 0
                ? `Day ${v.hiit.dayNumber}${v.hiit.title ? `: ${v.hiit.title}` : ""} · ${v.hiit.name}`
                : `${v.hiit.name} starts ${v.hiit.startsOn}`
              : "a question a day keeps the moon away",
            dot: Boolean(v.hiit?.dot),
          },
        ]
      : []),
    ...(featOn(v, "gitgud")
      ? [{ href: "/gitgud", label: "Gitgud", hint: "a problem picked for you; also Gimme, Upsolve and the TLE sheet" }]
      : []),
    ...(featOn(v, "ide_link")
      ? [{ href: v.signedIn ? "/api/ide/launch" : v.ideUrl, label: "PXL IDE ↗", hint: "write, run and test your code", external: true }]
      : []),
    ...(v.handle && v.gifts.show && featOn(v, "gifts")
      ? [{ href: "/gifts", label: "🎁 Gift pile", hint: v.gifts.open ? "every problem you solve this month is a gift" : `opens December 1st (${v.gifts.daysLeft} day${v.gifts.daysLeft === 1 ? "" : "s"} to go)` }]
      : []),
  ];

  const learnItems: NavItem[] = [
    ...(featOn(v, "training")
      ? [
          ...(v.training?.studies ?? []).map((t) => ({ href: `/training/${t.slug}`, label: `My track: ${t.name}`, hint: v.training!.semester })),
          { href: "/training", label: "Training tracks", hint: "lectures, slides and problems for every level" },
        ]
      : []),
    ...(v.signedIn && featOn(v, "coaching") ? coachItems(v) : []),
    { href: v.reviewsUrl, label: "Review a lecture ↗", hint: "anonymous feedback for trainers", external: true },
  ];

  const competeItems: NavItem[] = [
    {
      href: "/contests",
      label: v.live.length ? "● Contests (Live)" : "Contests",
      hint: v.live.length ? `LIVE: ${v.live.join(" + ")}` : "PSUT ICPC, tournaments, Mini Divs, Codeforces & AtCoder",
      dot: v.live.length > 0,
    },
    ...(featOn(v, "duels") ? [{ href: "/duels", label: "Duels", hint: "race a friend on the same problem", badge: v.incoming }] : []),
    ...(featOn(v, "teams")
      ? [
          {
            href: "/teams",
            label: "Teams",
            hint: v.teamInvites ? "you have a pending team invite" : "form competition teams, view rosters and open shared IDE rooms",
            badge: v.teamInvites || undefined,
          },
        ]
      : []),
  ];

  const communityItems: NavItem[] = [
    ...(v.wrappedYear && featOn(v, "wrapped")
      ? [{ href: "/wrapped", label: `✨ Rewind ${v.wrappedYear}`, hint: `Your ${v.wrappedYear} Personal Rewind, PSUT Champions & trading card`, dot: true }]
      : []),
    ...(featOn(v, "leaderboard")
      ? [
          { href: "/leaderboard", label: "Scoreboards", hint: "points, rating, streaks, duels and weekly wrap-ups" },
          { href: "/u", label: "Find a player", hint: "members by handle, name or Discord; anyone's solved problems", match: "exact" as const },
        ]
      : []),
    ...(featOn(v, "forms")
      ? [{ href: "/forms", label: "Forms & events", hint: v.formsManager ? "event registrations, memberships & form builder" : "register for contests, memberships and chapter events" }]
      : []),
    ...(v.signedIn && featOn(v, "todo") ? [{ href: "/todo", label: "To-do list", hint: "your study list: blocks per exam, tasks, notes and links" }] : []),
  ];

  const groups: NavGroup[] = [
    ...(practiceItems.length ? [{ label: "practice", icon: "▶", match: ["/daily", "/hiit", "/gitgud", "/gifts"], items: practiceItems }] : []),
    ...(learnItems.length ? [{ label: "learn", icon: "📚", match: ["/training", "/coach"], items: learnItems }] : []),
    ...(competeItems.length
      ? [{ label: "compete", icon: "⚔", match: ["/contests", "/live", "/ratings", "/duels", "/minidiv", "/tournaments", "/teams", ...(v.features?.icpc === true && !v.icpcStaff ? ["/icpc"] : [])], items: competeItems }]
      : []),
    ...(communityItems.length ? [{ label: "community", icon: "▤", match: ["/leaderboard", "/wrapup", "/stalk", "/forms", "/todo", "/wrapped"], items: communityItems }] : []),
  ];
  return groups;
}

const STAFF_ROUTE_PREFIXES = [
  "/admin",
  "/coach/manage",
  "/teams/manage",
  "/hiit/manage",
  "/training/announce",
  "/contest-mode",
  "/forms/new",
] as const;

const TRAINING_MANAGE_RE = /^\/training\/[^/]+\/manage(?:\/|$)/;

/** True when `pathname` is a staff/management workspace route. */
export function isStaffRoute(pathname: string, includeIcpc = false): boolean {
  const path = pathname.split("?")[0];
  if (TRAINING_MANAGE_RE.test(path)) return true;
  if (includeIcpc && (path === "/icpc" || path.startsWith("/icpc/"))) return true;
  return STAFF_ROUTE_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

/**
 * Unified role-gated Staff Workspace menu (`⚙ manage`).
 * Returns null for regular members so students never see staff clutter;
 * staff see only the management tools granted by their capabilities.
 */
export function staffGroup(v: Viewer): NavGroup | null {
  if (!v.signedIn) return null;
  const items: NavItem[] = [
    ...(v.adminLabel ? [{ href: "/admin", label: "Admin panel", hint: v.adminLabel, icon: "🛡" }] : []),
    ...(featOn(v, "training")
      ? [
          ...(v.training?.trains ?? []).map((t) => ({
            href: `/training/${t.slug}/manage`,
            label: `Trainer panel: ${t.name}`,
            hint: "post lectures, manage students",
            icon: "✎",
          })),
          ...(v.training?.head
            ? [{ href: "/training/announce", label: "Site announcement", hint: "head of training: a banner on every page", icon: "📣" }]
            : []),
        ]
      : []),
    ...(v.coaching.manager && featOn(v, "coaching")
      ? [{ href: "/coach/manage", label: "Coaching manager", hint: "approve coaches, pair members, red flags", icon: "🎯" }]
      : []),
    ...(v.hiitManager && featOn(v, "hiit")
      ? [{ href: "/hiit/manage", label: "HIIT manager", hint: "create editions, days and editorials", icon: "🌙" }]
      : []),
    ...(v.teamsManager && featOn(v, "teams")
      ? [{ href: "/teams/manage", label: "Teams manager", hint: "all teams, student IDs & CSV exports", icon: "👥" }]
      : []),
    ...(v.formsManager && featOn(v, "forms")
      ? [{ href: "/forms/new", label: "Create a form", hint: "registration, contest or membership", icon: "📝" }]
      : []),
    ...(v.icpcStaff ? [{ href: "/icpc", label: "ICPC Contests", hint: "contest studio, judging & balloons", icon: "🎈" }] : []),
    ...(v.contestModeManager
      ? [
          {
            href: "/contest-mode",
            label: "IDE Contest Mode",
            hint: "proctor sessions & view audits",
            badge: v.activeContestModes || undefined,
            icon: "🔒",
          },
        ]
      : []),
  ];

  // Role-gated cross-platform Staff Portals drawer at the bottom of `⚙ manage`.
  // Hidden from regular students and omitted for ephemeral test accounts.
  const portalItems: NavItem[] = [];
  if (!v.isTestUser) {
    const reviewsBase = v.reviewsUrl.replace(/\/+$/, "");
    const judgeBase = (v.judgeUrl || "https://judge.psutacm.com").replace(/\/+$/, "");
    if (v.reviewsAdminAccess) {
      portalItems.push({
        href: `${reviewsBase}/admin`,
        label: "Reviews Admin ↗",
        hint: "committee lecture reviews & moderation",
        icon: "📋",
        external: true,
      });
    }
    if (v.reviewsTrainerAccess) {
      portalItems.push({
        href: `${reviewsBase}/trainer`,
        label: "Reviews Trainer ↗",
        hint: "your lecture feedback & QR codes",
        icon: "🎓",
        external: true,
      });
    }
    if (v.judgeAccess || v.icpcStaff) {
      portalItems.push({
        href: `${judgeBase}/login?next=%2Fjudge`,
        label: "PXL Judge ↗",
        hint: "contest judging & balloon portal",
        icon: "⚖",
        external: true,
      });
    }
  }

  if (items.length === 0 && portalItems.length === 0) return null;
  return {
    label: "manage",
    icon: "⚙",
    match: [...STAFF_ROUTE_PREFIXES, ...(v.icpcStaff ? ["/icpc"] : [])],
    items,
    ...(portalItems.length > 0 ? { drawer: { label: "Staff Portals", items: portalItems } } : {}),
  };
}

function coachItems(v: Viewer): NavItem[] {
  const c = v.coaching;
  const pending = c.pending ?? 0;
  const traineeItems: NavItem[] =
    c.trainees.length > 2
      ? [{ href: "/coach?tab=coach", label: `My trainees (${c.trainees.length})`, hint: "manage your trainees' plans" }]
      : c.trainees.map((h) => ({ href: `/coach/${enc(h)}`, label: `Trainee: ${h}`, hint: "manage their plan" }));
  return [
    {
      href: "/coach",
      label: "Coaching",
      hint: pending ? "you have an offer or semester check-in waiting" : c.hasCoach || c.trainees.length ? "your coach and your trainees" : "get a 1-on-1 coach, or coach someone",
      badge: pending || undefined,
      match: "exact",
    },
    ...(c.hasCoach && v.handle ? [{ href: `/coach/${enc(v.handle)}`, label: "My coaching plan", hint: "problems, topics and goals from your coach" }] : []),
    ...traineeItems,
  ];
}

export type AccountSections = {
  /** Profile header link (or "Link your handle" if unlinked). */
  profile: NavItem;
  /** Personal account & support shortcuts. */
  personal: NavItem[];
};

/** The account menu for signed-in users (clean single-column personal menu; staff tools live in `staffGroup`). */
export function accountSections(v: Viewer): AccountSections | null {
  if (!v.signedIn) return null;
  const profile: NavItem = v.handle
    ? { href: `/u/${v.handle}`, label: "Your profile", hint: v.handle, icon: "☺" }
    : { href: "/me", label: "Link your handle", hint: "to get on the scoreboards", icon: "🔗", match: "never" };
  const personal: NavItem[] = [
    { href: "/me", label: "Settings", hint: "batch, notifications, privacy, API key", icon: "⚙", match: "exact" },
    { href: "/trash", label: "Trash", hint: "recover deleted to-dos, forms, training, HIIT, coach & IDE items", icon: "🗑" },
    { href: "/help", label: "Help", hint: v.replies ? "the committee replied" : "ideas and bug reports", badge: v.replies, icon: "?" },
    { href: "/screensaver", label: "Screensaver", hint: "PXL, cats, Panda Bo, and retro CRT modes", icon: "🖥" },
    { href: "#tour", label: "Tour with PXL", hint: "lost? a quick walk around the Arena", event: "pxl:tour", icon: "🗺" },
  ];
  return { profile, personal };
}

/** The account menu as a flat list (signed in only). */
export function accountItems(v: Viewer): NavItem[] {
  const s = accountSections(v);
  return s ? [s.profile, ...s.personal] : [];
}

/** Every page and tab the viewer can open, for the command palette (menu items first). */
export function searchEntries(v: Viewer): SearchEntry[] {
  // Each tab by its own ?tab= (even the default one), so it's listed beside the page's own menu entry.
  const tab = (base: string, label: string, list: Record<string, { label: string; hint: string }>) =>
    Object.entries(list).map(([id, t]) => ({ href: `${base}?tab=${id}`, label: `${label} · ${t.label}`, hint: t.hint }));
  const groups = navGroups(v);
  const staff = staffGroup(v);
  const menu = [...groups.flatMap((g) => g.items), ...(staff?.items ?? []), ...accountItems(v)]
    .filter((i) => !i.external)
    .map((i) => ({ href: i.href, label: i.label, hint: i.hint ?? "" }));
  const externalApps: SearchEntry[] = [
    ...groups
      .flatMap((g) => g.items)
      .filter((i) => i.external)
      .map((i) => ({ href: i.href, label: i.label, hint: i.hint ?? "", external: true })),
    {
      href: v.siteUrl || "https://psutacm.com/",
      label: "PSUT ACM Site ↗",
      hint: "chapter home, hall of fame & events",
      external: true,
    },
    ...(staff?.drawer?.items ?? []).map((i) => ({
      href: i.href,
      label: i.label,
      hint: i.hint ?? "",
      external: true,
    })),
  ];
  const unread = v.unreadNotifications ?? 0;
  const list: SearchEntry[] = [
    { href: "/", label: "Home", hint: "today in the arena" },
    ...menu,
    ...externalApps,
    ...(v.signedIn && featOn(v, "notifications")
      ? [{ href: "/notifications", label: "Notifications", hint: unread ? `${unread} unread · your inbox and updates` : "your inbox and updates" }]
      : []),
    ...(v.signedIn ? [] : [{ href: "/login", label: "Log in", hint: "sign in with your university Google account" }]),
    ...(v.handle && featOn(v, "shop") ? [{ href: "/shop", label: "Shop", hint: "spend GIT GUD points on looks" }] : []),
    ...(featOn(v, "leaderboard") ? [{ href: "/stalk", label: "Solved lists (stalk)", hint: "what anyone has solved" }] : []),
    { href: "/screensaver", label: "Screensaver", hint: "PXL, cats, Panda Bo, and retro CRT modes" },
    { href: "/privacy", label: "Privacy", hint: "what the Arena stores" },
    { href: "#tour", label: "Tour with PXL", hint: "lost? a quick walk around the Arena" },
    // Tabs.
    ...(featOn(v, "gitgud") ? GIT_GUD_SECTIONS.map((s) => ({ href: `/gitgud?tab=${s.id}`, label: `Gitgud · ${s.label}`, hint: s.hint })) : []),
    ...tab("/contests", "Contests", CONTEST_TABS),
    ...(featOn(v, "tournaments") ? [{ href: "/tournaments", label: "Tournaments", hint: "Knockout & Swiss brackets" }] : []),
    ...(featOn(v, "minidiv") ? [{ href: "/minidiv", label: "Mini Div", hint: "a mini contest with friends: join or host" }, ...tab("/minidiv", "Mini Div", MINIDIV_TABS)] : []),
    ...(v.features?.icpc === true && !v.icpcStaff ? [{ href: "/icpc", label: "ICPC Contests", hint: "hosted ICPC contests, PXL IDE cockpit & balloons" }] : []),
    ...(featOn(v, "leaderboard")
      ? [
          ...Object.entries(LEADERBOARD_VIEWS).map(([id, b]) => ({ href: `/leaderboard?view=${id}`, label: `Scoreboards · ${b.label}`, hint: b.blurb })),
          ...Object.entries(GP_PERIODS).map(([id, p]) => ({ href: `/leaderboard?view=gp&period=${id}`, label: `Scoreboards · GIT GUD POINTS · ${p.label}`, hint: "GIT GUD points over this time" })),
        ]
      : []),
    ...(v.handle ? PROFILE_TABS.map((t) => ({ href: `/u/${enc(v.handle!)}?tab=${t.id}`, label: `Your profile · ${t.label}`, hint: t.hint })) : []),
    ...(featOn(v, "training")
      ? [...(v.training?.studies ?? []), ...(v.training?.trains ?? [])].map((t) => ({ href: `/training/${t.slug}?tab=resources`, label: `${t.name} · RESOURCES`, hint: "links and files for the track" }))
      : []),
    ...(v.signedIn && featOn(v, "coaching") ? tab("/coach", "Coaching", COACHING_TABS) : []),
    ...(v.coaching.manager && featOn(v, "coaching") ? tab("/coach/manage", "Coaching manager", MANAGE_TABS) : []),
    ...(v.coaching.hasCoach && v.handle && featOn(v, "coaching") ? pairTabs(v.handle, "My plan", true) : []),
    ...(featOn(v, "coaching") ? v.coaching.trainees.flatMap((h) => pairTabs(h, `Trainee: ${h}`, false)) : []),
    ...(v.icpcManager
      ? [{ href: "/icpc?tab=seat-maps", label: `ICPC Contests · ${ICPC_TABS.seatMaps.label}`, hint: ICPC_TABS.seatMaps.hint }]
      : []),
    ...(v.judgeAccess
      ? [
          { href: "/icpc?tab=domjudge", label: `ICPC Contests · ${ICPC_TABS.domjudge.label}`, hint: ICPC_TABS.domjudge.hint },
          { href: "/icpc?tab=pc2", label: `ICPC Contests · ${ICPC_TABS.pc2.label}`, hint: ICPC_TABS.pc2.hint },
        ]
      : []),
    ...ADMIN_GROUPS.flatMap((g) => g.items)
      .filter((s) => v.adminSections.includes(s.id))
      .flatMap((s) => {
        const allowedTabs = v.adminTabs?.[s.id];
        const tabs = (ADMIN_TABS[s.id] ?? []).filter((t) => !allowedTabs || allowedTabs.includes(t.id));
        return [
          { href: `/admin?section=${s.id}`, label: `Admin · ${s.label}`, hint: s.hint },
          ...tabs.map((t) => ({
            href: `/admin?section=${s.id}&tab=${t.id}`,
            label: `Admin · ${s.label} · ${t.label}`,
            hint: t.hint,
          })),
        ];
      }),
  ];
  // The same page can be in two places (e.g. a menu item and a tab); keep the first.
  const seen = new Set<string>();
  return list.filter((e) => !seen.has(e.href) && seen.add(e.href));
}

/** A coaching page's tabs; the trainee themselves (`self`) sees their notebook and feedback on NOTES, never the coach's private notes. */
function pairTabs(handle: string, who: string, self: boolean): SearchEntry[] {
  return PAIR_MENU.flatMap((g) =>
    g.items.map((t) => ({
      href: `/coach/${enc(handle)}?tab=${t.id}`,
      label: `${who} · ${t.label}`,
      hint: self && t.id === "notes" ? "cheat sheet, study notes and feedback" : t.hint,
    })),
  );
}

/**
 * The command palette's page hits for `q`: every word must be in the name or
 * hint; name matches first, then menu order. Nothing typed: the first few.
 */
export function matchPages(list: SearchEntry[], q: string, limit = 12): SearchEntry[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return list.slice(0, 10);
  const scored = list.flatMap((e) => {
    const name = e.label.toLowerCase();
    const all = `${name} ${e.hint.toLowerCase()}`;
    if (!words.every((w) => all.includes(w))) return [];
    return [{ e, inName: words.every((w) => name.includes(w)) }];
  });
  return [...scored.filter((s) => s.inName), ...scored.filter((s) => !s.inName)].slice(0, limit).map((s) => s.e);
}

/** True when a link to `to` loads another page of this site (not just a #hash, not another site, not a file from /api/). */
export function loadsPage(to: string, from: string): boolean {
  const a = new URL(to, from);
  const b = new URL(from);
  return a.origin === b.origin && !a.pathname.startsWith("/api/") && a.pathname + a.search !== b.pathname + b.search;
}
