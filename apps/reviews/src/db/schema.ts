import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { AudienceRule, FeatureMode, OverrideEffect } from "@pxl/policy";

export const levelEnum = pgEnum("level", ["level_0", "level_1", "level_2"]);
export const difficultyEnum = pgEnum("difficulty", ["too_easy", "just_right", "too_hard"]);
// visible: trainer sees it · held: waiting for an admin (auto-flagged or
// reported) · hidden: an admin decided to keep it from the trainer.
export const commentStatusEnum = pgEnum("comment_status", ["visible", "held", "hidden"]);
export const commentFlagEnum = pgEnum("comment_flag", ["filter", "report"]);

// Semesters: the site is an archive. Every lecture belongs to the semester it
// was made in; exactly one is current. Starting the next one (admin dashboard)
// keeps everything from the old one readable under ?semester=<slug>.
export const semesters = pgTable(
  "semesters",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: text("slug").notNull().unique(),
    name: text("name").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    isCurrent: boolean("is_current").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("semesters_one_current_idx").on(t.isCurrent).where(sql`${t.isCurrent}`)],
);

export const trainers = pgTable(
  "trainers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    // Login for the trainer portal. Set by an admin; the trainer picks a
    // password through a one-time invite link.
    email: text("email").unique(),
    passwordHash: text("password_hash"),
    inviteTokenHash: text("invite_token_hash"),
    inviteExpiresAt: timestamp("invite_expires_at", { withTimezone: true }),
    // Bumped to log a trainer out everywhere (revoke / password change).
    sessionVersion: integer("session_version").notNull().default(0),
    active: boolean("active").notNull().default(true),
    // Ephemeral test trainer (null = real trainer).
    testExpiresAt: timestamp("test_expires_at", { withTimezone: true }),
    testGroupId: uuid("test_group_id"),
    // Soft-delete timestamp (null = active; non-null = in Trash, auto-purged after 30 days).
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("trainers_deleted_idx").on(t.deletedAt).where(sql`${t.deletedAt} is not null`)],
);

export const lectures = pgTable(
  "lectures",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    trainerId: uuid("trainer_id")
      .notNull()
      .references(() => trainers.id, { onDelete: "cascade" }),
    // The semester it was made in (the current one, by the database default).
    semesterId: uuid("semester_id")
      .notNull()
      .default(sql`current_semester_id()`)
      .references(() => semesters.id, { onDelete: "restrict" }),
    title: text("title").notNull(),
    level: levelEnum("level").notNull().default("level_0"),
    heldOn: timestamp("held_on", { withTimezone: true }).notNull().defaultNow(),
    // Short code shown at the end of the lecture (and as a QR). Only people
    // in the room get it, which keeps random visitors out of the stats.
    code: text("code").notNull(),
    isOpen: boolean("is_open").notNull().default(true),
    // Reviews stop being accepted after this moment (null = no auto-close).
    closesAt: timestamp("closes_at", { withTimezone: true }),
    // Head count entered by the committee; used to flag ballot-stuffing.
    attendance: integer("attendance"),
    // Reviews turned away because the lecture already had as many reviews as
    // attendees. A high number exposes an attendance count set too low.
    blockedReviews: integer("blocked_reviews").notNull().default(0),
    // Denormalized count of stored reviews so submitReview caps atomically without COUNT(*).
    reviewCount: integer("review_count").notNull().default(0),
    // Soft-delete timestamp (null = active; non-null = in Trash, auto-purged after 30 days).
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("lectures_code_idx").on(t.code),
    index("lectures_trainer_idx").on(t.trainerId),
    index("lectures_semester_idx").on(t.semesterId),
    index("lectures_semester_trainer_held_idx").on(t.semesterId, t.trainerId, t.heldOn.desc()),
    index("lectures_open_idx").on(t.closesAt).where(sql`${t.isOpen} and ${t.attendance} is not null`),
    index("lectures_deleted_idx").on(t.deletedAt).where(sql`${t.deletedAt} is not null`),
  ],
);

export const reviews = pgTable(
  "reviews",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    lectureId: uuid("lecture_id")
      .notNull()
      .references(() => lectures.id, { onDelete: "cascade" }),
    clarity: integer("clarity").notNull(),
    pace: integer("pace").notNull(),
    interactivity: integer("interactivity").notNull(),
    overall: integer("overall").notNull(),
    difficulty: difficultyEnum("difficulty").notNull(),
    liked: text("liked"),
    improve: text("improve"),
    commentStatus: commentStatusEnum("comment_status").notNull().default("visible"),
    // Why it was held, so admins know whether the filter or the trainer raised it.
    commentFlag: commentFlagEnum("comment_flag"),
    // HMAC(secret, anonymous-device-id + lecture-id). Lets us reject a second
    // review from the same browser without ever storing who the reviewer is.
    submissionKey: text("submission_key").notNull(),
    // Day precision only: exact times could be matched to who left the room when.
    createdOn: timestamp("created_on", { withTimezone: true, mode: "date" }).notNull(),
    // Soft-delete timestamp set when an admin moves a review to Trash (never tied to reviewer).
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("reviews_submission_idx").on(t.lectureId, t.submissionKey),
    index("reviews_held_idx").on(t.lectureId).where(sql`${t.commentStatus} = 'held'`),
    index("reviews_deleted_idx").on(t.deletedAt).where(sql`${t.deletedAt} is not null`),
  ],
);

