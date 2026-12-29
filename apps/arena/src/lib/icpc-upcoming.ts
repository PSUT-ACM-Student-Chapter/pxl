import "server-only";
import { cache } from "react";
import { and, asc, eq, gt, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { db, formResponses, formTeamMembers, forms, icpcContests } from "@/db";
import { evaluateFormAcceptingState } from "./form-capacity";
import { extractStudentIdFromEmail } from "./form-schema";
import { getUserRegisteredIcpcContestMap } from "./icpc-form-sync";
import { getGlobalTtlCache, getIcpcConfigGen } from "./icpc-runtime-cache";
import {
  selectActiveIcpcBanner,
  toUpcomingIcpcContestItem,
  type ActiveIcpcBannerData,
  type RawUpcomingIcpcRow,
  type UpcomingIcpcContestItem,
} from "./icpc-upcoming-rules";

const UPCOMING_CACHE_TTL_MS = 30_000;
const USER_BANNER_CACHE_TTL_MS = 60_000;
const USER_BANNER_CACHE_MAX = 500;

const upcomingRowsCache = getGlobalTtlCache<RawUpcomingIcpcRow[]>("__pxlIcpcUpcomingRows", 8);
const userBannerRegCache = getGlobalTtlCache<ReadonlySet<string>>(
  "__pxlIcpcUserBannerRegSet",
  USER_BANNER_CACHE_MAX,
);

/**
 * Targeted per-user banner registration cache invalidation after a student submits
 * or updates a linked registration form, avoiding a global cache-gen storm.
 */
export function invalidateUserUpcomingBannerCache(userId: string): void {
  if (!userId) return;
  userBannerRegCache.deletePrefix(`u:${userId}:`);
}

const activeResponseCountExpr = sql<number>`count(*) filter (where ${formResponses.attendanceStatus} is distinct from 'declined')::int`;
const activeUserCountExpr = sql<number>`coalesce(sum(case
  when ${formResponses.attendanceStatus} = 'declined' then 0
  when ${formResponses.attendanceDeclineScope} = 'member' then greatest(1, ${formResponses.partySize} - 1)
  else ${formResponses.partySize}
end), 0)::int`;
const rawResponseCountExpr = sql<number>`count(*)::int`;
const rawUserCountExpr = sql<number>`coalesce(sum(${formResponses.partySize}), 0)::int`;

/**
 * Cached 30s singleflight query of scheduled/running non-ended ICPC contests (max 20)
 * joined with non-deleted, non-draft linked Arena Forms. Evaluates true form capacity
 * (`maxResponses`, `maxUsers`, `allowUserCapOverflow`, `reopenOnDecline`, `partySize`)
 * via `evaluateFormAcceptingState` only when a linked open form declares a cap.
 */
async function loadUpcomingIcpcRows(): Promise<RawUpcomingIcpcRow[]> {
  const gen = getIcpcConfigGen();
  return upcomingRowsCache.getOrLoad(
    `upcoming:g${gen}`,
    UPCOMING_CACHE_TTL_MS,
    async () => {
      const baseRows = await db
        .select({
          id: icpcContests.id,
          slug: icpcContests.slug,
          shortCode: icpcContests.shortCode,
          title: icpcContests.title,
          status: icpcContests.status,
          participantMode: icpcContests.participantMode,
          registrationMode: icpcContests.registrationMode,
          promoteInBanner: icpcContests.promoteInBanner,
          startsAt: icpcContests.startsAt,
          endsAt: icpcContests.endsAt,
          linkedFormId: forms.id,
          linkedFormSlug: forms.slug,
          linkedFormStatus: forms.status,
          linkedFormClosesAt: forms.closesAt,
          linkedFormMaxResponses: forms.maxResponses,
          linkedFormMaxUsers: forms.maxUsers,
          linkedFormAllowOverflow: forms.allowUserCapOverflow,
          linkedFormSchema: forms.schema,
        })
        .from(icpcContests)
        .leftJoin(
          forms,
          and(eq(forms.id, icpcContests.sourceFormId), isNull(forms.deletedAt), ne(forms.status, "draft")),
        )
        .where(and(inArray(icpcContests.status, ["scheduled", "running"]), gt(icpcContests.endsAt, new Date())))
        .orderBy(asc(icpcContests.startsAt))
        .limit(20);

      const cappedFormIds = Array.from(
        new Set(
          baseRows
            .filter(
              (r) =>
                r.linkedFormId &&
                r.linkedFormStatus === "open" &&
                (r.linkedFormMaxResponses !== null || r.linkedFormMaxUsers !== null),
            )
            .map((r) => r.linkedFormId!),
        ),
      );
      const fullFormIds = new Set<string>();
      if (cappedFormIds.length > 0) {
        const counts = await db
          .select({
            formId: formResponses.formId,
            activeN: activeResponseCountExpr,
            activeU: activeUserCountExpr,
            rawN: rawResponseCountExpr,
            rawU: rawUserCountExpr,
          })
          .from(formResponses)
          .where(inArray(formResponses.formId, cappedFormIds))
          .groupBy(formResponses.formId);
        const countByForm = new Map(counts.map((c) => [c.formId, c]));
        const now = new Date();
        for (const r of baseRows) {
          if (!r.linkedFormId || r.linkedFormStatus !== "open") continue;
          if (r.linkedFormMaxResponses === null && r.linkedFormMaxUsers === null) continue;
          const agg = countByForm.get(r.linkedFormId);
          const reopenOnDecline = Boolean(r.linkedFormSchema?.reopenOnDecline);
          const capCounts = agg
            ? reopenOnDecline
              ? { responseCount: agg.activeN, userCount: agg.activeU }
              : { responseCount: agg.rawN, userCount: agg.rawU }
            : { responseCount: 0, userCount: 0 };
          const state = evaluateFormAcceptingState(
            {
              status: r.linkedFormStatus,
              closesAt: r.linkedFormClosesAt,
              maxResponses: r.linkedFormMaxResponses,
              maxUsers: r.linkedFormMaxUsers,
              allowUserCapOverflow: r.linkedFormAllowOverflow,
              schema: r.linkedFormSchema,
            },
            capCounts,
            now,
          );
          if (!state.open && state.reason === "full") {
            fullFormIds.add(r.linkedFormId);
          }
        }
      }

      return baseRows.map((r) => ({
        id: r.id,
        slug: r.slug,
        shortCode: r.shortCode,
        title: r.title,
        status: r.status,
        participantMode: r.participantMode,
        registrationMode: r.registrationMode,
        promoteInBanner: r.promoteInBanner,
        startsAt: r.startsAt,
        endsAt: r.endsAt,
        linkedFormId: r.linkedFormId,
        linkedFormSlug: r.linkedFormSlug,
        linkedFormStatus: r.linkedFormStatus,
        linkedFormClosesAt: r.linkedFormClosesAt,
        linkedFormAtCapacity: Boolean(r.linkedFormId && fullFormIds.has(r.linkedFormId)),
      }));
    },
    () => getIcpcConfigGen() === gen,
  );
}

const listUpcomingIcpcContestsPerRequest = cache(
  async (nowMs: number): Promise<UpcomingIcpcContestItem[]> => {
    const rows = await loadUpcomingIcpcRows();
    const items: UpcomingIcpcContestItem[] = [];
    for (const row of rows) {
      const item = toUpcomingIcpcContestItem(row, nowMs);
      if (item) items.push(item);
    }
    return items;
  },
);

export async function listUpcomingIcpcContests(nowMs: number = Date.now()): Promise<UpcomingIcpcContestItem[]> {
  return listUpcomingIcpcContestsPerRequest(nowMs);
}

/**
 * Find which contests the signed-in user is already registered for — checking
 * indexed `icpc_team_members`, `form_team_members`, and `form_responses(form_id, user_id)`
 * first, and only falling back to JSONB studentId lookup on linked forms not yet matched.
 */
async function resolveUserRegisteredIds(
  user: { id: string; email: string; studentId?: string | null },
  items: readonly UpcomingIcpcContestItem[],
): Promise<ReadonlySet<string>> {
  const contestIds = items.map((i) => i.id);
  const linkedFormIds = Array.from(
    new Set(items.map((i) => i.linkedFormId).filter((id): id is string => Boolean(id))),
  );
  const notDeclined = sql`${formResponses.attendanceStatus} is distinct from 'declined'`;

  const [regMap, directSubs, formTeamRows] = await Promise.all([
    getUserRegisteredIcpcContestMap(user, contestIds),
    linkedFormIds.length > 0
      ? db
          .select({ formId: formResponses.formId })
          .from(formResponses)
          .where(and(inArray(formResponses.formId, linkedFormIds), eq(formResponses.userId, user.id), notDeclined))
      : Promise.resolve([]),
    linkedFormIds.length > 0
      ? db
          .select({ formId: formTeamMembers.formId })
          .from(formTeamMembers)
          .where(and(inArray(formTeamMembers.formId, linkedFormIds), eq(formTeamMembers.userId, user.id)))
      : Promise.resolve([]),
  ]);

  const submittedFormIds = new Set<string>([
    ...directSubs.map((r) => r.formId),
    ...formTeamRows.map((r) => r.formId),
  ]);

  const registeredIds = new Set<string>(regMap.keys());
  for (const item of items) {
    if (item.linkedFormId && submittedFormIds.has(item.linkedFormId)) {
      registeredIds.add(item.id);
    }
  }

  // Only check teammate SID entries in JSONB for linked forms where the user wasn't matched directly.
  const viewerSid = (user.studentId?.trim() || extractStudentIdFromEmail(user.email) || "").toLowerCase();
  const remainingFormIds = Array.from(
    new Set(
      items
        .filter((item) => !registeredIds.has(item.id) && item.linkedFormId)
        .map((item) => item.linkedFormId!),
    ),
  );
  if (viewerSid && remainingFormIds.length > 0) {
    const sidMatches = await db
      .select({ formId: formResponses.formId })
      .from(formResponses)
      .where(
        and(
          inArray(formResponses.formId, remainingFormIds),
          notDeclined,
          or(
            sql`lower(trim(coalesce(${formResponses.answers}->>'q_sid', ''))) = ${viewerSid}`,
            sql`lower(trim(coalesce(${formResponses.answers}->>'q_m2_sid', ''))) = ${viewerSid}`,
            sql`lower(trim(coalesce(${formResponses.answers}->>'q_m3_sid', ''))) = ${viewerSid}`,
          ),
        ),
      );
    const sidMatchedForms = new Set(sidMatches.map((r) => r.formId));
    for (const item of items) {
      if (item.linkedFormId && sidMatchedForms.has(item.linkedFormId)) {
        registeredIds.add(item.id);
      }
    }
  }

  return registeredIds;
}

const getCachedUserRegisteredSet = cache(
  async (
    userId: string,
    userEmail: string,
    studentId: string | null,
    items: readonly UpcomingIcpcContestItem[],
  ): Promise<ReadonlySet<string>> => {
    const gen = getIcpcConfigGen();
    const scopeKey = items.map((i) => i.id).sort().join(",");
    const cacheKey = `u:${userId}:g${gen}:${scopeKey}`;
    return userBannerRegCache.getOrLoad(
      cacheKey,
      USER_BANNER_CACHE_TTL_MS,
      () => resolveUserRegisteredIds({ id: userId, email: userEmail, studentId }, items),
      () => getIcpcConfigGen() === gen,
    );
  },
);

export type UpcomingIcpcContestForUser = UpcomingIcpcContestItem & {
  registered: boolean;
};

export async function listUpcomingIcpcContestsForUser(
  user: { id: string; email: string; studentId?: string | null } | null | undefined,
  nowMs: number = Date.now(),
): Promise<UpcomingIcpcContestForUser[]> {
  const items = await listUpcomingIcpcContests(nowMs);
  if (items.length === 0) return [];
  if (!user) return items.map((item) => ({ ...item, registered: false }));

  const regIds = await getCachedUserRegisteredSet(
    user.id,
    user.email,
    user.studentId ?? null,
    items,
  );
  return items.map((item) => ({
    ...item,
    registered: regIds.has(item.id),
  }));
}

/**
 * Resolve the single highest-priority promoted upcoming ICPC contest banner for `layout.tsx`.
 * - 0 DB queries when no contest is promoted once the 30s cache is warm.
 * - Bounded 60s singleflight per-user cache keyed by `getIcpcCacheGen()` + `user.id`
 *   (invalidated immediately on registration/form submission).
 */
export async function activeIcpcContestBanner(
  user: { id: string; email: string; studentId?: string | null } | null | undefined,
  nowMs: number = Date.now(),
): Promise<ActiveIcpcBannerData | null> {
  const items = await listUpcomingIcpcContests(nowMs);
  const promoted = items.filter((item) => item.promoteInBanner);
  if (promoted.length === 0) return null;

  if (!user) {
    return selectActiveIcpcBanner(promoted, new Set(), nowMs);
  }

  const regIds = await getCachedUserRegisteredSet(
    user.id,
    user.email,
    user.studentId ?? null,
    promoted,
  );
  return selectActiveIcpcBanner(promoted, regIds, nowMs);
}
