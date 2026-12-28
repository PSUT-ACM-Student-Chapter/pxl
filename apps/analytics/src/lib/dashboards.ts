import "server-only";
import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, or, sql } from "drizzle-orm";
import { dashboardWidgets, dashboards, db, isDatabaseConfigured } from "@/db";
import type { AnalyticsSessionUser } from "./auth";
import { parseDateRange, type DateRangeId, type VizType, type WidgetQuerySpec } from "./datasets";
import { maskDiscordWebhookUrl } from "./digests-core";
import { getStarterDashboard, isStarterSlug } from "./starter-dashboards";

export type DashboardSummary = {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  ownerUserId: string;
  ownerHandle: string | null;
  visibility: "private" | "shared";
  defaultRange: DateRangeId;
  widgetCount: number;
  updatedAt: string;
  canEdit: boolean;
};

export type DashboardWidgetRecord = {
  id: string;
  position: number;
  span: 1 | 2;
  title: string;
  vizType: VizType;
  querySpec: WidgetQuerySpec;
  displayOpts: Record<string, unknown>;
};

export type DashboardDigestConfig = {
  digestEnabled: boolean;
  digestDayOfWeek: number;
  digestHourUtc: number;
  maskedWebhookUrl: string | null;
  lastDigestAt: string | null;
};

export type DashboardDetail = {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  ownerUserId: string;
  ownerHandle: string | null;
  visibility: "private" | "shared";
  defaultRange: DateRangeId;
  isStarter: boolean;
  canEdit: boolean;
  digest: DashboardDigestConfig;
  widgets: DashboardWidgetRecord[];
};

export function slugifyTitle(title: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 44);
  const suffix = randomBytes(3).toString("hex");
  const candidate = base ? `${base}-${suffix}` : `dashboard-${suffix}`;
  return isStarterSlug(candidate) ? `custom-${candidate}` : candidate;
}

export function canEditDashboard(
  user: AnalyticsSessionUser,
  dashboard: { ownerUserId: string },
): boolean {
  if (user.access.isSuper) return true;
  if (!user.access.capabilities.has("analytics.dashboards")) return false;
  return dashboard.ownerUserId === user.userId;
}

export function canViewDashboard(
  user: AnalyticsSessionUser,
  dashboard: { ownerUserId: string; visibility: "private" | "shared" },
): boolean {
  if (dashboard.visibility === "shared") return true;
  if (user.access.isSuper) return true;
  return dashboard.ownerUserId === user.userId;
}

/** List all custom dashboards visible to the signed-in staff user (owned + shared). */
export async function listAccessibleDashboards(user: AnalyticsSessionUser): Promise<DashboardSummary[]> {
  if (!isDatabaseConfigured()) return [];

  const rows = await db
    .select({
      id: dashboards.id,
      slug: dashboards.slug,
      title: dashboards.title,
      description: dashboards.description,
      ownerUserId: dashboards.ownerUserId,
      ownerHandle: dashboards.ownerHandle,
      visibility: dashboards.visibility,
      defaultRange: dashboards.defaultRange,
      updatedAt: dashboards.updatedAt,
      widgetCount: sql<number>`count(${dashboardWidgets.id})::int`,
    })
    .from(dashboards)
    .leftJoin(dashboardWidgets, eq(dashboardWidgets.dashboardId, dashboards.id))
    .where(
      user.access.isSuper
        ? undefined
        : or(eq(dashboards.ownerUserId, user.userId), eq(dashboards.visibility, "shared")),
    )
    .groupBy(dashboards.id)
    .orderBy(desc(dashboards.updatedAt))
    .limit(100);

  return rows.map((r) => ({
    id: r.id,
    slug: r.slug,
    title: r.title,
    description: r.description,
    ownerUserId: r.ownerUserId,
    ownerHandle: r.ownerHandle,
    visibility: r.visibility,
    defaultRange: parseDateRange(r.defaultRange),
    widgetCount: r.widgetCount ?? 0,
    updatedAt: r.updatedAt.toISOString(),
    canEdit: canEditDashboard(user, r),
  }));
}

