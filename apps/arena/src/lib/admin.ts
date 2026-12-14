import "server-only";
import { and, asc, count, desc, eq, gte, ilike, isNotNull, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import { adminLog, allowlist, db, duels, handleChecks, memberKinds, minidivs, solves, users } from "@/db";
import { bustTag, cached } from "./cache";
import { serverNow } from "./clock";
import { cleanAllowedIds, type ContestFilterConfig, DEFAULT_CONTEST_FILTER, normalizeContestFilter } from "./contest-filter";
import { DEFAULT_HOME_LAYOUT, type HomeLayoutConfig, normalizeHomeLayout } from "./home-blocks";
import { DEFAULT_SETUP_ORDER, normalizeSetupOrder, type SetupBlockId } from "./setup-blocks";
import { getKv, setKv } from "./kv";
import { weekStart } from "./scoring";
import { notHidden } from "./filters";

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

/** Lightweight 1-query member counts for the People → Members quick-filter strip. */
export async function memberStatusCounts() {
  const [totals] = await db
    .select({
      members: count(),
      verified: sql<number>`count(*) filter (where ${users.cfHandle} is not null)::int`,
      banned: sql<number>`count(*) filter (where ${users.banned})::int`,
      hidden: sql<number>`count(*) filter (where ${users.hidden})::int`,
      admins: sql<number>`count(*) filter (where ${users.isAdmin})::int`,
    })
    .from(users)
    .where(isNull(users.testExpiresAt));
  return { ...totals, unlinked: totals.members - totals.verified };
}

/** The numbers on the admin overview, with previous-week deltas and 30d MAU. */
export async function overviewStats() {
  const now = await serverNow();
  const week = weekStart(new Date(now));
  const prevWeek = new Date(week.getTime() - 7 * 86400_000);
  const since30d = new Date(now - 30 * 86400_000);
  const realUser = isNull(users.testExpiresAt);
  const [totals, [active], [prevActive], [mau], [joined], [prevJoined], [allowedN], [checks], [duelsN], [divs]] = await Promise.all([
    memberStatusCounts(),
    db
      .select({ n: sql<number>`count(distinct ${solves.userId})::int`, solves: count() })
      .from(solves)
      .innerJoin(users, eq(users.id, solves.userId))
      .where(and(gte(solves.solvedAt, week), realUser)),
    db
      .select({ n: sql<number>`count(distinct ${solves.userId})::int`, solves: count() })
      .from(solves)
      .innerJoin(users, eq(users.id, solves.userId))
      .where(and(gte(solves.solvedAt, prevWeek), lt(solves.solvedAt, week), realUser)),
    db
      .select({ n: sql<number>`count(distinct ${solves.userId})::int` })
      .from(solves)
      .innerJoin(users, eq(users.id, solves.userId))
      .where(and(gte(solves.solvedAt, since30d), realUser)),
    db.select({ n: count() }).from(users).where(and(gte(users.createdAt, week), realUser)),
    db.select({ n: count() }).from(users).where(and(gte(users.createdAt, prevWeek), lt(users.createdAt, week), realUser)),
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
    activeLastWeek: prevActive.n,
    solvesThisWeek: active.solves,
    solvesLastWeek: prevActive.solves,
    mau: mau.n,
    joinedThisWeek: joined.n,
    joinedLastWeek: prevJoined.n,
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

/** Members matching a search (handle, name, email, or student ID), type and status, one page at a time. */
export async function searchMembers({ q, kind, status, page }: { q: string; kind: string; status: MemberStatus; page: number }) {
  const baseWhere: (SQL | undefined)[] = [isNull(users.testExpiresAt)];
  if (kind) baseWhere.push(eq(users.kind, kind));
  if (status === "visible") baseWhere.push(notHidden);
  if (status === "hidden") baseWhere.push(eq(users.hidden, true));
  if (status === "banned") baseWhere.push(eq(users.banned, true));
  if (status === "admins") baseWhere.push(eq(users.isAdmin, true));
  if (status === "unlinked") baseWhere.push(isNull(users.cfHandle));

  const trimmed = q.trim();
  const orderBy = [desc(users.isAdmin), sql`${users.cfHandleLower} asc nulls last`, asc(users.email)];

  // Fast-path: exact 7–10 digit student ID hits users_student_id_idx directly (O(log N)).
  if (/^\d{7,10}$/.test(trimmed)) {
    const sidFilter = and(...baseWhere, eq(users.studentId, trimmed));
    const [sidRows, [{ n: sidTotal }]] = await Promise.all([
      db
        .select()
        .from(users)
        .where(sidFilter)
        .orderBy(...orderBy)
        .limit(MEMBERS_PER_PAGE)
        .offset((page - 1) * MEMBERS_PER_PAGE),
      db.select({ n: count() }).from(users).where(sidFilter),
    ]);
    if (sidTotal > 0) {
      return { rows: sidRows, total: sidTotal, pages: Math.max(1, Math.ceil(sidTotal / MEMBERS_PER_PAGE)) };
    }
  }

  const where = [...baseWhere];
  if (trimmed) {
    const like = `%${trimmed.replace(/[%_\\]/g, "\\$&")}%`;
    where.push(or(ilike(users.cfHandle, like), ilike(users.name, like), ilike(users.email, like)));
  }
  const filter = and(...where);
  const [rows, [{ n }]] = await Promise.all([
    db
      .select()
      .from(users)
      .where(filter)
      .orderBy(...orderBy)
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

const SETUP_ORDER_KEY = "site:setup-order";

const loadSetupOrder = cached(
  async (): Promise<SetupBlockId[]> => {
    const raw = await getKv(SETUP_ORDER_KEY);
    if (!raw) return DEFAULT_SETUP_ORDER;
    try {
      return normalizeSetupOrder(JSON.parse(raw));
    } catch {
      return DEFAULT_SETUP_ORDER;
    }
  },
  ["arena:setup-order"],
  { revalidate: 300, tags: ["setup-order"] },
);

export async function getSetupOrder(): Promise<SetupBlockId[]> {
  return loadSetupOrder();
}

export async function saveSetupOrderAsAdmin(admin: Admin, order: SetupBlockId[]) {
  await setKv(SETUP_ORDER_KEY, JSON.stringify(order));
  bustTag("setup-order");
  await logAdmin(admin, "setup.order", null, `order: ${order.join(", ")}`);
}

// ---------------------------------------------------------------------------
// Contest filter: max duration and title patterns hidden from /contests,
// /live, /api/contests.ics, duels and Discord reminders.
// ---------------------------------------------------------------------------

const CONTEST_FILTER_KEY = "site:contest-filter";

async function readContestFilterUncached(): Promise<ContestFilterConfig> {
  const raw = await getKv(CONTEST_FILTER_KEY);
  if (!raw) return DEFAULT_CONTEST_FILTER;
  try {
    return normalizeContestFilter(JSON.parse(raw));
  } catch {
    return DEFAULT_CONTEST_FILTER;
  }
}

const loadContestFilter = cached(
  readContestFilterUncached,
  ["arena:contest-filter:v2"],
  { revalidate: 300, tags: ["contest-filter"] },
);

export async function getContestFilter(): Promise<ContestFilterConfig> {
  return loadContestFilter();
}

export async function saveContestFilter(config: ContestFilterConfig) {
  await setKv(CONTEST_FILTER_KEY, JSON.stringify(config));
  bustTag("contest-filter");
}

export async function saveContestFilterAsAdmin(
  admin: Admin,
  rules: Pick<ContestFilterConfig, "maxDurationHours" | "ignorePatterns">,
) {
  const current = await readContestFilterUncached();
  const config: ContestFilterConfig = { ...rules, allowedIds: current.allowedIds };
  await saveContestFilter(config);
  const parts = [
    config.maxDurationHours != null ? `max ${config.maxDurationHours}h` : "no duration limit",
    config.ignorePatterns.length ? `ignore: ${config.ignorePatterns.join(", ")}` : "no title patterns",
  ];
  await logAdmin(admin, "contests.filter", null, parts.join(" · "));
}

export async function setContestOverrideAsAdmin(admin: Admin, key: string, name: string, allow: boolean) {
  const current = await readContestFilterUncached();
  const rest = current.allowedIds.filter((k) => k !== key);
  const allowedIds = cleanAllowedIds(allow ? [key, ...rest] : rest);
  await saveContestFilter({ ...current, allowedIds });
  await logAdmin(admin, allow ? "contests.override.allow" : "contests.override.remove", name, key);
}

