import "server-only";
import { and, asc, count, desc, eq, gte, ilike, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import { adminLog, allowlist, dailySolves, db, duels, handleChecks, memberKinds, minidivPlayers, minidivs, quests, ratingChanges, solves, users } from "@/db";
import { bustTag, cached } from "./cache";
import { ratingBands } from "./chart-data";
import { serverNow } from "./clock";
import { DEFAULT_HOME_LAYOUT, type HomeLayoutConfig, normalizeHomeLayout } from "./home-blocks";
import { getKv, setKv } from "./kv";
import { addDaysKey, ammanMidnight, dayKey, median, weekStart } from "./scoring";
import { notHidden, visibleMember } from "./filters";

// Helpers for the admin panel (/admin): the activity log, the overview
// numbers, member search and the site announcement.

type Admin = { id: string; cfHandle: string | null; email: string };

/** Record an admin action. `target` is who/what it was done to, `detail` anything extra. */
export async function logAdmin(admin: Admin, action: string, target?: string | null, detail?: string | null) {
  await db.insert(adminLog).values({ adminId: admin.id, adminLabel: admin.cfHandle ?? admin.email, action, target: target ?? null, detail: detail ?? null });
}

export async function recentAdminLog({ limit = 100, action }: { limit?: number; action?: string } = {}) {
  return db
    .select()
    .from(adminLog)
    .where(action ? eq(adminLog.action, action) : undefined)
    .orderBy(desc(adminLog.at))
    .limit(limit);
}

/** Distinct action names in the log, for its filter. */
export async function adminLogActions() {
  const rows = await db.selectDistinct({ action: adminLog.action }).from(adminLog).orderBy(asc(adminLog.action));
  return rows.map((r) => r.action);
}

/** Member types, built-in first, with how many members and allowlist entries use each. */
export async function memberKindsWithUsage() {
  const [kinds, members, allowed] = await Promise.all([
    db.select().from(memberKinds).orderBy(desc(memberKinds.builtIn), asc(memberKinds.label)),
    db.select({ kind: users.kind, n: count() }).from(users).groupBy(users.kind),
    db.select({ kind: allowlist.kind, n: count() }).from(allowlist).groupBy(allowlist.kind),
  ]);
  return kinds.map((k) => ({
    ...k,
    members: members.find((m) => m.kind === k.slug)?.n ?? 0,
    allowlisted: allowed.find((a) => a.kind === k.slug)?.n ?? 0,
  }));
}

/** The numbers on the admin overview. */
export async function overviewStats() {
  const week = weekStart();
  const [[totals], [active], [joined], [allowedN], [checks], [duelsN], [divs]] = await Promise.all([
    db
      .select({
        members: count(),
        verified: sql<number>`count(*) filter (where ${users.cfHandle} is not null)::int`,
        banned: sql<number>`count(*) filter (where ${users.banned})::int`,
        hidden: sql<number>`count(*) filter (where ${users.hidden})::int`,
        admins: sql<number>`count(*) filter (where ${users.isAdmin})::int`,
      })
      .from(users)
      .where(isNull(users.testExpiresAt)),
    db.select({ n: sql<number>`count(distinct ${solves.userId})::int`, solves: count() }).from(solves).innerJoin(users, eq(users.id, solves.userId)).where(and(gte(solves.solvedAt, week), isNull(users.testExpiresAt))),
    db.select({ n: count() }).from(users).where(and(gte(users.createdAt, week), isNull(users.testExpiresAt))),
    db
      .select({ n: count(), expired: sql<number>`count(*) filter (where ${allowlist.expiresAt} <= now())::int` })
      .from(allowlist),
    db.select({ n: count() }).from(handleChecks),
    db.select({ n: count() }).from(duels).where(or(eq(duels.status, "pending"), eq(duels.status, "active"))),
    db.select({ n: count() }).from(minidivs).where(or(eq(minidivs.status, "lobby"), eq(minidivs.status, "running"))),
  ]);
  return {
    ...totals,
    unlinked: totals.members - totals.verified,
    activeThisWeek: active.n,
    solvesThisWeek: active.solves,
    joinedThisWeek: joined.n,
    allowlisted: allowedN.n,
    allowlistExpired: allowedN.expired,
    pendingChecks: checks.n,
    openDuels: duelsN.n,
    openMinidivs: divs.n,
  };
}

export const MEMBER_STATUSES = ["all", "visible", "hidden", "banned", "admins", "unlinked"] as const;
export type MemberStatus = (typeof MEMBER_STATUSES)[number];
export const MEMBERS_PER_PAGE = 50;

/** Members matching a search (handle, name or email), type and status, one page at a time. */
export async function searchMembers({ q, kind, status, page }: { q: string; kind: string; status: MemberStatus; page: number }) {
  const where: (SQL | undefined)[] = [isNull(users.testExpiresAt)];
  if (q) {
    const like = `%${q.replace(/[%_\\]/g, "\\$&")}%`;
    where.push(or(ilike(users.cfHandle, like), ilike(users.name, like), ilike(users.email, like)));
  }
  if (kind) where.push(eq(users.kind, kind));
  if (status === "visible") where.push(notHidden);
  if (status === "hidden") where.push(eq(users.hidden, true));
  if (status === "banned") where.push(eq(users.banned, true));
  if (status === "admins") where.push(eq(users.isAdmin, true));
  if (status === "unlinked") where.push(isNull(users.cfHandle));
  const filter = and(...where);
  const [rows, [{ n }]] = await Promise.all([
    db
      .select()
      .from(users)
      .where(filter)
      .orderBy(desc(users.isAdmin), sql`${users.cfHandleLower} asc nulls last`, asc(users.email))
      .limit(MEMBERS_PER_PAGE)
      .offset((page - 1) * MEMBERS_PER_PAGE),
    db.select({ n: count() }).from(users).where(filter),
  ]);
  return { rows, total: n, pages: Math.max(1, Math.ceil(n / MEMBERS_PER_PAGE)) };
}

/** Allowlist entries, with whether that person has signed in yet. */
export async function allowlistEntries() {
  return db
    .select({
      email: allowlist.email,
      kind: allowlist.kind,
      note: allowlist.note,
      expiresAt: allowlist.expiresAt,
      createdAt: allowlist.createdAt,
      joinedHandle: users.cfHandle,
      joined: isNotNull(users.id).mapWith(Boolean),
    })
    .from(allowlist)
    .leftJoin(users, eq(users.email, allowlist.email))
    .orderBy(asc(allowlist.email));
}

// ---------------------------------------------------------------------------
// Site announcement: one banner at the top of every page, set from /admin.
// ---------------------------------------------------------------------------

export type Announcement = { text: string; tone: "info" | "warning" | "celebrate"; until: string | null; link: string | null };
const ANNOUNCEMENT_KEY = "site:announcement";

const loadAnnouncement = cached(
  async (): Promise<Announcement | null> => {
    const raw = await getKv(ANNOUNCEMENT_KEY);
    if (!raw) return null;
    try {
      const a = JSON.parse(raw) as Announcement;
      return a.text ? a : null;
    } catch {
      return null;
    }
  },
  ["arena:announcement"],
  { revalidate: 300, tags: ["announcement"] },
);

export async function getAnnouncement(): Promise<Announcement | null> {
  const a = await loadAnnouncement();
  if (!a || (a.until && new Date(a.until) <= new Date())) return null;
  return a;
}

export async function saveAnnouncement(a: Announcement | null) {
  await setKv(ANNOUNCEMENT_KEY, a ? JSON.stringify(a) : "");
  bustTag("announcement");
}

// ---------------------------------------------------------------------------
// Global home-page layout: block order & visibility set by the committee,
// overridden per member in users.home_layout.
// ---------------------------------------------------------------------------

const HOME_LAYOUT_KEY = "site:home-layout";

const loadGlobalHomeLayout = cached(
  async (): Promise<HomeLayoutConfig> => {
    const raw = await getKv(HOME_LAYOUT_KEY);
    if (!raw) return DEFAULT_HOME_LAYOUT;
    try {
      return normalizeHomeLayout(JSON.parse(raw));
    } catch {
      return DEFAULT_HOME_LAYOUT;
    }
  },
  ["arena:home-layout"],
  { revalidate: 300, tags: ["home-layout"] },
);

export async function getGlobalHomeLayout(): Promise<HomeLayoutConfig> {
  return loadGlobalHomeLayout();
}

export async function saveGlobalHomeLayout(layout: HomeLayoutConfig) {
  await setKv(HOME_LAYOUT_KEY, JSON.stringify(layout));
  bustTag("home-layout");
}

export async function saveGlobalHomeLayoutAsAdmin(admin: Admin, layout: HomeLayoutConfig) {
  await saveGlobalHomeLayout(layout);
  const detail = `order: ${layout.order.join(", ")}${layout.hidden.length ? ` · hidden: ${layout.hidden.join(", ")}` : ""}`;
  await logAdmin(admin, "home.layout", null, detail);
}

// ---------------------------------------------------------------------------
// Club health analytics (weekly pulse, rating spread, 30-day feature usage).
// ---------------------------------------------------------------------------

export type ClubAnalytics = Awaited<ReturnType<typeof clubAnalytics>>;

export async function clubAnalytics() {
  const now = await serverNow();
  const thisWeek = dayKey(weekStart(new Date(now)));
  const weekKeys = Array.from({ length: 12 }, (_, i) => addDaysKey(thisWeek, -7 * (11 - i)));
  const firstWeekMs = ammanMidnight(weekKeys[0]).getTime();
  const since12w = new Date(firstWeekMs);
  const since30d = new Date(now - 30 * 86400_000);
  const weekMs = 7 * 86400_000;

  const [recentSolves, ratedUsers, [practice30], [contest30], [quest30], [daily30], duelRows, [minidiv30]] = await Promise.all([
    db.select({ userId: solves.userId, at: solves.solvedAt }).from(solves).where(gte(solves.solvedAt, since12w)),
    db.select({ rating: users.cfRating }).from(users).where(visibleMember),
    db
      .select({ active: sql<number>`count(distinct ${solves.userId})::int`, events: count() })
      .from(solves)
      .where(gte(solves.solvedAt, since30d)),
    db
      .select({ active: sql<number>`count(distinct ${ratingChanges.userId})::int`, events: count() })
      .from(ratingChanges)
      .where(gte(ratingChanges.at, since30d)),
    db
      .select({ active: sql<number>`count(distinct ${quests.userId})::int`, events: count() })
      .from(quests)
      .where(and(eq(quests.status, "solved"), gte(quests.solvedAt, since30d))),
    db
      .select({ active: sql<number>`count(distinct ${dailySolves.userId})::int`, events: count() })
      .from(dailySolves)
      .where(gte(dailySolves.solvedAt, since30d)),
    db.select({ a: duels.challengerId, b: duels.opponentId }).from(duels).where(gte(duels.createdAt, since30d)),
    db
      .select({ active: sql<number>`count(distinct ${minidivPlayers.userId})::int`, events: count() })
      .from(minidivPlayers)
      .where(gte(minidivPlayers.joinedAt, since30d)),
  ]);

  const buckets = weekKeys.map((week) => ({ week, users: new Set<string>(), solves: 0 }));
  for (const s of recentSolves) {
    const idx = Math.floor((s.at.getTime() - firstWeekMs) / weekMs);
    if (idx >= 0 && idx < buckets.length) {
      buckets[idx].users.add(s.userId);
      buckets[idx].solves++;
    }
  }
  const weekly = buckets.map((b) => ({ week: b.week, active: b.users.size, solves: b.solves }));

  const ratings = ratedUsers.map((r) => r.rating).filter((r): r is number => r != null);
  const bands = ratingBands(ratings);
  const medianRating = ratings.length ? Math.round(median(ratings) ?? 0) : null;
  const avgRating = ratings.length ? Math.round(ratings.reduce((a, b) => a + b, 0) / ratings.length) : null;

  const duelUsers = new Set<string>();
  for (const d of duelRows) {
    duelUsers.add(d.a);
    duelUsers.add(d.b);
  }

  const engagement30d = [
    { label: "Practice solves", active: practice30.active, events: practice30.events, color: "var(--color-acm)" },
    { label: "Rated contests", active: contest30.active, events: contest30.events, color: "var(--color-phosphor)" },
    { label: "Gitgud quests", active: quest30.active, events: quest30.events, color: "var(--color-amber)" },
    { label: "Daily Gud", active: daily30.active, events: daily30.events, color: "var(--color-grape)" },
    { label: "Duels", active: duelUsers.size, events: duelRows.length, color: "var(--color-signal)" },
    { label: "Mini Divs", active: minidiv30.active, events: minidiv30.events, color: "var(--color-acm-dark)" },
  ];

  return { weekly, bands, ratedCount: ratings.length, medianRating, avgRating, engagement30d };
}