// Fixed-window counters for rate limiting. `bucket` is HMAC(scope + network +
// window), so no IP address is ever stored, and rows expire with their window.
export const rateLimits = pgTable(
  "rate_limits",
  {
    bucket: text("bucket").primaryKey(),
    count: integer("count").notNull().default(0),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [index("rate_limits_expires_idx").on(t.expiresAt)],
);

// Committee members. Each has their own login; the shared ADMIN_PASSWORD is
// only used once, to create the first admin.
export const admins = pgTable("admins", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash"),
  inviteTokenHash: text("invite_token_hash"),
  inviteExpiresAt: timestamp("invite_expires_at", { withTimezone: true }),
  sessionVersion: integer("session_version").notNull().default(0),
  active: boolean("active").notNull().default(true),
  // Ephemeral test admin (null = real admin).
  testExpiresAt: timestamp("test_expires_at", { withTimezone: true }),
  testGroupId: uuid("test_group_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const actorTypeEnum = pgEnum("actor_type", ["admin", "trainer"]);

// Who did what, for the admin activity log. Student reviews are never logged
// (anonymity), and no IP addresses are stored.
export const auditLog = pgTable(
  "audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    actorType: actorTypeEnum("actor_type").notNull(),
    actorId: uuid("actor_id"),
    // Snapshot, so the log still reads correctly after renames/deletions.
    actorName: text("actor_name").notNull(),
    action: text("action").notNull(),
    targetType: text("target_type"),
    targetId: text("target_id"),
    targetLabel: text("target_label"),
    // The trainer an entry concerns (as actor or target), for per-trainer views.
    trainerId: uuid("trainer_id"),
    details: jsonb("details").$type<Record<string, unknown>>(),
  },
  (t) => [
    index("audit_log_at_idx").on(t.at),
    index("audit_log_trainer_idx").on(t.trainerId),
    index("audit_log_trainer_at_idx").on(t.trainerId, t.at.desc()),
  ],
);

/** Intercepted side effects from ephemeral test accounts in Reviews. */
export const testReactions = pgTable(
  "test_reactions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    testGroupId: uuid("test_group_id").notNull(),
    kind: text("kind").notNull(), // "admin" | "email" | "moderation" | "sandbox"
    action: text("action").notNull(),
    summary: text("summary").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("reviews_test_reactions_group_idx").on(t.testGroupId, t.at)],
);

export const roles = pgTable(
  "roles",
  {
    slug: text("slug").primaryKey(),
    name: text("name").notNull(),
    description: text("description"),
    color: text("color").notNull().default("bg-panel text-ink"),
    isSystem: boolean("is_system").notNull().default(false),
    isSuper: boolean("is_super").notNull().default(false),
    capabilities: text("capabilities").array().notNull().default([]),
    priority: integer("priority").notNull().default(10),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("roles_deleted_idx").on(t.deletedAt).where(sql`${t.deletedAt} is not null`)],
);

export const adminRoles = pgTable(
  "admin_roles",
  {
    adminId: uuid("admin_id")
      .notNull()
      .references(() => admins.id, { onDelete: "cascade" }),
    roleSlug: text("role_slug")
      .notNull()
      .references(() => roles.slug, { onDelete: "cascade", onUpdate: "cascade" }),
    assignedBy: uuid("assigned_by").references(() => admins.id, { onDelete: "set null" }),
    assignedAt: timestamp("assigned_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.adminId, t.roleSlug] }),
    index("admin_roles_role_idx").on(t.roleSlug),
  ],
);

export const featurePolicies = pgTable("feature_policies", {
  key: text("key").primaryKey(),
  mode: text("mode").$type<FeatureMode>().notNull().default("enabled"),
  audience: jsonb("audience").$type<AudienceRule>().notNull().default({}),
  startsAt: timestamp("starts_at", { withTimezone: true }),
  endsAt: timestamp("ends_at", { withTimezone: true }),
  message: text("message"),
  navVisible: boolean("nav_visible").notNull().default(true),
  updatedBy: uuid("updated_by").references(() => admins.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const featureActorOverrides = pgTable(
  "feature_actor_overrides",
  {
    actorType: actorTypeEnum("actor_type").notNull(),
    actorId: uuid("actor_id").notNull(),
    featureKey: text("feature_key").notNull(),
    effect: text("effect").$type<OverrideEffect>().notNull(),
    note: text("note"),
    updatedBy: uuid("updated_by").references(() => admins.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.actorType, t.actorId, t.featureKey] }),
    index("feature_actor_overrides_feature_idx").on(t.featureKey),
  ],
);

export const policySyncCache = pgTable("policy_sync_cache", {
  app: text("app").primaryKey(),
  version: bigint("version", { mode: "number" }).notNull().default(0),
  etag: text("etag"),
  token: text("token").notNull(),
  syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Consumed one-time Arena SSO nonces for replay protection (pruned opportunistically). */
export const ssoNonces = pgTable(
  "sso_nonces",
  {
    nonce: text("nonce").primaryKey(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("sso_nonces_expires_at_idx").on(t.expiresAt)],
);

export type Admin = typeof admins.$inferSelect;
export type Semester = typeof semesters.$inferSelect;
export type AuditEntry = typeof auditLog.$inferSelect;
export type Trainer = typeof trainers.$inferSelect;
export type Lecture = typeof lectures.$inferSelect;
export type Review = typeof reviews.$inferSelect;