/** Load either a built-in starter dashboard or a custom DB dashboard by slug. */
export async function getDashboardBySlug(
  slug: string,
  user: AnalyticsSessionUser,
): Promise<DashboardDetail | null> {
  const starter = getStarterDashboard(slug);
  if (starter) {
    return {
      id: starter.slug,
      slug: starter.slug,
      title: starter.title,
      description: starter.description,
      ownerUserId: "system",
      ownerHandle: "PXL",
      visibility: "shared",
      defaultRange: starter.defaultRange,
      isStarter: true,
      canEdit: false,
      digest: {
        digestEnabled: false,
        digestDayOfWeek: 0,
        digestHourUtc: 15,
        maskedWebhookUrl: null,
        lastDigestAt: null,
      },
      widgets: starter.widgets.map((w, idx) => ({
        id: w.id,
        position: idx,
        span: w.span,
        title: w.title,
        vizType: w.vizType,
        querySpec: w.querySpec,
        displayOpts: w.subtitle ? { subtitle: w.subtitle } : {},
      })),
    };
  }

  if (!isDatabaseConfigured()) return null;

  const [dash] = await db.select().from(dashboards).where(eq(dashboards.slug, slug)).limit(1);
  if (!dash || !canViewDashboard(user, dash)) return null;

  const widgets = await db
    .select()
    .from(dashboardWidgets)
    .where(eq(dashboardWidgets.dashboardId, dash.id))
    .orderBy(asc(dashboardWidgets.position), asc(dashboardWidgets.createdAt));

  return {
    id: dash.id,
    slug: dash.slug,
    title: dash.title,
    description: dash.description,
    ownerUserId: dash.ownerUserId,
    ownerHandle: dash.ownerHandle,
    visibility: dash.visibility,
    defaultRange: parseDateRange(dash.defaultRange),
    isStarter: false,
    canEdit: canEditDashboard(user, dash),
    digest: {
      digestEnabled: dash.digestEnabled,
      digestDayOfWeek: dash.digestDayOfWeek,
      digestHourUtc: dash.digestHourUtc,
      maskedWebhookUrl: canEditDashboard(user, dash) ? maskDiscordWebhookUrl(dash.discordWebhookUrl) : null,
      lastDigestAt: dash.lastDigestAt ? dash.lastDigestAt.toISOString() : null,
    },
    widgets: widgets.map((w) => ({
      id: w.id,
      position: w.position,
      span: w.span === 2 ? 2 : 1,
      title: w.title,
      vizType: w.vizType,
      querySpec: w.querySpec as unknown as WidgetQuerySpec,
      displayOpts: w.displayOpts ?? {},
    })),
  };
}

/** Create an empty custom dashboard or clone one of the built-in starter dashboards. */
export async function createCustomDashboard(
  user: AnalyticsSessionUser,
  input: {
    title: string;
    description?: string;
    visibility?: "private" | "shared";
    defaultRange?: DateRangeId;
    cloneFromStarterSlug?: string;
  },
): Promise<{ id: string; slug: string }> {
  const starter = input.cloneFromStarterSlug ? getStarterDashboard(input.cloneFromStarterSlug) : undefined;
  const title = (input.title.trim() || (starter ? `${starter.title} (Copy)` : "Untitled Dashboard")).slice(0, 80);
  const description = (input.description?.trim() ?? starter?.description ?? "").slice(0, 280) || null;
  const visibility = input.visibility === "shared" ? "shared" : "private";
  const defaultRange = parseDateRange(input.defaultRange ?? starter?.defaultRange ?? "30d");
  const slug = slugifyTitle(title);

  return await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(dashboards)
      .values({
        slug,
        title,
        description,
        ownerUserId: user.userId,
        ownerHandle: user.handle,
        visibility,
        defaultRange,
      })
      .returning({ id: dashboards.id, slug: dashboards.slug });

    if (starter && starter.widgets.length > 0) {
      await tx.insert(dashboardWidgets).values(
        starter.widgets.map((w, idx) => ({
          dashboardId: created.id,
          position: idx,
          span: w.span,
          title: w.title,
          vizType: w.vizType,
          querySpec: w.querySpec as unknown as Record<string, unknown>,
          displayOpts: w.subtitle ? { subtitle: w.subtitle } : {},
        })),
      );
    }

    return created;
  });
}

