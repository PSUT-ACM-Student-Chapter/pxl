import type { PolicySnapshot } from "@pxl/policy";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/** Host-only Analytics staff sessions issued after verified Arena SSO handoff. */
export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tokenHash: text("token_hash").notNull().unique(),
    userId: text("user_id").notNull(),
    email: text("email").notNull(),
    name: text("name").notNull(),
    handle: text("handle"),
    isSuper: boolean("is_super").notNull().default(false),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("sessions_expires_idx").on(t.expiresAt), index("sessions_email_idx").on(t.email)],
);

/** Centrally synced PolicySnapshot pulled from PXL Arena (`GET /api/policy/snapshot?app=analytics`). */
export const policySyncCache = pgTable("policy_sync_cache", {
  id: text("id").primaryKey(), // singleton row "default"
  version: integer("version").notNull(),
  etag: text("etag").notNull(),
  snapshot: jsonb("snapshot").$type<PolicySnapshot>().notNull(),
  syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Saved custom & shared analytics dashboards. */
export const dashboards = pgTable(
  "dashboards",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: text("slug").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    ownerUserId: text("owner_user_id").notNull(),
    ownerHandle: text("owner_handle"),
    visibility: text("visibility", { enum: ["private", "shared"] }).notNull().default("private"),
    defaultRange: text("default_range").notNull().default("30d"),
    globalFilters: jsonb("global_filters").$type<Record<string, string>>().notNull().default({}),
    discordWebhookUrl: text("discord_webhook_url"),
    digestEnabled: boolean("digest_enabled").notNull().default(false),
    digestDayOfWeek: integer("digest_day_of_week").notNull().default(0), // 0 = Sunday
    digestHourUtc: integer("digest_hour_utc").notNull().default(15),
    lastDigestAt: timestamp("last_digest_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("dashboards_slug_idx").on(t.slug),
    index("dashboards_owner_idx").on(t.ownerUserId),
    index("dashboards_visibility_idx").on(t.visibility),
  ],
);

/** Individual chart, KPI, funnel, or table widgets pinned to a saved dashboard. */
export const dashboardWidgets = pgTable(
  "dashboard_widgets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    dashboardId: uuid("dashboard_id")
      .notNull()
      .references(() => dashboards.id, { onDelete: "cascade" }),
    position: integer("position").notNull().default(0),
    span: integer("span").notNull().default(1), // 1 = half-width, 2 = full-width
    title: text("title").notNull(),
    vizType: text("viz_type", {
      enum: ["kpi", "line", "area", "bar", "stacked_bar", "funnel", "table", "dual_overlay"],
    }).notNull(),
    querySpec: jsonb("query_spec").$type<Record<string, unknown>>().notNull(),
    displayOpts: jsonb("display_opts").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("dashboard_widgets_dash_pos_idx").on(t.dashboardId, t.position)],
);

/** Saved HogQL and allowlisted read-only Postgres SQL queries from the Query Lab. */
export const savedQueries = pgTable(
  "saved_queries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    description: text("description"),
    engine: text("engine", { enum: ["hogql", "postgres_arena", "postgres_reviews", "postgres_ide"] }).notNull(),
    queryText: text("query_text").notNull(),
    ownerUserId: text("owner_user_id").notNull(),
    ownerHandle: text("owner_handle"),
    visibility: text("visibility", { enum: ["private", "shared"] }).notNull().default("private"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("saved_queries_owner_idx").on(t.ownerUserId)],
);

/** Mandatory audit trail for every query run through the Visual Builder, Query Lab, or Digests. */
export const queryAuditLog = pgTable(
  "query_audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    actorUserId: text("actor_user_id").notNull(),
    actorHandle: text("actor_handle"),
    engine: text("engine", { enum: ["hogql", "postgres_arena", "postgres_reviews", "postgres_ide"] }).notNull(),
    source: text("source", { enum: ["builder", "lab", "digest"] }).notNull(),
    queryFingerprint: text("query_fingerprint").notNull(),
    queryPreview: text("query_preview").notNull(),
    rowCount: integer("row_count").notNull().default(0),
    durationMs: integer("duration_ms").notNull().default(0),
    cached: boolean("cached").notNull().default(false),
    status: text("status", { enum: ["ok", "error", "timeout"] }).notNull(),
    errorDetail: text("error_detail"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("query_audit_log_created_idx").on(t.createdAt), index("query_audit_log_actor_idx").on(t.actorUserId)],
);