/** Update dashboard metadata (title, description, visibility, defaultRange). */
export async function updateCustomDashboard(
  slug: string,
  user: AnalyticsSessionUser,
  patch: {
    title?: string;
    description?: string | null;
    visibility?: "private" | "shared";
    defaultRange?: DateRangeId;
  },
): Promise<boolean> {
  const [dash] = await db.select().from(dashboards).where(eq(dashboards.slug, slug)).limit(1);
  if (!dash || !canEditDashboard(user, dash)) return false;

  const updates: Partial<typeof dashboards.$inferInsert> = { updatedAt: new Date() };
  if (patch.title !== undefined) {
    const clean = patch.title.trim().slice(0, 80);
    if (clean) updates.title = clean;
  }
  if (patch.description !== undefined) {
    updates.description = patch.description ? patch.description.trim().slice(0, 280) : null;
  }
  if (patch.visibility === "private" || patch.visibility === "shared") {
    updates.visibility = patch.visibility;
  }
  if (patch.defaultRange !== undefined) {
    updates.defaultRange = parseDateRange(patch.defaultRange);
  }

  await db.update(dashboards).set(updates).where(eq(dashboards.id, dash.id));
  return true;
}

/** Permanently delete a custom dashboard (cascades its widgets). */
export async function deleteCustomDashboard(slug: string, user: AnalyticsSessionUser): Promise<boolean> {
  const [dash] = await db.select().from(dashboards).where(eq(dashboards.slug, slug)).limit(1);
  if (!dash || !canEditDashboard(user, dash)) return false;

  await db.delete(dashboards).where(eq(dashboards.id, dash.id));
  return true;
}

/** Add a widget to an owned/editable custom dashboard (capped at 24 widgets per dashboard). */
export async function addDashboardWidget(
  slug: string,
  user: AnalyticsSessionUser,
  input: {
    title: string;
    vizType: VizType;
    span: 1 | 2;
    querySpec: WidgetQuerySpec;
    subtitle?: string;
  },
): Promise<{ id: string } | { error: string; status: number }> {
  return await db.transaction(async (tx) => {
    const [dash] = await tx
      .select()
      .from(dashboards)
      .where(eq(dashboards.slug, slug))
      .for("update")
      .limit(1);
    if (!dash) return { error: "Dashboard not found.", status: 404 };
    if (!canEditDashboard(user, dash)) return { error: "Not authorized to edit this dashboard.", status: 403 };

    const existing = await tx
      .select({ id: dashboardWidgets.id, position: dashboardWidgets.position })
      .from(dashboardWidgets)
      .where(eq(dashboardWidgets.dashboardId, dash.id))
      .orderBy(desc(dashboardWidgets.position));

    if (existing.length >= 24) {
      return { error: "Dashboards are limited to 24 widgets to stay fast.", status: 400 };
    }

    const nextPos = existing.length > 0 ? existing[0].position + 1 : 0;
    const [created] = await tx
      .insert(dashboardWidgets)
      .values({
        dashboardId: dash.id,
        position: nextPos,
        span: input.span === 2 ? 2 : 1,
        title: input.title.trim().slice(0, 80) || "Untitled Widget",
        vizType: input.vizType,
        querySpec: input.querySpec as unknown as Record<string, unknown>,
        displayOpts: input.subtitle?.trim() ? { subtitle: input.subtitle.trim().slice(0, 160) } : {},
      })
      .returning({ id: dashboardWidgets.id });

    await tx.update(dashboards).set({ updatedAt: new Date() }).where(eq(dashboards.id, dash.id));
    return created;
  });
}

/** Update or reorder a widget on an editable custom dashboard. */
export async function updateDashboardWidget(
  slug: string,
  widgetId: string,
  user: AnalyticsSessionUser,
  patch: {
    title?: string;
    vizType?: VizType;
    span?: 1 | 2;
    querySpec?: WidgetQuerySpec;
    subtitle?: string | null;
    move?: "up" | "down";
  },
): Promise<boolean> {
  return await db.transaction(async (tx) => {
    const [dash] = await tx
      .select()
      .from(dashboards)
      .where(eq(dashboards.slug, slug))
      .for("update")
      .limit(1);
    if (!dash || !canEditDashboard(user, dash)) return false;

    if (patch.move) {
      const all = await tx
        .select({ id: dashboardWidgets.id, position: dashboardWidgets.position })
        .from(dashboardWidgets)
        .where(eq(dashboardWidgets.dashboardId, dash.id))
        .orderBy(asc(dashboardWidgets.position), asc(dashboardWidgets.createdAt));

      const idx = all.findIndex((w) => w.id === widgetId);
      if (idx < 0) return false;
      const swapIdx = patch.move === "up" ? idx - 1 : idx + 1;
      if (swapIdx >= 0 && swapIdx < all.length) {
        const a = all[idx];
        const b = all[swapIdx];
        const posA = a.position === b.position ? idx : a.position;
        const posB = a.position === b.position ? swapIdx : b.position;
        const now = new Date();
        await tx
          .update(dashboardWidgets)
          .set({ position: posB, updatedAt: now })
          .where(and(eq(dashboardWidgets.id, a.id), eq(dashboardWidgets.dashboardId, dash.id)));
        await tx
          .update(dashboardWidgets)
          .set({ position: posA, updatedAt: now })
          .where(and(eq(dashboardWidgets.id, b.id), eq(dashboardWidgets.dashboardId, dash.id)));
      }
      await tx.update(dashboards).set({ updatedAt: new Date() }).where(eq(dashboards.id, dash.id));
      return true;
    }

    const updates: Partial<typeof dashboardWidgets.$inferInsert> = { updatedAt: new Date() };
    if (patch.title !== undefined) {
      const clean = patch.title.trim().slice(0, 80);
      if (clean) updates.title = clean;
    }
    if (patch.vizType !== undefined) updates.vizType = patch.vizType;
    if (patch.span === 1 || patch.span === 2) updates.span = patch.span;
    if (patch.querySpec !== undefined) {
      updates.querySpec = patch.querySpec as unknown as Record<string, unknown>;
    }
    if (patch.subtitle !== undefined) {
      updates.displayOpts = patch.subtitle?.trim() ? { subtitle: patch.subtitle.trim().slice(0, 160) } : {};
    }

    const updated = await tx
      .update(dashboardWidgets)
      .set(updates)
      .where(and(eq(dashboardWidgets.id, widgetId), eq(dashboardWidgets.dashboardId, dash.id)))
      .returning({ id: dashboardWidgets.id });

    if (updated.length === 0) return false;
    await tx.update(dashboards).set({ updatedAt: new Date() }).where(eq(dashboards.id, dash.id));
    return true;
  });
}

export async function deleteDashboardWidget(
  slug: string,
  widgetId: string,
  user: AnalyticsSessionUser,
): Promise<boolean> {
  const [dash] = await db.select().from(dashboards).where(eq(dashboards.slug, slug)).limit(1);
  if (!dash || !canEditDashboard(user, dash)) return false;

  const deleted = await db
    .delete(dashboardWidgets)
    .where(and(eq(dashboardWidgets.id, widgetId), eq(dashboardWidgets.dashboardId, dash.id)))
    .returning({ id: dashboardWidgets.id });

  if (deleted.length === 0) return false;
  await db.update(dashboards).set({ updatedAt: new Date() }).where(eq(dashboards.id, dash.id));
  return true;
}
