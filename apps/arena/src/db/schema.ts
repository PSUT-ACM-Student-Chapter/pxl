import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { ArenaRatingConfig, ContestClassId, ReplayEventPayload } from "@pxl/rating";
import type { CoachingMode, GoalConfig, GoalKind, SoloItemSource, TeamGoalRule, TeamItemSource } from "@/lib/coach-goals-types";
import type { LetterTargets } from "@/lib/coach-stats";
import type { NotifyPrefs } from "@/lib/notify-rules";
import type { AudienceRule, FeatureMode, OverrideEffect } from "@pxl/policy";
import type { HiitAudience, HiitPlacement } from "../lib/hiit-audience";
import type { FormNudgeRecommendedSnapshot, FormTeamMemberSnapshot } from "../lib/form-nudge-engine";
import type { FormAnswers, FormBlockTemplateQuestion, FormSchema } from "../lib/form-schema";
import {
  DEFAULT_IDE_CONTEST_RESTRICTIONS,
  type IdeContestEventMeta,
  type IdeContestRestrictions,
  type IdeContestVerdict,
  type ParticipantAuditSummary,
} from "../lib/ide-contest-rules";
import type { IdeCloudFile, IdeCloudTemplate, IdeCloudTrashItem } from "../lib/ide-workspace";
import type { StoredNavPrefs } from "../lib/nav-quick-access";
import type { DiscordBotAndPetsDetails } from "../lib/wrapped-bot-parse";
import type { CfYearSummary, ClubWrappedPayload, DiscordReplyPartner, PersonalWrappedPayload, WrappedEditionStatus } from "../lib/wrapped-types";

/**
 * Member types ("student", "alumni", "trainer" and any an admin creates, e.g.
 * "guest" or "other-uni"). Shown on profiles and picked when allowlisting.
 */
export const memberKinds = pgTable("member_kinds", {
  slug: text("slug").primaryKey(),
  label: text("label").notNull(),
  description: text("description"),
  // The three original kinds; they can be renamed but not deleted.
  builtIn: boolean("built_in").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull().unique(),
    name: text("name").notNull(),
    kind: text("kind")
      .notNull()
      .default("student")
      .references(() => memberKinds.slug, { onUpdate: "cascade" }),
    isAdmin: boolean("is_admin").notNull().default(false),
    // Developers open part of /admin (DEVELOPER_SECTIONS in src/lib/auth.ts); admins grant it under Members.
    isDeveloper: boolean("is_developer").notNull().default(false),
    // Committee members can create and manage event/registration forms without full admin access.
    isCommittee: boolean("is_committee").notNull().default(false),
    // Intake year, picked by the student (used for batch boards).
    batch: integer("batch"),
    // PSUT student ID extracted from @std.psut.edu.jo email for fast indexed lookups.
    studentId: text("student_id"),
    // Hidden members don't appear on public boards or profiles.
    hidden: boolean("hidden").notNull().default(false),
    banned: boolean("banned").notNull().default(false),
    // Bumped to log a user out everywhere.
    sessionVersion: integer("session_version").notNull().default(0),

    // Codeforces handle, set only after the compile-error check succeeds.
    cfHandle: text("cf_handle"),
    cfHandleLower: text("cf_handle_lower").unique(),
    cfVerifiedAt: timestamp("cf_verified_at", { withTimezone: true }),
    cfRating: integer("cf_rating"),
    cfMaxRating: integer("cf_max_rating"),
    cfRank: text("cf_rank"),
    cfAvatar: text("cf_avatar"),
    cfLastOnline: timestamp("cf_last_online", { withTimezone: true }),
    // Newest Codeforces submission id already processed (incremental sync).
    cfLastSubmissionId: bigint("cf_last_submission_id", { mode: "number" }),
    cfSyncedAt: timestamp("cf_synced_at", { withTimezone: true }),
    // Optional: the member's own Codeforces API key, AES-256-GCM encrypted, so
    // syncs can see their private group / mashup submissions too.
    cfApiKeyEnc: text("cf_api_key_enc"),

    // Up to 3 badge ids the member pinned to the top of their profile.
    showcase: text("showcase").array().notNull().default([]),
    // The shop's cosmetics this member wears, by slot ({ frame: "frame-gold", … }; see shop-catalog.ts).
    equipped: jsonb("equipped").$type<Record<string, string>>().notNull().default({}),
    // Per-cat assigned outfits ({ luna: "shades", socks: "bowtie", whiskers: "random", … }).
    catWardrobe: jsonb("cat_wardrobe").$type<Record<string, string>>().notNull().default({}),
    // Custom home-page block order and hidden blocks (null = follow the committee's global layout in kv).
    homeLayout: jsonb("home_layout").$type<{ order: string[]; hidden: string[] }>(),
    // Per-user navigation preferences (favorites, recent pages, persisted open menu tabs, sidebar collapse).
    navPrefs: jsonb("nav_prefs").$type<StoredNavPrefs>(),
    // Per-user shop preferences: 1 pinned dream item + Mystery Package Rare+ pity counter.
    shopPrefs: jsonb("shop_prefs").$type<{ pinnedItemId?: string | null; packagePity?: number }>(),
    // When badges were last evaluated (null = never: first unlocks are recorded quietly).
    badgesCheckedAt: timestamp("badges_checked_at", { withTimezone: true }),

    // The member's Discord account, linked with /link in the club server (PXL bot).
    discordId: text("discord_id").unique(),
    discordLinkedAt: timestamp("discord_linked_at", { withTimezone: true }),

    // When the member last opened /help: replies newer than this light the dot on "help".
    helpSeenAt: timestamp("help_seen_at", { withTimezone: true }),

    // When the member finished or skipped the /welcome onboarding wizard.
    onboardingCompletedAt: timestamp("onboarding_completed_at", { withTimezone: true }),

    // Per-category notification preferences (in-app, Discord DM, email, muted tracks, fallback).
    notifyPrefs: jsonb("notify_prefs").$type<NotifyPrefs>().notNull().default({}),

    // GIT GUD quests completed in a row (abandoning or letting one expire resets it).
    questCombo: integer("quest_combo").notNull().default(0),

    duelRating: integer("duel_rating").notNull().default(1200),
    duelWins: integer("duel_wins").notNull().default(0),
    duelLosses: integer("duel_losses").notNull().default(0),
    duelDraws: integer("duel_draws").notNull().default(0),

    // Denormalized All-Time PXL Arena Rating (Elo-MMR across Solo ICPC & Tournaments).
    arenaRating: integer("arena_rating"),
    arenaMaxRating: integer("arena_max_rating"),
    arenaMu: doublePrecision("arena_mu"),
    arenaSigma: doublePrecision("arena_sigma"),
    arenaRatedCount: integer("arena_rated_count").notNull().default(0),

    // Denormalized max(solves.solved_at) so boards don't have to scan all solves.
    lastSolvedAt: timestamp("last_solved_at", { withTimezone: true }),

    // Ephemeral test accounts (dev & prod sandbox). Null = real member.
    testExpiresAt: timestamp("test_expires_at", { withTimezone: true }),
    testGroupId: uuid("test_group_id"),

    // Personal IDE starter templates by language ({ cpp?: string, java?: string, python?: string }).
    ideTemplates: jsonb("ide_templates").$type<Partial<Record<"cpp" | "java" | "python", string>>>().notNull().default({}),

    // Club-wide student skill tier & cohort tags editable by committee/trainers for tournament matchmaking.
    skillTier: text("skill_tier", { enum: ["easy", "medium", "hard"] }),
    cohortTags: text("cohort_tags").array().notNull().default([]),

    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("users_rating_idx").on(t.cfRating),
    index("users_arena_rating_idx").on(t.arenaRating).where(sql`${t.arenaRating} IS NOT NULL`),
    index("users_test_expires_idx").on(t.testExpiresAt),
    index("users_student_id_idx").on(t.studentId).where(sql`${t.studentId} IS NOT NULL`),
  ],
);

/** Non-student emails an admin has let in (alumni, trainers, other admins). */
export const allowlist = pgTable("allowlist", {
  email: text("email").primaryKey(),
  kind: text("kind")
    .notNull()
    .default("alumni")
    .references(() => memberKinds.slug, { onUpdate: "cascade" }),
  note: text("note"),
  // Optional: access ends after this (guests, visiting trainers). Null = no end.
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  addedBy: uuid("added_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Shareable invite links that allowlist non-PSUT visitors upon Google sign-in. */
export const allowlistInvites = pgTable(
  "allowlist_invites",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: text("code").notNull().unique(),
    label: text("label").notNull(),
    kind: text("kind")
      .notNull()
      .default("alumni")
      .references(() => memberKinds.slug, { onUpdate: "cascade" }),
    note: text("note"),
    // Optional cap on how many distinct emails may claim this link (null = unlimited).
    maxUses: integer("max_uses"),
    usesCount: integer("uses_count").notNull().default(0),
    // Optional expiry for the link itself (null = link never expires).
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    // Optional access expiry copied to the created allowlist entry (null = permanent).
    accessExpiresAt: timestamp("access_expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("allowlist_invites_created_idx").on(t.createdAt)],
);

/** Audit log of every email that joined through an allowlist invite link. */
export const allowlistInviteRedemptions = pgTable(
  "allowlist_invite_redemptions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    inviteId: uuid("invite_id")
      .notNull()
      .references(() => allowlistInvites.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    redeemedAt: timestamp("redeemed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("allowlist_invite_redemptions_invite_email_idx").on(t.inviteId, t.email),
    index("allowlist_invite_redemptions_invite_idx").on(t.inviteId, t.redeemedAt),
  ],
);

/** An open "submit a compile error to this problem" handle check. One per user. */
export const handleChecks = pgTable("handle_checks", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  handle: text("handle").notNull(),
  contestId: integer("contest_id").notNull(),
  problemIndex: text("problem_index").notNull(),
  problemName: text("problem_name").notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

/**
 * Previous Codeforces handles for a member after annual CF handle changes.
 * Queried only on a primary `users.cfHandleLower` miss so old bookmarks,
 * Discord DMs, and email links redirect cleanly to the current handle.
 */
export const userCfHandleAliases = pgTable(
  "user_cf_handle_aliases",
  {
    handleLower: text("handle_lower").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    handle: text("handle").notNull(),
    renamedAt: timestamp("renamed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("user_cf_handle_aliases_user_idx").on(t.userId)],
);

/** Codeforces problemset, refreshed daily. Used to pick duel problems. */
export const problems = pgTable(
  "problems",
  {
    key: text("key").primaryKey(), // `${contestId}-${index}`
    contestId: integer("contest_id").notNull(),
    index: text("index").notNull(),
    name: text("name").notNull(),
    rating: integer("rating"),
    tags: text("tags").array().notNull().default([]),
  },
  (t) => [index("problems_rating_idx").on(t.rating), index("problems_contest_idx").on(t.contestId)],
);

/**
 * Shared coach-estimated ratings for CF Gym and Private Group problems
 * (display & filtering only; official Arena GP stays tied to official CF ratings).
 */
export const problemRatings = pgTable("problem_ratings", {
  problemKey: text("problem_key").primaryKey(),
  rating: integer("rating").notNull(),
  setBy: uuid("set_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * One row per problem a member has solved (first accepted submission only).
 * Points are fixed when the solve is first seen, from the member's rating then.
 */
export const solves = pgTable(
  "solves",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    problemKey: text("problem_key").notNull(),
    contestId: integer("contest_id").notNull(),
    problemIndex: text("problem_index").notNull(),
    problemName: text("problem_name").notNull(),
    problemRating: integer("problem_rating"),
    tags: text("tags").array().notNull().default([]),
    submissionId: bigint("submission_id", { mode: "number" }).notNull(),
    solvedAt: timestamp("solved_at", { withTimezone: true }).notNull(),
    points: integer("points").notNull(),
    // Only visible with the member's API key (private group / mashup): counted,
    // but its name is never shown publicly.
    private: boolean("private").notNull().default(false),
    // PROGRESS: true = the member says they used hints or the editorial,
    // false = they confirmed it was solo, null = not marked (counts as solo).
    help: boolean("help"),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.problemKey] }),
    index("solves_time_idx").on(t.solvedAt),
    index("solves_user_solved_at_idx").on(t.userId, t.solvedAt.desc()),
    index("solves_problem_key_idx").on(t.problemKey),
  ],
);

/**
 * Rejected tries per member and problem, counted by the sync until the first
 * accepted one (PROGRESS asks "solo?" about solves that took a struggle).
 * `lastSubmissionId` makes counting idempotent when a batch is re-fetched.
 */
export const problemTries = pgTable(
  "problem_tries",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    problemKey: text("problem_key").notNull(),
    wrong: integer("wrong").notNull().default(0),
    firstAt: timestamp("first_at", { withTimezone: true }).notNull(),
    lastSubmissionId: bigint("last_submission_id", { mode: "number" }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.problemKey] }), index("problem_tries_problem_key_idx").on(t.problemKey)],
);

export const ratingChanges = pgTable(
  "rating_changes",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    contestId: integer("contest_id").notNull(),
    contestName: text("contest_name").notNull(),
    rank: integer("rank").notNull(),
    oldRating: integer("old_rating").notNull(),
    newRating: integer("new_rating").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.contestId] }),
    index("rating_changes_time_idx").on(t.at),
    index("rating_changes_user_at_idx").on(t.userId, t.at.desc()),
  ],
);

// pending: waiting for the opponent · active: problem revealed (or about to be)
// finished: decided · declined / cancelled / expired: never started.
export const duelStatusEnum = pgEnum("duel_status", ["pending", "active", "finished", "declined", "cancelled", "expired"]);

export const duels = pgTable(
  "duels",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    challengerId: uuid("challenger_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    opponentId: uuid("opponent_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // Non-null when a 3rd-party host sets up a blind duel between two other players (#696).
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    challengerAcceptedAt: timestamp("challenger_accepted_at", { withTimezone: true }),
    opponentAcceptedAt: timestamp("opponent_accepted_at", { withTimezone: true }),
    status: duelStatusEnum("status").notNull().default("pending"),
    targetRating: integer("target_rating").notNull(),
    durationMin: integer("duration_min").notNull(),
    rated: boolean("rated").notNull().default(true),
    ideContestMode: boolean("ide_contest_mode").notNull().default(false),
    ideStrictMode: boolean("ide_strict_mode").notNull().default(false),

    problemKey: text("problem_key"),
    problemName: text("problem_name"),
    problemRating: integer("problem_rating"),
    problemUrl: text("problem_url"),
    startsAt: timestamp("starts_at", { withTimezone: true }),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    // Only one request at a time polls Codeforces for a duel.
    polledAt: timestamp("polled_at", { withTimezone: true }),

    // CPC scoring per side: time of the accepted submission + rejected tries before it.
    challengerSolvedAt: timestamp("challenger_solved_at", { withTimezone: true }),
    challengerWrong: integer("challenger_wrong").notNull().default(0),
    opponentSolvedAt: timestamp("opponent_solved_at", { withTimezone: true }),
    opponentWrong: integer("opponent_wrong").notNull().default(0),

    winnerId: uuid("winner_id").references(() => users.id, { onDelete: "set null" }),
    // Who resigned, if anyone.
    resignedBy: uuid("resigned_by").references(() => users.id, { onDelete: "set null" }),
    challengerDelta: integer("challenger_delta"),
    opponentDelta: integer("opponent_delta"),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("duels_challenger_idx").on(t.challengerId),
    index("duels_opponent_idx").on(t.opponentId),
    index("duels_status_idx").on(t.status),
    index("duels_opponent_status_created_idx").on(t.opponentId, t.status, t.createdAt),
    index("duels_created_by_status_idx").on(t.createdById, t.status).where(sql`${t.createdById} is not null`),
  ],
);

/** Every judged submission on the duel problem during a duel (the live feed). */
export const duelEvents = pgTable(
  "duel_events",
  {
    submissionId: bigint("submission_id", { mode: "number" }).primaryKey(),
    duelId: uuid("duel_id")
      .notNull()
      .references(() => duels.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    verdict: text("verdict").notNull(),
    passedTests: integer("passed_tests").notNull().default(0),
    at: timestamp("at", { withTimezone: true }).notNull(),
  },
  (t) => [index("duel_events_duel_idx").on(t.duelId)],
);

/** PXL IDE files: a member's code, its stdin and test cases, optionally tied to a Codeforces problem. */
export const codeFiles = pgTable(
  "code_files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    language: text("language").$type<"cpp" | "java" | "python">().notNull().default("cpp"),
    code: text("code").notNull().default(""),
    stdin: text("stdin").notNull().default(""),
    // Sample tests the member pasted: [{ input, expected }].
    tests: jsonb("tests").$type<{ input: string; expected: string }[]>().notNull().default([]),
    problemKey: text("problem_key"),
    // Set when the member shares a read-only link (/ide/s/<token>).
    shareToken: text("share_token").unique(),
    // When set, this file is published to the club templates library (coaches/trainers/admins).
    templateKind: text("template_kind").$type<"template" | "trick" | "cheatsheet" | "starter">(),
    // Soft-delete timestamp (null = active file, non-null = in trash and restorable).
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("code_files_user_idx").on(t.userId, t.updatedAt),
    index("code_files_templates_idx")
      .on(t.updatedAt)
      .where(sql`${t.templateKind} is not null and ${t.shareToken} is not null and ${t.deletedAt} is null`),
  ],
);

/**
 * A Codeforces problem's sample tests, imported by a member pasting the problem
 * page into the PXL IDE. Shared: later files for the problem start with them.
 */
export const problemSamples = pgTable("problem_samples", {
  problemKey: text("problem_key").primaryKey(), // `${contestId}-${index}`, like problems.key
  tests: jsonb("tests").$type<{ input: string; expected: string }[]>().notNull(),
  addedBy: uuid("added_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Ideas and bug reports sent from /help. The committee sets the status and can reply. */
export const feedback = pgTable(
  "feedback",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").$type<"idea" | "bug">().notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    // The page they were on when they opened Help (a path like /ide/…), if any.
    page: text("page"),
    status: text("status").$type<"new" | "planned" | "done" | "declined">().notNull().default("new"),
    // A note from the committee, shown to the sender.
    reply: text("reply"),
    // The GitHub issue an admin opened from it: "pending" while it's being created, then its URL.
    githubIssue: text("github_issue"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("feedback_created_idx").on(t.createdAt),
    index("feedback_user_idx").on(t.userId),
    index("feedback_user_reply_updated_idx").on(t.userId, t.updatedAt).where(sql`${t.reply} is not null`),
  ],
);

/** One row per PXL IDE run, for the per-member run limits and the admin stats. */
export const codeRuns = pgTable(
  "code_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    language: text("language").notNull(),
    tests: integer("tests").notNull().default(1),
    ok: boolean("ok").notNull(),
    ms: integer("ms").notNull(),
    /** Optional canonical problem key (e.g. "1950-C") when launched from an Arena surface. */
    problemKey: text("problem_key"),
    /** Optional Arena origin surface (e.g. "hiit", "gitgud", "training") for cross-app analytics. */
    source: text("source"),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("code_runs_user_at_idx").on(t.userId, t.at),
    index("code_runs_at_idx").on(t.at),
    index("code_runs_problem_at_idx").on(t.problemKey, t.at).where(sql`${t.problemKey} is not null`),
  ],
);

/**
 * Runs from the public online IDE (ide.psutacm.com), counted for the admin stats.
 * `visitor` is an HMAC of the visitor's network address and the day, so no
 * IP address is ever stored and visitors can't be linked across days.
 */
export const publicRuns = pgTable(
  "public_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    visitor: text("visitor").notNull(),
    language: text("language").notNull(),
    ok: boolean("ok").notNull(),
    ms: integer("ms").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("public_runs_at_idx").on(t.at), index("public_runs_visitor_idx").on(t.visitor, t.at)],
);

/** What admins did, newest first in /admin (who, what, to whom). */
export const adminLog = pgTable(
  "admin_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    adminId: uuid("admin_id").references(() => users.id, { onDelete: "set null" }),
    // Who it was at the time, in case the account is deleted later.
    adminLabel: text("admin_label").notNull(),
    action: text("action").notNull(),
    target: text("target"),
    detail: text("detail"),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("admin_log_at_idx").on(t.at)],
);

export const kv = pgTable("kv", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});


/**
 * Members' submissions during official Codeforces rounds (contestant or out of
 * competition only), collected while /live is open. Feeds the live terminal and
 * the unofficial PSUT standings.
 */
export const liveEvents = pgTable(
  "live_events",
  {
    submissionId: bigint("submission_id", { mode: "number" }).primaryKey(),
    contestId: integer("contest_id").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    problemIndex: text("problem_index").notNull(),
    problemName: text("problem_name").notNull(),
    verdict: text("verdict").notNull(),
    passedTests: integer("passed_tests").notNull().default(0),
    // Seconds since the contest started (Codeforces' relativeTimeSeconds).
    relativeSec: integer("relative_sec").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull(),
  },
  (t) => [index("live_events_contest_idx").on(t.contestId, t.at)],
);

/** Official Codeforces rounds (from contest.list), for contest-window badges. */
export const contests = pgTable("contests", {
  id: integer("id").primaryKey(),
  name: text("name").notNull(),
  startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
  durationSec: integer("duration_sec").notNull(),
});

/**
 * Earned badges. `badgeId` is `${family}:${tier}` for automatic badges and
 * `club:${slug}` for badges an admin awarded. `announced` = shown in the feed
 * (false for unlocks found on a member's first evaluation).
 */
/**
 * Shop purchases: one row per member and item, paid in GIT GUD points (the
 * wallet is all-time GP minus these prices; the scoreboards keep counting
 * earned GP, so buying never lowers anyone's rank).
 */
export const purchases = pgTable(
  "purchases",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    itemId: text("item_id").notNull(),
    price: integer("price").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("purchases_user_item_idx").on(t.userId, t.itemId)],
);

/**
 * Repeatable Cat Shop treat feedings, paid in GP (deducted from spendable GP
 * alongside `purchases`, without ever affecting scoreboard earned GP).
 */
export const catFeedings = pgTable(
  "cat_feedings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    catId: text("cat_id").notNull(),
    treatId: text("treat_id").notNull(),
    price: integer("price").notNull(),
    fedAt: timestamp("fed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("cat_feedings_user_idx").on(t.userId, t.fedAt.desc())],
);

export const userBadges = pgTable(
  "user_badges",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    badgeId: text("badge_id").notNull(),
    detail: text("detail"),
    announced: boolean("announced").notNull().default(true),
    awardedBy: uuid("awarded_by").references(() => users.id, { onDelete: "set null" }),
    earnedAt: timestamp("earned_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.badgeId] }), index("user_badges_time_idx").on(t.earnedAt)],
);

/** Badges the committee hands out (Marathon finalist, PCPC team…). */
export const clubBadges = pgTable("club_badges", {
  slug: text("slug").primaryKey(),
  name: text("name").notNull(),
  icon: text("icon").notNull(),
  description: text("description").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Top 3 gitgudders of each finished week / month (`weekStart` = the period start). */
export const weeklyResults = pgTable(
  "weekly_results",
  {
    weekStart: timestamp("week_start", { withTimezone: true }).notNull(),
    scope: text("scope").notNull(), // "gg-week" | "gg-month": GIT GUD GP top 3 for that period
    rank: integer("rank").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    points: integer("points").notNull(),
  },
  (t) => [primaryKey({ columns: [t.weekStart, t.scope, t.rank] })],
);

// active: being worked on · solved: accepted after rolling (GP paid) · abandoned /
// expired: gave up or 7 days passed (combo reset) · void: it turned out to be
// solved before the roll (no GP, combo untouched).
export const questStatusEnum = pgEnum("quest_status", ["active", "solved", "abandoned", "expired", "void"]);

/** GIT GUD quests: a random unsolved problem a member committed to. */
export const quests = pgTable(
  "quests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    status: questStatusEnum("status").notNull().default("active"),
    chosenRating: integer("chosen_rating").notNull(),
    // Top of a rating range ("1400 to 1700"); null = just chosen_rating.
    chosenRatingTo: integer("chosen_rating_to"),
    chosenTag: text("chosen_tag"),
    problemKey: text("problem_key").notNull(),
    problemName: text("problem_name").notNull(),
    problemRating: integer("problem_rating").notNull(),
    tags: text("tags").array().notNull().default([]),
    // The member's Codeforces rating when they rolled (for points and SPEEDRUNNER).
    ratingAtRoll: integer("rating_at_roll"),
    // When the current problem was shown; the speed bonus counts from here.
    rolledAt: timestamp("rolled_at", { withTimezone: true }).notNull().defaultNow(),
    rerolls: integer("rerolls").notNull().default(0),
    // Combo before this quest (sets its multiplier).
    comboBefore: integer("combo_before").notNull().default(0),
    solvedAt: timestamp("solved_at", { withTimezone: true }),
    submissionId: bigint("submission_id", { mode: "number" }),
    gp: integer("gp"),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("quests_one_active_idx").on(t.userId).where(sql`${t.status} = 'active'`),
    index("quests_user_idx").on(t.userId, t.endedAt),
    index("quests_status_solved_at_idx").on(t.status, t.solvedAt),
    index("quests_user_status_solved_at_idx").on(t.userId, t.status, t.solvedAt),
  ],
);

/**
 * GIT GUD points carried over from the old TLE Discord bot (retired 2026-12-07), one row per
 * Discord account. Claiming one gives its member a single solved quest worth `gp` (tle-legacy.ts).
 */
export const tleLegacy = pgTable("tle_legacy", {
  discordId: text("discord_id").primaryKey(),
  // Codeforces handles the bot knew for this account, as typed there.
  handles: text("handles").array().notNull().default([]),
  solved: integer("solved").notNull(),
  gp: integer("gp").notNull(),
  // Deleting the member frees the row again (their quest goes with them).
  claimedBy: uuid("claimed_by").references(() => users.id, { onDelete: "set null" }),
  claimedAt: timestamp("claimed_at", { withTimezone: true }),
});

/** Daily Gud: one problem per tier, the same for all of PSUT, released at 00:00 Amman (08:00 before 2026-10-24). */
export const dailyProblems = pgTable(
  "daily_problems",
  {
    day: text("day").notNull(), // "YYYY-MM-DD" of the release
    tier: integer("tier").notNull(), // 800 · 1200 · 1600 · 2000
    problemKey: text("problem_key").notNull(),
    problemName: text("problem_name").notNull(),
    problemRating: integer("problem_rating").notNull(),
  },
  (t) => [primaryKey({ columns: [t.day, t.tier] })],
);

export const dailySolves = pgTable(
  "daily_solves",
  {
    day: text("day").notNull(),
    tier: integer("tier").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    solvedAt: timestamp("solved_at", { withTimezone: true }).notNull(),
    // Seconds after the release.
    seconds: integer("seconds").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.day, t.tier, t.userId] }),
    index("daily_solves_user_idx").on(t.userId),
    index("daily_solves_user_day_idx").on(t.userId, t.day),
  ],
);

// ---------------------------------------------------------------------------
// Mini Div: a timed mashup contest between members (TLE's ;mashup, upgraded)
// ---------------------------------------------------------------------------

export const minidivStatusEnum = pgEnum("minidiv_status", ["lobby", "running", "finished", "cancelled"]);

export const minidivs = pgTable(
  "minidivs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    hostId: uuid("host_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    status: minidivStatusEnum("status").notNull().default("lobby"),
    problemCount: integer("problem_count").notNull(),
    durationMin: integer("duration_min").notNull(),
    // Problems are picked around the players' average rating + this offset.
    ratingOffset: integer("rating_offset").notNull().default(100),
    tag: text("tag"),
    startsAt: timestamp("starts_at", { withTimezone: true }),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    polledAt: timestamp("polled_at", { withTimezone: true }),
    // Set when it finishes; ties go to the earlier last accepted submission.
    winnerId: uuid("winner_id").references(() => users.id, { onDelete: "set null" }),
    deliveryMode: text("delivery_mode", { enum: ["online", "onsite", "hybrid"] }).notNull().default("online"),
    venue: text("venue"),
    problemSource: text("problem_source", { enum: ["polygon", "codeforces", "links", "mixed"] }).notNull().default("codeforces"),
    playerCount: integer("player_count"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("minidivs_status_idx").on(t.status), index("minidivs_created_at_idx").on(t.createdAt)],
);

export const minidivPlayers = pgTable(
  "minidiv_players",
  {
    minidivId: uuid("minidiv_id")
      .notNull()
      .references(() => minidivs.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // Round-robin polling bookmark.
    polledAt: timestamp("polled_at", { withTimezone: true }),
    joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.minidivId, t.userId] }), index("minidiv_players_user_idx").on(t.userId)],
);

export const minidivProblems = pgTable(
  "minidiv_problems",
  {
    minidivId: uuid("minidiv_id")
      .notNull()
      .references(() => minidivs.id, { onDelete: "cascade" }),
    letter: text("letter").notNull(), // A, B, C…
    problemKey: text("problem_key").notNull(),
    problemName: text("problem_name").notNull(),
    problemRating: integer("problem_rating").notNull(),
    vaultProblemId: uuid("vault_problem_id").references((): AnyPgColumn => problemVault.id, { onDelete: "set null" }),
    manifestSha256: text("manifest_sha256"),
    judgeSpecHash: text("judge_spec_hash"),
    statementPdfHash: text("statement_pdf_hash"),
    timeLimitMs: integer("time_limit_ms").notNull().default(2000),
    memoryLimitMb: integer("memory_limit_mb").notNull().default(256),
  },
  (t) => [
    primaryKey({ columns: [t.minidivId, t.letter] }),
    index("minidiv_problems_vault_idx").on(t.vaultProblemId),
  ],
);

/** Every judged Codeforces submission on a Mini Div problem during the round. */
export const minidivEvents = pgTable(
  "minidiv_events",
  {
    submissionId: bigint("submission_id", { mode: "number" }).primaryKey(),
    minidivId: uuid("minidiv_id")
      .notNull()
      .references(() => minidivs.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    letter: text("letter").notNull(),
    verdict: text("verdict").notNull(),
    passedTests: integer("passed_tests").notNull().default(0),
    at: timestamp("at", { withTimezone: true }).notNull(),
  },
  (t) => [index("minidiv_events_idx").on(t.minidivId)],
);

/** Native Polygon submissions judged by pxl-worker for Polygon-backed Mini Divs. */
export const minidivSubmissions = pgTable(
  "minidiv_submissions",
  {
    id: text("id").primaryKey(), // ULID
    minidivId: uuid("minidiv_id")
      .notNull()
      .references(() => minidivs.id, { onDelete: "cascade" }),
    letter: text("letter").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    language: text("language", { enum: ["cpp", "java", "python"] }).notNull().default("cpp"),
    sourceCode: text("source_code").notNull(),
    verdict: text("verdict").notNull().default("PENDING"),
    maxRuntimeMs: integer("max_runtime_ms"),
    maxMemoryKb: integer("max_memory_kb"),
    passedTests: integer("passed_tests").notNull().default(0),
    totalTests: integer("total_tests").notNull().default(0),
    compileOutput: text("compile_output"),
    jobId: text("job_id"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
    judgedAt: timestamp("judged_at", { withTimezone: true }),
  },
  (t) => [
    index("minidiv_subs_minidiv_idx").on(t.minidivId, t.submittedAt),
    index("minidiv_subs_user_idx").on(t.minidivId, t.userId, t.submittedAt),
  ],
);

// ---------------------------------------------------------------------------
// Training (TLE's ;training): an adaptive ladder. Solve → next problem +100,
// skip → −100. Survival has 3 lives; timed modes give a clock per problem.
// ---------------------------------------------------------------------------

export const trainingModeEnum = pgEnum("training_mode", ["infinite", "survival", "timed15", "timed30", "timed60"]);

export const trainings = pgTable(
  "trainings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    mode: trainingModeEnum("mode").notNull(),
    active: boolean("active").notNull().default(true),
    score: integer("score").notNull().default(0),
    // null = unlimited (infinite mode).
    lives: integer("lives"),
    // Seconds on the clock for the current problem (timed modes).
    timeLeftSec: integer("time_left_sec"),
    rating: integer("rating").notNull(),
    peakRating: integer("peak_rating").notNull(),
    problemKey: text("problem_key").notNull(),
    problemName: text("problem_name").notNull(),
    issuedAt: timestamp("issued_at", { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    // Every problem served in this run, so it never repeats.
    seen: text("seen").array().notNull().default([]),
  },
  (t) => [
    uniqueIndex("trainings_one_active_idx").on(t.userId).where(sql`${t.active}`),
    index("trainings_mode_score_idx").on(t.mode, t.score),
    index("trainings_user_mode_idx").on(t.userId, t.mode, t.score),
  ],
);

// ---------------------------------------------------------------------------
// Training: the club's lecture series per level (tracks: Beginner = level 0,
// Intermediate, Skillful), run once per semester. Tracks are permanent;
// trainers, students, the head of training and every post belong to one
// semester, so each semester stays in the archive when the next one starts
// (/admin → TRAINING → START A NEW SEMESTER). Every member reads everything.
// ---------------------------------------------------------------------------

export const semesters = pgTable(
  "semesters",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // URL id, e.g. "fall-2026".
    slug: text("slug").notNull().unique(),
    name: text("name").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    // Set when the next semester starts.
    endsAt: timestamp("ends_at", { withTimezone: true }),
    // Exactly one semester is current: new trainers, students and posts go there.
    isCurrent: boolean("is_current").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("semesters_one_current_idx").on(t.isCurrent).where(sql`${t.isCurrent}`)],
);

// New rows default to the current semester (a SQL function, see migration 0018).
const semesterId = () =>
  uuid("semester_id")
    .notNull()
    .default(sql`current_semester_id()`)
    .references(() => semesters.id, { onDelete: "restrict" });

/** The head(s) of training of each semester: trainer powers on every track. */
export const semesterHeads = pgTable(
  "semester_heads",
  {
    semesterId: semesterId(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.semesterId, t.userId] })],
);

export const tracks = pgTable("tracks", {
  slug: text("slug").primaryKey(),
  name: text("name").notNull(),
  // Display order (Beginner first); the level shown is position − 1.
  position: integer("position").notNull().default(0),
  description: text("description"),
  // How lectures & resources are ordered on this track: "manual" (position) or "date".
  sortMode: text("sort_mode").$type<"manual" | "date">().notNull().default("manual"),
  // Where PXL posts this track's new lectures (null = not posted).
  discordChannelId: text("discord_channel_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const trackTrainers = pgTable(
  "track_trainers",
  {
    semesterId: semesterId(),
    trackSlug: text("track_slug")
      .notNull()
      .references(() => tracks.slug, { onDelete: "cascade", onUpdate: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.semesterId, t.trackSlug, t.userId] }), index("track_trainers_user_idx").on(t.userId)],
);

export const trackStudents = pgTable(
  "track_students",
  {
    semesterId: semesterId(),
    trackSlug: text("track_slug")
      .notNull()
      .references(() => tracks.slug, { onDelete: "cascade", onUpdate: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // The trainer (or admin) who added them.
    addedBy: uuid("added_by").references(() => users.id, { onDelete: "set null" }),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.semesterId, t.trackSlug, t.userId] }), index("track_students_user_idx").on(t.userId)],
);

export const trackItemKindEnum = pgEnum("track_item_kind", ["lecture", "resource", "announcement"]);

export type TrackLink = { label: string; url: string };
export type TrackItemStatus = "draft" | "scheduled" | "live" | "published";
export type ResourceCategory = "slides" | "video" | "article" | "sheet" | "template" | "book" | "other";
export type TrackProblemRole = "in_class" | "homework" | "bonus";
export type ReviewSummary = {
  responses: number;
  overall: number | null;
  clarity: number | null;
  pace: number | null;
  interactivity: number | null;
  takeaways?: string;
};

export const trackItems = pgTable(
  "track_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    semesterId: semesterId(),
    trackSlug: text("track_slug")
      .notNull()
      .references(() => tracks.slug, { onDelete: "cascade", onUpdate: "cascade" }),
    kind: trackItemKindEnum("kind").notNull(),
    // Lifecycle for lectures/items: drafts stay hidden from students until published.
    status: text("status").$type<TrackItemStatus>().notNull().default("published"),
    // Optional manual order (null falls back to happensAt / createdAt).
    position: integer("position"),
    title: text("title").notNull(),
    body: text("body"),
    // Topic tags (e.g. "binary search", "dp") for filtering and curriculum badges.
    topics: text("topics").array().notNull().default([]),
    // Resource category (slides, video, sheet, template…); null for lectures/announcements.
    category: text("category").$type<ResourceCategory>(),
    // Evergreen resources appear on the track across every semester.
    evergreen: boolean("evergreen").notNull().default(false),
    // Optional: attach a resource directly to a specific lecture.
    lectureId: uuid("lecture_id"),
    // Private trainer/coach planning notes (never shown to students).
    prepNotes: text("prep_notes"),
    // Optional PXL IDE share link or template for live follow-along sessions.
    liveCodeUrl: text("live_code_url"),
    // Optional trainer-selected cat companion ("luna" | "whiskers" | "socks" | "mocha" | "nova") for this lecture.
    lectureCat: text("lecture_cat"),
    // Optional link to reviews.psutacm.com for post-lecture anonymous feedback.
    reviewUrl: text("review_url"),
    // Optional cached/saved anonymous review summary for trainers.
    reviewSummary: jsonb("review_summary").$type<ReviewSummary>(),
    // Slides, recording, problem set… (http/https only).
    links: jsonb("links").$type<TrackLink[]>().notNull().default([]),
    // When a lecture happens (or happened); null for resources and announcements.
    happensAt: timestamp("happens_at", { withTimezone: true }),
    // Set when posted to the track's Discord channel, so drafts aren't announced early.
    announcedAt: timestamp("announced_at", { withTimezone: true }),
    pinned: boolean("pinned").notNull().default(false),
    authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
    // Non-null only for sandboxed lectures/items created for or by a test account group.
    testGroupId: uuid("test_group_id"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("track_items_track_idx").on(t.semesterId, t.trackSlug, t.kind, t.createdAt),
    index("track_items_lecture_idx").on(t.lectureId),
    index("track_items_deleted_idx").on(t.deletedAt).where(sql`${t.deletedAt} is not null`),
  ],
);

/** Students' personal "I finished this lecture" checkmarks. */
export const trackLectureDone = pgTable(
  "track_lecture_done",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    itemId: uuid("item_id")
      .notNull()
      .references(() => trackItems.id, { onDelete: "cascade" }),
    doneAt: timestamp("done_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.itemId] })],
);

/**
 * Problems attached to a lecture (in-class examples, homework, bonus).
 * Supports public CF, CF Gym, CF Private Group, and external judge links,
 * plus progressive click-to-reveal hints.
 */
export const trackProblems = pgTable(
  "track_problems",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    itemId: uuid("item_id")
      .notNull()
      .references(() => trackItems.id, { onDelete: "cascade" }),
    position: integer("position").notNull().default(0),
    role: text("role").$type<TrackProblemRole>().notNull().default("homework"),
    url: text("url").notNull(),
    // Parsed `${contestId}-${index}` for CF / Gym / Group problems; null for external judges.
    problemKey: text("problem_key"),
    contestId: integer("contest_id"),
    groupCode: text("group_code"),
    title: text("title").notNull(),
    rating: integer("rating"),
    note: text("note"),
    // Progressive hints shown one click at a time.
    hints: jsonb("hints").$type<string[]>().notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("track_problems_item_idx").on(t.itemId, t.position),
    index("track_problems_key_idx").on(t.problemKey),
  ],
);

/** Manual solved checkmarks for external or unsynced private-group lecture problems. */
export const trackProblemChecks = pgTable(
  "track_problem_checks",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    trackProblemId: uuid("track_problem_id")
      .notNull()
      .references(() => trackProblems.id, { onDelete: "cascade" }),
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.trackProblemId] })],
);

/** Reusable Markdown note templates created by trainers (personal or shared across all trainers). */
export const trackTemplates = pgTable(
  "track_templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    kind: text("kind").$type<"lecture" | "resource">().notNull().default("lecture"),
    body: text("body").notNull(),
    shared: boolean("shared").notNull().default(true),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("track_templates_deleted_idx").on(t.deletedAt).where(sql`${t.deletedAt} is not null`)],
);



// ---------------------------------------------------------------------------
// Coaching: members coach each other in a tree. Each member has
// at most one active coach and may coach others at the same time; there are
// no loops (checked in coaching.ts). Approval, the pool, stars and offers are
// live state and go with the member; pairs and everything hanging off them
// are the archive and survive a deleted account (set null, never cascade).
// ---------------------------------------------------------------------------

/** A member who volunteered to coach. Approval lasts across semesters until they leave or are removed. */
export const coaches = pgTable("coaches", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  // How many trainees at once (1–5 picked by the coach, up to 10 by a manager).
  capacity: integer("capacity").notNull().default(2),
  bio: text("bio"),
  // Opt-in availability toggles (any approved coach can coach 1:1, teams, or both).
  acceptsSolo: boolean("accepts_solo").notNull().default(true),
  acceptsTeams: boolean("accepts_teams").notNull().default(false),
  // Null while waiting for a manager.
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  approvedBy: uuid("approved_by").references(() => users.id, { onDelete: "set null" }),
  // Set when they stop coaching or are removed; volunteering again needs approving again.
  leftAt: timestamp("left_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Members looking for a coach, until they're paired or leave. */
export const coachPool = pgTable("coach_pool", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  note: text("note"),
  joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
});

/** A member in the pool starred a coach they'd like. */
export const coachStars = pgTable(
  "coach_stars",
  {
    traineeId: uuid("trainee_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    coachId: uuid("coach_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.traineeId, t.coachId] }), index("coach_stars_coach_idx").on(t.coachId)],
);

export const coachOfferStatusEnum = pgEnum("coach_offer_status", ["pending", "accepted", "declined", "withdrawn"]);

export const coachOffers = pgTable(
  "coach_offers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    coachId: uuid("coach_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    traineeId: uuid("trainee_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    status: coachOfferStatusEnum("status").notNull().default("pending"),
    message: text("message"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("coach_offers_one_pending_idx").on(t.coachId, t.traineeId).where(sql`${t.status} = 'pending'`),
    index("coach_offers_trainee_idx").on(t.traineeId, t.status),
  ],
);

/** A coach and a trainee (`mode = "paired"`), or a student's self-coach plan (`mode = "self"`, `coachId = null`). */
export const coachings = pgTable(
  "coachings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Null for self-coach plans, or once that member's account was deleted.
    coachId: uuid("coach_id").references(() => users.id, { onDelete: "set null" }),
    traineeId: uuid("trainee_id").references(() => users.id, { onDelete: "set null" }),
    mode: text("mode").$type<CoachingMode>().notNull().default("paired"),
    // The semester it started in (for the archive and the new-semester question).
    startedSemesterId: uuid("started_semester_id")
      .notNull()
      .default(sql`current_semester_id()`)
      .references(() => semesters.id, { onDelete: "restrict" }),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    endedBy: uuid("ended_by").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [
    uniqueIndex("coachings_one_paired_idx").on(t.traineeId).where(sql`${t.endedAt} is null and ${t.mode} = 'paired'`),
    uniqueIndex("coachings_one_self_idx").on(t.traineeId).where(sql`${t.endedAt} is null and ${t.mode} = 'self'`),
    index("coachings_coach_idx").on(t.coachId),
  ],
);

export const coachingSideEnum = pgEnum("coaching_side", ["coach", "trainee"]);
export const coachingAnswerEnum = pgEnum("coaching_answer", ["keep", "end"]);

/** Each side's answer to "keep coaching together this semester?" for a pair from an earlier semester. */
export const coachingRenewals = pgTable(
  "coaching_renewals",
  {
    coachingId: uuid("coaching_id")
      .notNull()
      .references(() => coachings.id, { onDelete: "cascade" }),
    semesterId: uuid("semester_id")
      .notNull()
      .references(() => semesters.id, { onDelete: "restrict" }),
    side: coachingSideEnum("side").notNull(),
    answer: coachingAnswerEnum("answer").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.coachingId, t.semesterId, t.side] })],
);

/**
 * A training block: a named stretch of 14–28 days (Amman dates, both ends
 * included) that the coach groups problems and goals into. A pair's blocks
 * never overlap (checked in coaching.ts).
 */
export const coachBlocks = pgTable(
  "coach_blocks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    coachingId: uuid("coaching_id")
      .notNull()
      .references(() => coachings.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    startsOn: date("starts_on").notNull(),
    endsOn: date("ends_on").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("coach_blocks_coaching_idx").on(t.coachingId, t.startsOn)],
);

/**
 * Every judged submission of a member while they have a coach (backfilled
 * once per pair), for training rules and dashboards. Codeforces data, like
 * `solves`: kept after the pair ends.
 */
export const coachSubmissions = pgTable(
  "coach_submissions",
  {
    submissionId: bigint("submission_id", { mode: "number" }).primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    contestId: integer("contest_id").notNull(),
    problemKey: text("problem_key").notNull(),
    verdict: text("verdict").notNull(),
    passedTests: integer("passed_tests").notNull(),
    participantType: text("participant_type").notNull(),
    // Seconds into the contest; null for practice.
    relativeSec: integer("relative_sec"),
    at: timestamp("at", { withTimezone: true }).notNull(),
  },
  (t) => [index("coach_submissions_user_at_idx").on(t.userId, t.at), index("coach_submissions_user_contest_idx").on(t.userId, t.contestId)],
);

/**
 * A training rule the coach switched on for a pair (`stretch` or `minimum`,
 * see coach-stats.ts). Each rule runs By Rating (`targets` null) or By Letter
 * (`targets` non-empty). No row means off; results are computed when read.
 * Only contests after `on_since` count (null = off).
 */
export const coachRules = pgTable(
  "coach_rules",
  {
    coachingId: uuid("coaching_id")
      .notNull()
      .references(() => coachings.id, { onDelete: "cascade" }),
    rule: text("rule").notNull(),
    count: integer("count").notNull(),
    offset: integer("offset").notNull(),
    days: integer("days").notNull(),
    onSince: timestamp("on_since", { withTimezone: true }),
    // Per-division target letters for the `letter` rule (e.g. { div2: "C", div3: "E" }); null for other rules.
    targets: jsonb("targets").$type<LetterTargets>(),
  },
  (t) => [primaryKey({ columns: [t.coachingId, t.rule] })],
);

/**
 * A problem or plain link (its URL is the key) assigned by a coach (`source = "coach"`)
 * or added by the trainee themselves (`source = "self"`). Self items never trigger coach overdue flags.
 */
export const coachAssignments = pgTable(
  "coach_assignments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    coachingId: uuid("coaching_id")
      .notNull()
      .references(() => coachings.id, { onDelete: "cascade" }),
    problemKey: text("problem_key").notNull(),
    name: text("name").notNull(),
    rating: integer("rating"),
    tags: text("tags").array().notNull().default([]),
    note: text("note"),
    dueAt: timestamp("due_at", { withTimezone: true }),
    assignedAt: timestamp("assigned_at", { withTimezone: true }).notNull().defaultNow(),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    // The training block it belongs to, if any (deleting an upcoming block leaves it in none).
    blockId: uuid("block_id").references(() => coachBlocks.id, { onDelete: "set null" }),
    // When the trainee pressed START: hints unlock from here and can't be edited after.
    startedAt: timestamp("started_at", { withTimezone: true }),
    // The learning plan item it practises (TOPICS), if any.
    topicId: uuid("topic_id").references((): AnyPgColumn => coachTopics.id, { onDelete: "set null" }),
    // A Codeforces group problem's group: it only opens under /group/<code>/ (null for every other problem).
    groupCode: text("group_code"),
    // Where the coach moved it in its list (null until they first reorder; nulls sort first, newest on top).
    position: integer("position"),
    // When the trainee marked a plain link done (always null for problems: their solves decide).
    doneAt: timestamp("done_at", { withTimezone: true }),
    source: text("source").$type<SoloItemSource>().notNull().default("coach"),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [index("coach_assignments_coaching_idx").on(t.coachingId, t.assignedAt)],
);

// Up to 3 hints the coach writes on an assignment, each unlocking `after_min`
// minutes after the previous one (the first after START).
export const coachHints = pgTable(
  "coach_hints",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    assignmentId: uuid("assignment_id")
      .notNull()
      .references(() => coachAssignments.id, { onDelete: "cascade" }),
    position: smallint("position").notNull(),
    body: text("body").notNull(),
    afterMin: integer("after_min").notNull(),
    openedAt: timestamp("opened_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("coach_hints_assignment_position_idx").on(t.assignmentId, t.position)],
);

export const coachGoalKindEnum = pgEnum("coach_goal_kind", [
  "rating",
  "solves",
  "tle",
  "hiit",
  "contests",
  "streak",
  "gitgud",
  "track",
  "study_time",
  "custom",
]);

export const coachGoals = pgTable(
  "coach_goals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    coachingId: uuid("coaching_id")
      .notNull()
      .references(() => coachings.id, { onDelete: "cascade" }),
    kind: coachGoalKindEnum("kind").notNull(),
    title: text("title").notNull(),
    // Numeric target for measurable goals (null for custom goals).
    target: integer("target"),
    // Legacy TLE CP-31 range columns (kept in sync with config.tleFrom / config.tleTo).
    tleFrom: integer("tle_from"),
    tleTo: integer("tle_to"),
    // Extensible JSONB config for HIIT, filtered solves, contests, streaks, gitgud, tracks, etc.
    config: jsonb("config").$type<GoalConfig>(),
    source: text("source").$type<SoloItemSource>().notNull().default("coach"),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    dueAt: timestamp("due_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    // Ticked by hand (custom goals).
    doneAt: timestamp("done_at", { withTimezone: true }),
    blockId: uuid("block_id").references(() => coachBlocks.id, { onDelete: "set null" }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    index("coach_goals_coaching_idx").on(t.coachingId),
    index("coach_goals_deleted_idx").on(t.deletedAt).where(sql`${t.deletedAt} is not null`),
  ],
);

// The pair's learning plan (TOPICS): what the coach wants the trainee to learn, in order.
export const coachTopics = pgTable(
  "coach_topics",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    coachingId: uuid("coaching_id")
      .notNull()
      .references(() => coachings.id, { onDelete: "cascade" }),
    // Optional: which training block this topic is scheduled in (null = backlog / unscheduled).
    blockId: uuid("block_id").references(() => coachBlocks.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    link: text("link"),
    note: text("note"),
    status: text("status", { enum: ["todo", "learning", "done"] }).notNull().default("todo"),
    // Who set the status last (the trainee or the coach), and when.
    statusBy: uuid("status_by").references(() => users.id, { onDelete: "set null" }),
    statusAt: timestamp("status_at", { withTimezone: true }),
    position: integer("position").notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("coach_topics_coaching_idx").on(t.coachingId, t.position),
    index("coach_topics_deleted_idx").on(t.deletedAt).where(sql`${t.deletedAt} is not null`),
  ],
);

/** The coach's private notes on a pair (managers can read them; the trainee never does). */
export const coachNotes = pgTable(
  "coach_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    coachingId: uuid("coaching_id")
      .notNull()
      .references(() => coachings.id, { onDelete: "cascade" }),
    authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
    body: text("body").notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("coach_notes_coaching_idx").on(t.coachingId, t.createdAt),
    index("coach_notes_deleted_idx").on(t.deletedAt).where(sql`${t.deletedAt} is not null`),
  ],
);

// A member's own notebook (coaching v2, phase 7): notes on a problem, general notes and one cheat sheet. Theirs across
// coaches; their current coach and managers read it.
export const traineeNotes = pgTable(
  "trainee_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["problem", "general", "cheatsheet"] }).notNull(),
    problemKey: text("problem_key"),
    body: text("body").notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("trainee_notes_one_cheatsheet_idx").on(t.userId).where(sql`${t.kind} = 'cheatsheet'`),
    index("trainee_notes_user_idx").on(t.userId, t.updatedAt),
    index("trainee_notes_deleted_idx").on(t.deletedAt).where(sql`${t.deletedAt} is not null`),
  ],
);

// The coach's feedback the trainee reads (unlike coach_notes): on a done assignment, or on the pair (no assignment).
export const coachFeedback = pgTable(
  "coach_feedback",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    coachingId: uuid("coaching_id")
      .notNull()
      .references(() => coachings.id, { onDelete: "cascade" }),
    assignmentId: uuid("assignment_id").references(() => coachAssignments.id, { onDelete: "cascade" }),
    authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("coach_feedback_coaching_idx").on(t.coachingId, t.createdAt)],
);

// A chart the coach saved on the pair's DASHBOARD; `count`, `by` and `frame` are checked against coach-stats.ts's lists.
export const coachCharts = pgTable(
  "coach_charts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    coachingId: uuid("coaching_id")
      .notNull()
      .references(() => coachings.id, { onDelete: "cascade" }),
    count: text("count").notNull(),
    by: text("by").notNull(),
    frame: text("frame").notNull(),
    position: integer("position").notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("coach_charts_coaching_idx").on(t.coachingId, t.position),
    index("coach_charts_deleted_idx").on(t.deletedAt).where(sql`${t.deletedAt} is not null`),
  ],
);

// A trainee's study session on one assigned problem or one TOPICS item (coaching polish, phase 5).
export const coachSessions = pgTable(
  "coach_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    coachingId: uuid("coaching_id")
      .notNull()
      .references(() => coachings.id, { onDelete: "cascade" }),
    assignmentId: uuid("assignment_id").references(() => coachAssignments.id, { onDelete: "set null" }),
    topicId: uuid("topic_id").references(() => coachTopics.id, { onDelete: "set null" }),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    // When the unanswered "still there?" DM went out; cleared when the trainee answers.
    checkSentAt: timestamp("check_sent_at", { withTimezone: true }),
    // Ended by the still-there rule, not by the trainee or a solve.
    autoStopped: boolean("auto_stopped").notNull().default(false),
  },
  (t) => [
    // One running session per pair, enforced here and not just in code.
    uniqueIndex("coach_sessions_one_running_idx").on(t.coachingId).where(sql`${t.endedAt} is null`),
    index("coach_sessions_coaching_idx").on(t.coachingId, t.startedAt),
  ],
);

/**
 * In-app notifications and delivery records. Every notification sent through
 * `lib/notify.ts` can land here (if in-app is on) and records which channels
 * delivered it. `dedupeKey` prevents duplicate sends on retries or cron overlaps.
 */
export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    category: text("category").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    url: text("url"),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    dedupeKey: text("dedupe_key"),
    channels: text("channels").array().notNull().default([]),
    readAt: timestamp("read_at", { withTimezone: true }),
    clickedAt: timestamp("clicked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("notifications_user_time_idx").on(t.userId, t.createdAt),
    index("notifications_user_unread_idx").on(t.userId).where(sql`${t.readAt} is null`),
    uniqueIndex("notifications_user_dedupe_idx").on(t.userId, t.dedupeKey).where(sql`${t.dedupeKey} is not null`),
    index("notifications_actor_cat_created_idx").on(t.actorId, t.category, t.createdAt),
    index("notifications_created_at_idx").on(t.createdAt),
  ],
);

/**
 * Lightweight attribution log for notification & Discord-linking funnels:
 * tracks nudge clicks, Discord links (by source), and notification preference upgrades.
 */
export const notificationEvents = pgTable(
  "notification_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** 'discord_nudge_click' | 'discord_linked' | 'prefs_updated' */
    kind: text("kind").notNull(),
    /** 'nudge' | 'bell' | 'inbox' | 'email' | 'me' | 'bot' */
    source: text("source").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("notification_events_time_kind_idx").on(t.createdAt, t.kind),
    index("notification_events_user_kind_idx").on(t.userId, t.kind, t.createdAt),
  ],
);

/**
 * Funnel telemetry for the 3-step /welcome onboarding flow:
 * tracks step views, Discord/CF links, skips, batch/preset saves, push opt-ins, and completion.
 */
export const onboardingEvents = pgTable(
  "onboarding_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** 'started' | 'step_viewed' | 'discord_clicked' | 'discord_linked' | 'cf_started' | 'cf_verified' | 'step_skipped' | 'profile_saved' | 'push_enabled' | 'apikey_connected' | 'completed' */
    event: text("event").notNull(),
    /** 1, 2, or 3 when scoped to an onboarding step. */
    step: integer("step"),
    meta: jsonb("meta").$type<Record<string, string | number | boolean | null>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("onboarding_events_time_event_idx").on(t.createdAt, t.event),
    index("onboarding_events_user_event_idx").on(t.userId, t.event, t.createdAt),
  ],
);

/** Audit log of broadcasts / multi-user notifications sent by admins, trainers or heads. */
export const notificationBatches = pgTable(
  "notification_batches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    scope: text("scope").notNull(),
    category: text("category").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    url: text("url"),
    totalTargets: integer("total_targets").notNull().default(0),
    inAppSent: integer("in_app_sent").notNull().default(0),
    discordSent: integer("discord_sent").notNull().default(0),
    emailSent: integer("email_sent").notNull().default(0),
    failedCount: integer("failed_count").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("notification_batches_time_idx").on(t.createdAt)],
);

/**
 * Configurable smart reminder automations set by coaches, trainers, heads, or admins.
 * Each `(kind, scopeId)` pair has at most one rule; evaluated by the sync cron with
 * strict per-recipient cooldowns so automations never spam.
 */
export const reminderRules = pgTable(
  "reminder_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind").notNull(),
    scopeId: text("scope_id").notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    enabled: boolean("enabled").notNull().default(true),
    cooldownHours: integer("cooldown_hours").notNull().default(48),
    threshold: integer("threshold").notNull().default(3),
    customNote: text("custom_note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("reminder_rules_kind_scope_idx").on(t.kind, t.scopeId),
    index("reminder_rules_enabled_idx").on(t.enabled),
  ],
);

// ---------------------------------------------------------------------------
// Tournaments: Knockout (single-elim with byes) and Swiss brackets,
// auto-seeded by Codeforces rating, with manager-curated Easy/Medium/Hard
// problem pools (CF problemset, public Gym, or private CF Group/Polygon) and
// scheduled match slots that spawn Arena duels.
// ---------------------------------------------------------------------------

export const tournamentFormatEnum = pgEnum("tournament_format", ["knockout", "swiss"]);
export const tournamentStatusEnum = pgEnum("tournament_status", ["draft", "registration", "running", "finished", "cancelled"]);
export const tournamentDifficultyEnum = pgEnum("tournament_difficulty", ["easy", "medium", "hard"]);
export const tournamentMatchStatusEnum = pgEnum("tournament_match_status", ["pending", "scheduled", "live", "finished", "bye", "cancelled"]);

export const tournaments = pgTable(
  "tournaments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    format: tournamentFormatEnum("format").notNull().default("knockout"),
    status: tournamentStatusEnum("status").notNull().default("registration"),
    maxPlayers: integer("max_players").notNull().default(16),
    swissRounds: integer("swiss_rounds"),
    // Rating eligibility gates (checked against cfMaxRating ?? cfRating).
    minRating: integer("min_rating"),
    maxRating: integer("max_rating"),
    allowUnrated: boolean("allow_unrated").notNull().default(true),
    matchDurationMin: integer("match_duration_min").notNull().default(45),
    ratedDuels: boolean("rated_duels").notNull().default(false),
    arenaRated: boolean("arena_rated").notNull().default(false),
    ideContestMode: boolean("ide_contest_mode").notNull().default(false),
    ideStrictMode: boolean("ide_strict_mode").notNull().default(false),
    // Adaptive difficulty cutoffs based on the average rating of the two players in a match.
    easyMaxRating: integer("easy_max_rating").notNull().default(1200),
    mediumMaxRating: integer("medium_max_rating").notNull().default(1600),
    // Fallback target ratings if the curated pool has no fresh problem for a pair.
    cfFallback: boolean("cf_fallback").notNull().default(true),
    easyTargetRating: integer("easy_target_rating").notNull().default(900),
    mediumTargetRating: integer("medium_target_rating").notNull().default(1300),
    hardTargetRating: integer("hard_target_rating").notNull().default(1700),
    regClosesAt: timestamp("reg_closes_at", { withTimezone: true }),
    startsAt: timestamp("starts_at", { withTimezone: true }),
    roundIntervalMin: integer("round_interval_min").notNull().default(60),
    totalRounds: integer("total_rounds").notNull().default(0),
    currentRound: integer("current_round").notNull().default(0),
    winnerId: uuid("winner_id").references(() => users.id, { onDelete: "set null" }),
    deliveryMode: text("delivery_mode", { enum: ["online", "onsite", "hybrid"] }).notNull().default("online"),
    venue: text("venue"),
    problemSource: text("problem_source", { enum: ["polygon", "codeforces", "links", "mixed"] }).notNull().default("codeforces"),
    participantMode: text("participant_mode", { enum: ["solo", "team"] }).notNull().default("solo"),
    seedingMode: text("seeding_mode", { enum: ["seeded", "random", "pot_balanced"] }).notNull().default("seeded"),
    seedBy: text("seed_by", { enum: ["cf", "arena"] }).notNull().default("cf"),
    drawSeed: text("draw_seed"),
    tierConfig: jsonb("tier_config")
      .$type<{
        easyLabel?: string;
        mediumLabel?: string;
        hardLabel?: string;
        publicVisible?: boolean;
        problemRule?: "tier_matrix" | "round_escalating";
        teamTierDerivation?: "max" | "avg";
      }>()
      .notNull()
      .default({}),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("tournaments_status_idx").on(t.status), index("tournaments_created_at_idx").on(t.createdAt)],
);

export const tournamentPlayers = pgTable(
  "tournament_players",
  {
    tournamentId: uuid("tournament_id")
      .notNull()
      .references(() => tournaments.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    seed: integer("seed"),
    ratingAtReg: integer("rating_at_reg").notNull().default(0),
    // Stored in half-points (win = 2, draw = 1, loss = 0) so standings stay exact integers.
    points: integer("points").notNull().default(0),
    buchholz: integer("buchholz").notNull().default(0),
    eliminated: boolean("eliminated").notNull().default(false),
    tierOverride: text("tier_override", { enum: ["easy", "medium", "hard"] }),
    teamId: uuid("team_id").references(() => teams.id, { onDelete: "set null" }),
    seatLabel: text("seat_label"),
    rosterUserIds: uuid("roster_user_ids").array().notNull().default([]),
    registeredAt: timestamp("registered_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.tournamentId, t.userId] }),
    index("tournament_players_user_idx").on(t.userId),
    uniqueIndex("tournament_players_tourney_team_uniq")
      .on(t.tournamentId, t.teamId)
      .where(sql`${t.teamId} IS NOT NULL`),
    index("tournament_players_team_idx").on(t.teamId).where(sql`${t.teamId} IS NOT NULL`),
  ],
);

/** Manager-curated per-bracket problem bank (Polygon native, CF problemset/Gym/Group, or external link). */
export const tournamentProblems = pgTable(
  "tournament_problems",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tournamentId: uuid("tournament_id").references(() => tournaments.id, { onDelete: "cascade" }),
    vaultProblemId: uuid("vault_problem_id").references(() => problemVault.id, { onDelete: "set null" }),
    sourceKind: text("source_kind", { enum: ["polygon", "codeforces", "link"] }).notNull().default("codeforces"),
    judgingMode: text("judging_mode", { enum: ["native", "cf_poll", "manual"] }).notNull().default("cf_poll"),
    problemKey: text("problem_key").notNull(),
    problemName: text("problem_name").notNull(),
    problemUrl: text("problem_url").notNull(),
    contestId: integer("contest_id").notNull(),
    problemIndex: text("problem_index").notNull(),
    // Non-null for private CF Group / Polygon mashup contests.
    groupCode: text("group_code"),
    difficulty: tournamentDifficultyEnum("difficulty").notNull(),
    cfRating: integer("cf_rating"),
    manifestSha256: text("manifest_sha256"),
    judgeSpecHash: text("judge_spec_hash"),
    statementPdfHash: text("statement_pdf_hash"),
    timeLimitMs: integer("time_limit_ms").notNull().default(2000),
    memoryLimitMb: integer("memory_limit_mb").notNull().default(256),
    addedBy: uuid("added_by").references(() => users.id, { onDelete: "set null" }),
    usedInMatchId: uuid("used_in_match_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("tournament_problems_tourney_idx").on(t.tournamentId, t.difficulty),
    index("tournament_problems_vault_idx").on(t.vaultProblemId),
    uniqueIndex("tournament_problems_tourney_vault_uniq")
      .on(t.tournamentId, t.vaultProblemId)
      .where(sql`${t.vaultProblemId} IS NOT NULL`),
  ],
);

export const tournamentMatches = pgTable(
  "tournament_matches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tournamentId: uuid("tournament_id")
      .notNull()
      .references(() => tournaments.id, { onDelete: "cascade" }),
    round: integer("round").notNull(),
    slot: integer("slot").notNull(),
    playerAId: uuid("player_a_id").references(() => users.id, { onDelete: "set null" }),
    playerBId: uuid("player_b_id").references(() => users.id, { onDelete: "set null" }),
    teamAId: uuid("team_a_id").references(() => teams.id, { onDelete: "set null" }),
    teamBId: uuid("team_b_id").references(() => teams.id, { onDelete: "set null" }),
    seatA: text("seat_a"),
    seatB: text("seat_b"),
    winnerId: uuid("winner_id").references(() => users.id, { onDelete: "set null" }),
    isDraw: boolean("is_draw").notNull().default(false),
    status: tournamentMatchStatusEnum("status").notNull().default("pending"),
    difficulty: tournamentDifficultyEnum("difficulty"),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    judgingMode: text("judging_mode", { enum: ["native", "cf_poll", "manual"] }).notNull().default("cf_poll"),
    tournamentProblemId: uuid("tournament_problem_id").references(() => tournamentProblems.id, { onDelete: "set null" }),
    duelId: uuid("duel_id").references(() => duels.id, { onDelete: "set null" }),
    nextMatchId: uuid("next_match_id"),
    nextSlot: text("next_slot").$type<"a" | "b">(),
    forfeitedBy: uuid("forfeited_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("tournament_matches_slot_uniq").on(t.tournamentId, t.round, t.slot),
    index("tournament_matches_duel_idx").on(t.duelId),
    index("tournament_matches_problem_idx").on(t.tournamentProblemId),
    index("tournament_matches_status_created_idx").on(t.tournamentId, t.status, t.createdAt),
  ],
);

// ---------------------------------------------------------------------------
// HIIT ("A question a day keeps the moon away"): curated seasonal daily
// problem campaigns hosted each semester, with public promo pages, streaks,
// progressive hints, and next-day editorials.
// ---------------------------------------------------------------------------

export type HiitEditionStatus = "draft" | "active" | "finished";
export type HiitEditionRole = "co_lead" | "author";

export const hiitEditions = pgTable(
  "hiit_editions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: text("slug").notNull().unique(),
    name: text("name").notNull(),
    subtitle: text("subtitle").notNull().default("A question a day keeps the moon away"),
    description: text("description"),
    // Amman dates ("YYYY-MM-DD"), inclusive.
    startsOn: text("starts_on").notNull(),
    endsOn: text("ends_on").notNull(),
    // Amman wall-clock unlock time ("HH:MM"), default midnight.
    unlockTime: text("unlock_time").notNull().default("00:00"),
    dailyRecapEnabled: boolean("daily_recap_enabled").notNull().default(false),
    status: text("status").$type<HiitEditionStatus>().notNull().default("draft"),
    discordChannelId: text("discord_channel_id"),
    // Who may see/join (#823). `{}` = everyone. See `src/lib/hiit-audience.ts`.
    audience: jsonb("audience").$type<HiitAudience>().notNull().default({}),
    // Where it is promoted: "featured" (Home + /hiit), "listed" (/hiit only), "unlisted" (link only).
    placement: text("placement").$type<HiitPlacement>().notNull().default("featured"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("hiit_editions_status_starts_idx").on(t.status, t.startsOn),
    index("hiit_editions_deleted_idx").on(t.deletedAt).where(sql`${t.deletedAt} is not null`),
  ],
);

export const hiitDays = pgTable(
  "hiit_days",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    editionId: uuid("edition_id")
      .notNull()
      .references(() => hiitEditions.id, { onDelete: "cascade" }),
    dayNumber: integer("day_number").notNull(),
    // Amman release date ("YYYY-MM-DD"): unlocks at `edition.unlockTime` (or `unlockAtOverride`).
    day: text("day").notNull(),
    title: text("title").notNull(),
    topic: text("topic"),
    url: text("url").notNull(),
    problemKey: text("problem_key"),
    contestId: integer("contest_id"),
    groupCode: text("group_code"),
    rating: integer("rating"),
    note: text("note"),
    hints: jsonb("hints").$type<string[]>().notNull().default([]),
    editorial: text("editorial"),
    authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
    unlockAtOverride: timestamp("unlock_at_override", { withTimezone: true }),
    allowManualCheck: boolean("allow_manual_check").notNull().default(false),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("hiit_days_edition_num_idx").on(t.editionId, t.dayNumber).where(sql`${t.deletedAt} is null`),
    index("hiit_days_edition_day_idx").on(t.editionId, t.day),
    index("hiit_days_active_problem_key_idx")
      .on(t.problemKey)
      .where(sql`${t.deletedAt} is null and ${t.problemKey} is not null`),
    index("hiit_days_deleted_idx").on(t.deletedAt).where(sql`${t.deletedAt} is not null`),
  ],
);

/** Manual solved checkmarks for external, private-group, or manually-enabled HIIT problems. */
export const hiitChecks = pgTable(
  "hiit_checks",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    hiitDayId: uuid("hiit_day_id")
      .notNull()
      .references(() => hiitDays.id, { onDelete: "cascade" }),
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.hiitDayId] })],
);

/** Per-edition HIIT Co-Leads and Question Authors (delegated right from /hiit/manage). */
export const hiitEditionMembers = pgTable(
  "hiit_edition_members",
  {
    editionId: uuid("edition_id")
      .notNull()
      .references(() => hiitEditions.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role").$type<HiitEditionRole>().notNull().default("author"),
    addedBy: uuid("added_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.editionId, t.userId] }),
    index("hiit_edition_members_user_idx").on(t.userId),
  ],
);

/** Revocable shareable invite links granting Author or Co-Lead access to one HIIT edition. */
export const hiitEditorInvites = pgTable(
  "hiit_editor_invites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    editionId: uuid("edition_id")
      .notNull()
      .references(() => hiitEditions.id, { onDelete: "cascade" }),
    code: text("code").notNull().unique(),
    role: text("role").$type<HiitEditionRole>().notNull().default("author"),
    label: text("label").notNull(),
    maxUses: integer("max_uses"),
    usesCount: integer("uses_count").notNull().default(0),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("hiit_editor_invites_edition_idx").on(t.editionId)],
);

/** Per-user redemption log preventing double-counting of HIIT editor invite seats. */
export const hiitEditorInviteRedemptions = pgTable(
  "hiit_editor_invite_redemptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    inviteId: uuid("invite_id")
      .notNull()
      .references(() => hiitEditorInvites.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    redeemedAt: timestamp("redeemed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("hiit_editor_invite_redemptions_unique").on(t.inviteId, t.userId)],
);

/** Claimed empty calendar slots so collaborating authors don't duplicate work on the same day. */
export const hiitSlotClaims = pgTable(
  "hiit_slot_claims",
  {
    editionId: uuid("edition_id")
      .notNull()
      .references(() => hiitEditions.id, { onDelete: "cascade" }),
    dayNumber: integer("day_number").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    claimedAt: timestamp("claimed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.editionId, t.dayNumber] })],
);

/** Explicit student enrollment in a HIIT edition (used for reminder targeting and friend-invite attribution). */
export const hiitParticipants = pgTable(
  "hiit_participants",
  {
    editionId: uuid("edition_id")
      .notNull()
      .references(() => hiitEditions.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    invitedByUserId: uuid("invited_by_user_id").references(() => users.id, { onDelete: "set null" }),
    joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.editionId, t.userId] }),
    index("hiit_participants_user_idx").on(t.userId),
  ],
);

/** Per-day student engagement (progressive hints revealed & editorial opens) for HIIT problem evaluation analytics. */
export const hiitDayEngagement = pgTable(
  "hiit_day_engagement",
  {
    hiitDayId: uuid("hiit_day_id")
      .notNull()
      .references(() => hiitDays.id, { onDelete: "cascade" }),
    editionId: uuid("edition_id")
      .notNull()
      .references(() => hiitEditions.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    hintsRevealed: integer("hints_revealed").notNull().default(0),
    editorialOpenedAt: timestamp("editorial_opened_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.hiitDayId, t.userId] }),
    index("hiit_day_engagement_edition_idx").on(t.editionId, t.userId),
  ],
);

// ---------------------------------------------------------------------------
// Custom event / registration forms (created by admins, heads of training,
// and committee members).
// ---------------------------------------------------------------------------

export const forms = pgTable(
  "forms",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: text("slug").notNull().unique(),
    title: text("title").notNull(),
    description: text("description"),
    category: text("category", { enum: ["contest", "event", "membership", "training", "other"] }).notNull().default("event"),
    status: text("status", { enum: ["draft", "open", "closed"] }).notNull().default("draft"),
    // "signed_in" requires a PSUT Arena account (auto-captures identity); "public" lets anyone with the link submit.
    access: text("access", { enum: ["signed_in", "public"] }).notNull().default("signed_in"),
    // Listed open forms appear in the /forms directory; unlisted ones are reachable only via their share link.
    listed: boolean("listed").notNull().default(true),
    allowMultiple: boolean("allow_multiple").notNull().default(false),
    maxResponses: integer("max_responses"),
    maxUsers: integer("max_users"),
    // When false (strict), reject a submission if currentUsers + incomingPartySize > maxUsers.
    // When true (soft), allow submissions while currentUsers < maxUsers even if the last team overflows the cap.
    allowUserCapOverflow: boolean("allow_user_cap_overflow").notNull().default(false),
    closesAt: timestamp("closes_at", { withTimezone: true }),
    // When true, automatically create Arena Teams (/teams) from multi-member responses & locked teams upon close.
    autoCreateTeamsOnClose: boolean("auto_create_teams_on_close").notNull().default(false),
    // Timestamp of the last automatic/manual Arena Teams sync for this form.
    teamsSyncedAt: timestamp("teams_synced_at", { withTimezone: true }),
    confirmationMessage: text("confirmation_message"),
    schema: jsonb("schema").$type<FormSchema>().notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    // Soft-delete timestamp (null = active form, non-null = in trash and restorable for 1 year).
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    deletedBy: uuid("deleted_by").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [
    index("forms_status_listed_idx").on(t.status, t.listed, t.updatedAt),
    index("forms_deleted_at_idx").on(t.deletedAt).where(sql`${t.deletedAt} is not null`),
  ],
);

export const formResponses = pgTable(
  "form_responses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    formId: uuid("form_id")
      .notNull()
      .references(() => forms.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    respondentName: text("respondent_name"),
    respondentEmail: text("respondent_email"),
    answers: jsonb("answers").$type<FormAnswers>().notNull(),
    // Cached participant headcount for this submission (1 for solo/individual, 2+ for teams).
    partySize: integer("party_size").notNull().default(1),
    submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
    // Attendance confirmation workflow (null = not requested yet; one teammate's reply covers the whole response).
    attendanceStatus: text("attendance_status", { enum: ["pending", "confirmed", "declined"] }),
    // When declining on a team registration: "team" = whole team won't attend, "member" = only this student can't attend.
    attendanceDeclineScope: text("attendance_decline_scope", { enum: ["team", "member"] }),
    attendanceSentAt: timestamp("attendance_sent_at", { withTimezone: true }),
    attendanceSentCount: integer("attendance_sent_count").notNull().default(0),
    attendanceUpdatedAt: timestamp("attendance_updated_at", { withTimezone: true }),
    attendanceActorEmail: text("attendance_actor_email"),
    attendanceActorName: text("attendance_actor_name"),
    attendanceNote: text("attendance_note"),
  },
  (t) => [
    index("form_responses_form_idx").on(t.formId, t.submittedAt),
    index("form_responses_user_idx").on(t.formId, t.userId),
    index("form_responses_attendance_idx").on(t.formId, t.attendanceStatus),
  ],
);

/** Reusable form templates saved by admins, heads of training, and committee members. */
export const formTemplates = pgTable(
  "form_templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    blurb: text("blurb"),
    category: text("category", { enum: ["contest", "event", "membership", "training", "other"] }).notNull().default("event"),
    access: text("access", { enum: ["signed_in", "public"] }).notNull().default("signed_in"),
    title: text("title").notNull(),
    description: text("description"),
    confirmationMessage: text("confirmation_message"),
    schema: jsonb("schema").$type<FormSchema>().notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("form_templates_updated_idx").on(t.updatedAt)],
);

/** Reusable multi-field block templates saved by admins, heads of training, and committee members. */
export const formBlockTemplates = pgTable(
  "form_block_templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    blurb: text("blurb"),
    title: text("title").notNull(),
    description: text("description"),
    questions: jsonb("questions").$type<FormBlockTemplateQuestion[]>().notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("form_block_templates_updated_idx").on(t.updatedAt)],
);

/**
 * Per-student engagement funnel for a form ("opened" -> "started" -> "submitted")
 * plus resumable partial draft answers. Powers drop-off analytics, team-finder
 * outreach, and personalized deadline nudges.
 */
export const formEngagements = pgTable(
  "form_engagements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    formId: uuid("form_id")
      .notNull()
      .references(() => forms.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    stage: text("stage", { enum: ["opened", "started", "submitted", "edited", "deleted"] }).notNull().default("opened"),
    answeredCount: integer("answered_count").notNull().default(0),
    totalQuestions: integer("total_questions").notNull().default(0),
    lastSectionTitle: text("last_section_title"),
    draftAnswers: jsonb("draft_answers").$type<FormAnswers>(),
    openedAt: timestamp("opened_at", { withTimezone: true }).notNull().defaultNow(),
    lastActiveAt: timestamp("last_active_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("form_engagements_form_user_idx").on(t.formId, t.userId),
    index("form_engagements_form_stage_idx").on(t.formId, t.stage, t.lastActiveAt),
  ],
);

/**
 * Recommendation & connection nudges sent by form managers to help respondents
 * connect with teammates, study partners, mentors, or peers.
 */
export const formNudges = pgTable(
  "form_nudges",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    formId: uuid("form_id")
      .notNull()
      .references(() => forms.id, { onDelete: "cascade" }),
    recipientUserId: uuid("recipient_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    source: text("source", { enum: ["auto", "manual", "mixed"] }).notNull().default("manual"),
    mode: text("mode", { enum: ["mutual", "one_way"] }).notNull().default("one_way"),
    groupId: uuid("group_id"),
    recommendedUserIds: uuid("recommended_user_ids").array().notNull().default([]),
    recommendedSnapshot: jsonb("recommended_snapshot").$type<FormNudgeRecommendedSnapshot[]>().notNull().default([]),
    message: text("message").notNull(),
    shareEmail: boolean("share_email").notNull().default(true),
    channels: text("channels").array().notNull().default([]),
    sentBy: uuid("sent_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("form_nudges_form_time_idx").on(t.formId, t.createdAt),
    index("form_nudges_form_recipient_idx").on(t.formId, t.recipientUserId),
  ],
);

/**
 * Official committee-formed teams created from Form Connect.
 * Once assigned, members are locked into this team (cannot delete their
 * form response or leave the team, and are removed from Team Finder / Connect suggestions).
 */
export const formTeams = pgTable(
  "form_teams",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    formId: uuid("form_id")
      .notNull()
      .references(() => forms.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    note: text("note"),
    source: text("source", { enum: ["auto", "manual", "mixed"] }).notNull().default("manual"),
    membersSnapshot: jsonb("members_snapshot").$type<FormTeamMemberSnapshot[]>().notNull().default([]),
    shareEmail: boolean("share_email").notNull().default(true),
    // Optional link to the Arena Team automatically created in `teams` when this form team is locked.
    arenaTeamId: uuid("arena_team_id").references(() => teams.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("form_teams_form_time_idx").on(t.formId, t.createdAt),
    index("form_teams_arena_team_idx").on(t.arenaTeamId),
  ],
);

/**
 * Membership rows for official committee-formed teams.
 * Unique on (formId, userId) so a member can belong to at most one formed team per form.
 */
export const formTeamMembers = pgTable(
  "form_team_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => formTeams.id, { onDelete: "cascade" }),
    formId: uuid("form_id")
      .notNull()
      .references(() => forms.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("form_team_members_form_user_idx").on(t.formId, t.userId),
    index("form_team_members_team_idx").on(t.teamId),
  ],
);

/**
 * Intercepted side effects from ephemeral test accounts (Discord messages/DMs,
 * GitHub issues, prod-affecting admin mutations, coaching/duel actions against
 * real members). Shown in the test-mode drawer instead of touching prod.
 */
export const testReactions = pgTable(
  "test_reactions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    testGroupId: uuid("test_group_id").notNull(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(), // "discord" | "github" | "admin" | "email" | "training" | "coaching" | "duel"
    action: text("action").notNull(),
    summary: text("summary").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("test_reactions_group_idx").on(t.testGroupId, t.at)],
);

/**
 * Browser / mobile Web Push subscriptions (VAPID). One user can have multiple
 * devices (phone + laptop); expired 404/410 endpoints are pruned on send.
 */
export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull().unique(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("push_subscriptions_user_idx").on(t.userId)],
);

// ---------------------------------------------------------------------------
// Policy Engine: decoupled roles, capabilities, feature & experience policies.
// ---------------------------------------------------------------------------

export const roles = pgTable("roles", {
  slug: text("slug").primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  color: text("color").notNull().default("bg-panel text-ink"),
  isSystem: boolean("is_system").notNull().default(false),
  isSuper: boolean("is_super").notNull().default(false),
  capabilities: text("capabilities").array().notNull().default([]),
  priority: integer("priority").notNull().default(10),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const userRoles = pgTable(
  "user_roles",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    roleSlug: text("role_slug")
      .notNull()
      .references(() => roles.slug, { onDelete: "cascade", onUpdate: "cascade" }),
    assignedBy: uuid("assigned_by").references(() => users.id, { onDelete: "set null" }),
    assignedAt: timestamp("assigned_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.roleSlug] }),
    index("user_roles_role_idx").on(t.roleSlug),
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
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const featureUserOverrides = pgTable(
  "feature_user_overrides",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    featureKey: text("feature_key").notNull(),
    effect: text("effect").$type<OverrideEffect>().notNull(),
    note: text("note"),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.featureKey] }),
    index("feature_user_overrides_feature_idx").on(t.featureKey),
  ],
);

// ---------------------------------------------------------------------------
// PXL IDE Contest Mode: monitored sessions, verified participants, granular
// anti-cheat events, and compact gzip-archived audits.
// ---------------------------------------------------------------------------

export const ideContestSessions = pgTable(
  "ide_contest_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    scope: text("scope", { enum: ["global", "users", "track", "minidiv", "duel", "tournament", "icpc"] }).notNull().default("users"),
    targetUserIds: uuid("target_user_ids").array().notNull().default([]),
    targetTrackSlug: text("target_track_slug"),
    targetSemesterId: uuid("target_semester_id").references(() => semesters.id, { onDelete: "set null" }),
    targetMinidivId: uuid("target_minidiv_id").references(() => minidivs.id, { onDelete: "set null" }),
    targetDuelId: uuid("target_duel_id").references(() => duels.id, { onDelete: "set null" }),
    targetTournamentId: uuid("target_tournament_id").references(() => tournaments.id, { onDelete: "set null" }),
    targetIcpcContestId: uuid("target_icpc_contest_id").references((): AnyPgColumn => icpcContests.id, { onDelete: "set null" }),
    strictMode: boolean("strict_mode").notNull().default(false),
    restrictions: jsonb("restrictions")
      .$type<IdeContestRestrictions>()
      .notNull()
      .default(DEFAULT_IDE_CONTEST_RESTRICTIONS),
    joinCode: text("join_code").notNull().unique(),
    status: text("status", { enum: ["active", "ended", "archived"] }).notNull().default("active"),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull().defaultNow(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    retentionDays: integer("retention_days").notNull().default(14),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("ide_contest_sessions_status_ends_idx").on(t.status, t.endsAt),
    index("ide_contest_sessions_minidiv_idx").on(t.targetMinidivId),
    index("ide_contest_sessions_duel_idx").on(t.targetDuelId),
    index("ide_contest_sessions_tournament_idx").on(t.targetTournamentId),
    index("ide_contest_sessions_icpc_idx").on(t.targetIcpcContestId),
  ],
);

export const ideContestParticipants = pgTable(
  "ide_contest_participants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => ideContestSessions.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .references(() => users.id, { onDelete: "cascade" }),
    icpcTeamId: uuid("icpc_team_id")
      .references((): AnyPgColumn => icpcTeams.id, { onDelete: "cascade" }),
    clientInstanceIds: text("client_instance_ids").array().notNull().default([]),
    ipHashes: text("ip_hashes").array().notNull().default([]),
    deviceCount: integer("device_count").notNull().default(1),
    hasRealContestFile: boolean("has_real_contest_file").notNull().default(false),
    joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    suspicionScore: integer("suspicion_score").notNull().default(0),
    verdict: text("verdict", { enum: ["green", "yellow", "red"] }).$type<IdeContestVerdict>().notNull().default("green"),
    summary: jsonb("summary").$type<ParticipantAuditSummary | null>(),
    reviewStatus: text("review_status", { enum: ["pending", "cleared", "confirmed"] }).notNull().default("pending"),
    reviewNote: text("review_note"),
    reviewedById: uuid("reviewed_by_id").references(() => users.id, { onDelete: "set null" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("ide_contest_participants_session_user_uidx").on(t.sessionId, t.userId),
    uniqueIndex("ide_contest_participants_session_team_uidx")
      .on(t.sessionId, t.icpcTeamId)
      .where(sql`${t.icpcTeamId} IS NOT NULL`),
    index("ide_contest_participants_session_verdict_idx").on(t.sessionId, t.verdict, t.suspicionScore),
    index("ide_contest_participants_user_idx").on(t.userId),
    index("ide_contest_participants_team_idx").on(t.icpcTeamId),
  ],
);

export const ideContestEvents = pgTable(
  "ide_contest_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => ideContestSessions.id, { onDelete: "cascade" }),
    participantId: uuid("participant_id")
      .notNull()
      .references(() => ideContestParticipants.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .references(() => users.id, { onDelete: "cascade" }),
    icpcTeamId: uuid("icpc_team_id")
      .references((): AnyPgColumn => icpcTeams.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    severity: text("severity", { enum: ["info", "low", "medium", "high", "critical"] }).notNull().default("info"),
    points: integer("points").notNull().default(0),
    meta: jsonb("meta").$type<IdeContestEventMeta>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("ide_contest_events_participant_idx").on(t.participantId, t.createdAt),
    index("ide_contest_events_session_idx").on(t.sessionId, t.createdAt),
  ],
);

/** Periodic and event-triggered code snapshots for post-round replay slider & final-code similarity check. */
export const ideContestSnapshots = pgTable(
  "ide_contest_snapshots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => ideContestSessions.id, { onDelete: "cascade" }),
    participantId: uuid("participant_id")
      .notNull()
      .references(() => ideContestParticipants.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .references(() => users.id, { onDelete: "cascade" }),
    icpcTeamId: uuid("icpc_team_id")
      .references((): AnyPgColumn => icpcTeams.id, { onDelete: "cascade" }),
    fileName: text("file_name").notNull(),
    language: text("language").notNull(),
    code: text("code").notNull(),
    charCount: integer("char_count").notNull().default(0),
    reason: text("reason", { enum: ["periodic", "run", "paste", "final"] }).notNull().default("periodic"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("ide_contest_snapshots_participant_idx").on(t.participantId, t.createdAt),
    index("ide_contest_snapshots_session_idx").on(t.sessionId, t.createdAt),
  ],
);

/** Compact gzipped audit archive stored after retentionDays elapses; granular events & snapshots are pruned to save space. */
export const ideContestArchives = pgTable("ide_contest_archives", {
  sessionId: uuid("session_id")
    .primaryKey()
    .references(() => ideContestSessions.id, { onDelete: "cascade" }),
  archivedAt: timestamp("archived_at", { withTimezone: true }).notNull().defaultNow(),
  participantCount: integer("participant_count").notNull().default(0),
  eventCount: integer("event_count").notNull().default(0),
  redCount: integer("red_count").notNull().default(0),
  yellowCount: integer("yellow_count").notNull().default(0),
  greenCount: integer("green_count").notNull().default(0),
  rawBytes: integer("raw_bytes").notNull().default(0),
  compressedBytes: integer("compressed_bytes").notNull().default(0),
  payloadGzip: text("payload_gzip").notNull(),
});

/** Cross-device cloud workspace for signed-in PXL Arena members on ide.psutacm.com. */
export const ideWorkspaces = pgTable("ide_workspaces", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  files: jsonb("files").$type<IdeCloudFile[]>().notNull().default([]),
  folders: text("folders").array().notNull().default([]),
  templates: jsonb("templates").$type<IdeCloudTemplate[]>().notNull().default([]),
  trash: jsonb("trash").$type<IdeCloudTrashItem[]>().notNull().default([]),
  version: integer("version").notNull().default(1),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** A member's private To-do list (/todo): blocks such as "Mid 1", each with a priority and an optional exam date. */
export const todoBlocks = pgTable(
  "todo_blocks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    priority: text("priority", { enum: ["high", "medium", "low"] }).notNull().default("medium"),
    // The tasks in this block are due then; the day-before reminder keys on it.
    examAt: timestamp("exam_at", { withTimezone: true }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("todo_blocks_user_idx").on(t.userId),
    index("todo_blocks_exam_idx").on(t.examAt).where(sql`${t.archivedAt} is null`),
    index("todo_blocks_deleted_idx").on(t.deletedAt).where(sql`${t.deletedAt} is not null`),
  ],
);

/** A To-do task, in a block or loose (no block). `userId` is repeated so every query filters by owner without a join. */
export const todoTasks = pgTable(
  "todo_tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // Deleting a block deletes its tasks.
    blockId: uuid("block_id").references(() => todoBlocks.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    status: text("status", { enum: ["todo", "doing", "done"] }).notNull().default("todo"),
    notes: text("notes"),
    // "Name | https://…" or "https://…", one per entry (todo-rules.ts parseLinks).
    links: text("links").array().notNull().default([]),
    estimateMin: integer("estimate_min"),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    position: integer("position").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("todo_tasks_user_block_idx").on(t.userId, t.blockId, t.position),
    index("todo_tasks_deleted_idx").on(t.deletedAt).where(sql`${t.deletedAt} is not null`),
  ],
);

// ---------------------------------------------------------------------------
// PXL Rewind (Annual Wrapped): yearly editions, extra Codeforces roster
// handles (non-Arena PSUT coders + deep CF year summaries), metadata-only
// Discord server stats (linked + unlinked chatters), and frozen per-member
// Wrapped snapshots.
// ---------------------------------------------------------------------------

/** One row per annual Wrapped edition (e.g. 2026). Draft = admins/devs only; live = public. */
export const wrappedEditions = pgTable("wrapped_editions", {
  year: integer("year").primaryKey(),
  status: text("status").$type<WrappedEditionStatus>().notNull().default("draft"),
  // Target Discord server (guild ID) to scan — defaults to the main bot guild, or any server the bot is in!
  discordGuildId: text("discord_guild_id"),
  // When true, scans ALL readable public channels + VC text chats in the selected Discord server.
  discordScanAll: boolean("discord_scan_all").notNull().default(false),
  // Public Discord text channel IDs (and VC text chats) opted into this year's scan (never private/mod channels).
  discordChannelIds: text("discord_channel_ids").array().notNull().default([]),
  // Optional legacy bot (e.g. TLE) channel IDs, bot user ID, and command prefix (default ";").
  legacyBotChannelIds: text("legacy_bot_channel_ids").array().notNull().default([]),
  legacyBotId: text("legacy_bot_id"),
  legacyBotPrefix: text("legacy_bot_prefix").notNull().default(";"),
  // Optional #pets channel ID for pet tax & reaction analytics.
  petsChannelId: text("pets_channel_id"),
  discordSyncedAt: timestamp("discord_synced_at", { withTimezone: true }),
  // Cached PSUT Club Wrapped aggregate payload (rebuilt after syncs).
  clubSnapshot: jsonb("club_snapshot").$type<ClubWrappedPayload>(),
  clubBuiltAt: timestamp("club_built_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Deep Codeforces year summaries keyed by (year, handleLower).
 * Holds BOTH admin-imported extra PSUT handles (non-Arena coders for Club Wrapped
 * & the Claim-Your-Card funnel) AND deep-synced Arena members' full CF submissions
 * (teams, verdicts, persistent problem, heartbreak, languages, etc.).
 * Never touches `users` or `/leaderboard`.
 */
export const wrappedCfRoster = pgTable(
  "wrapped_cf_roster",
  {
    year: integer("year").notNull(),
    handleLower: text("handle_lower").notNull(),
    handle: text("handle").notNull(),
    // true = admin-added external roster handle; false = cached deep CF scan for an Arena member.
    isExtra: boolean("is_extra").notNull().default(true),
    label: text("label"),
    batch: integer("batch"),
    summary: jsonb("summary").$type<CfYearSummary>(),
    syncedAt: timestamp("synced_at", { withTimezone: true }),
    syncError: text("sync_error"),
    addedBy: uuid("added_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.year, t.handleLower] }),
    index("wrapped_cf_roster_year_synced_idx").on(t.year, t.syncedAt),
  ],
);

/**
 * Metadata-only aggregated Discord server stats per user per year (zero message text stored).
 * Covers ALL Discord server members (linked Arena members + unlinked chatters).
 */
export const wrappedDiscordStats = pgTable(
  "wrapped_discord_stats",
  {
    year: integer("year").notNull(),
    discordId: text("discord_id").notNull(),
    username: text("username").notNull(),
    messageCount: integer("message_count").notNull().default(0),
    attachmentCount: integer("attachment_count").notNull().default(0),
    reactionsReceived: integer("reactions_received").notNull().default(0),
    repliesReceived: integer("replies_received").notNull().default(0),
    activeDays: integer("active_days").notNull().default(0),
    longestStreak: integer("longest_streak").notNull().default(0),
    helpChannelMessages: integer("help_channel_messages").notNull().default(0),
    topEmoji: text("top_emoji"),
    topEmojiCount: integer("top_emoji_count").notNull().default(0),
    channelCounts: jsonb("channel_counts").$type<Record<string, number>>().notNull().default({}),
    hourCounts: integer("hour_counts").array().notNull().default([]),
    weekdayCounts: integer("weekday_counts").array().notNull().default([]),
    dayCounts: jsonb("day_counts").$type<Record<string, number>>().notNull().default({}),
    replyPartners: jsonb("reply_partners").$type<DiscordReplyPartner[]>().notNull().default([]),
    topMessageUrl: text("top_message_url"),
    topMessageReactions: integer("top_message_reactions").notNull().default(0),
    topMessageChannel: text("top_message_channel"),
    busiestDay: text("busiest_day"),
    busiestDayCount: integer("busiest_day_count").notNull().default(0),
    // Legacy TLE / previous bot era stats
    legacyBotCommands: integer("legacy_bot_commands").notNull().default(0),
    legacyBotTopCommands: jsonb("legacy_bot_top_commands").$type<{ cmd: string; count: number }[]>().notNull().default([]),
    legacyBotNogudCount: integer("legacy_bot_nogud_count").notNull().default(0),
    // Detailed TLE bot command breakdown, ChristmasFarewell lore & #pets channel stats
    botDetails: jsonb("bot_details").$type<DiscordBotAndPetsDetails | null>(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.year, t.discordId] }),
    index("wrapped_discord_year_msgs_idx").on(t.year, t.messageCount),
  ],
);

/** Frozen Personal Wrapped snapshot per Arena member per year, plus share toggle & next-year goal pledge. */
export const wrappedSnapshots = pgTable(
  "wrapped_snapshots",
  {
    year: integer("year").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    payload: jsonb("payload").$type<PersonalWrappedPayload>().notNull(),
    isPublic: boolean("is_public").notNull().default(true),
    goalPledge: text("goal_pledge"),
    viewedAt: timestamp("viewed_at", { withTimezone: true }),
    builtAt: timestamp("built_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.year, t.userId] }),
    index("wrapped_snapshots_year_idx").on(t.year),
  ],
);

// ---------------------------------------------------------------------------
// ICPC Contests (DOMjudge / CLICS-backed hosted contests)
// ---------------------------------------------------------------------------

export type IcpcBalloonRules = {
  regularCount: number;
  firstProblemSolveCount: number;
  firstProblemBadge?: string;
  firstEverSolveCount: number;
  firstEverBadge?: string;
};

export type IcpcProblemSample = {
  name: string;
  input: string;
  output: string;
};

export type IcpcAnnouncement = {
  id: string;
  severity: "info" | "warning" | "urgent";
  text: string;
  createdAt: string;
};

export const DEFAULT_ICPC_BALLOON_RULES: IcpcBalloonRules = {
  regularCount: 1,
  firstProblemSolveCount: 2,
  firstProblemBadge: "First to Solve",
  firstEverSolveCount: 3,
  firstEverBadge: "First Blood",
};

/** Hosted ICPC-style contest backed by DOMjudge over the internal CLICS adapter. */
export const icpcContests = pgTable(
  "icpc_contests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: text("slug").notNull().unique(),
    // Short memorable code for fast lab-PC login URL (/c/<shortCode>).
    shortCode: text("short_code").notNull().unique(),
    title: text("title").notNull(),
    description: text("description"),
    domjudgeContestId: text("domjudge_contest_id"),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    freezeMinutesBeforeEnd: integer("freeze_minutes_before_end").notNull().default(60),
    isFrozen: boolean("is_frozen").notNull().default(false),
    idePolicy: text("ide_policy", { enum: ["strict_ide", "open_ide"] }).notNull().default("strict_ide"),
    ideRestrictions: jsonb("ide_restrictions")
      .$type<IdeContestRestrictions>()
      .notNull()
      .default(DEFAULT_IDE_CONTEST_RESTRICTIONS),
    judgingMode: text("judging_mode", { enum: ["auto", "auto_manual", "manual"] }).notNull().default("auto"),
    judgeBackend: text("judge_backend", { enum: ["domjudge", "native", "shadow"] }).notNull().default("domjudge"),
    shadowDomjudgeEnabled: boolean("shadow_domjudge_enabled").notNull().default(false),
    activeSnapshotHash: text("active_snapshot_hash"),
    configVersion: integer("config_version").notNull().default(1),
    hlcTs: text("hlc_ts"),
    blockPostAcSubmissions: boolean("block_post_ac_submissions").notNull().default(false),
    showSubmissionDetails: boolean("show_submission_details").notNull().default(true),
    submissionCooldownSec: integer("submission_cooldown_sec").notNull().default(10),
    announcements: jsonb("announcements").$type<IcpcAnnouncement[]>().notNull().default([]),
    projectorKey: text("projector_key"),
    ideContestSessionId: uuid("ide_contest_session_id").references(() => ideContestSessions.id, { onDelete: "set null" }),
    sourceFormId: uuid("source_form_id").references(() => forms.id, { onDelete: "set null" }),
    balloonRules: jsonb("balloon_rules").$type<IcpcBalloonRules>().notNull().default(DEFAULT_ICPC_BALLOON_RULES),
    // Team, Solo, or Mixed (Both) ICPC mode, open/staff registration, and PXL Arena Rating mascot classes (Bo / Socks / Whiskers / Luna).
    participantMode: text("participant_mode", { enum: ["team", "solo", "both"] }).notNull().default("team"),
    registrationMode: text("registration_mode", { enum: ["staff_managed", "self_register"] }).notNull().default("staff_managed"),
    promoteInBanner: boolean("promote_in_banner").notNull().default(false),
    arenaRated: boolean("arena_rated").notNull().default(false),
    contestClass: text("contest_class", { enum: ["bo", "socks", "whiskers", "luna"] }).$type<ContestClassId>(),
    ratedMinRating: integer("rated_min_rating"),
    ratedMaxRating: integer("rated_max_rating"),
    allowUnrated: boolean("allow_unrated").notNull().default(true),
    deliveryMode: text("delivery_mode", { enum: ["online", "onsite", "hybrid"] }).notNull().default("onsite"),
    venue: text("venue"),
    problemSource: text("problem_source", { enum: ["polygon", "codeforces", "links", "mixed"] }).notNull().default("polygon"),
    status: text("status", { enum: ["draft", "scheduled", "running", "ended", "archived"] }).notNull().default("draft"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("icpc_contests_status_starts_idx").on(t.status, t.startsAt),
    index("icpc_contests_starts_at_idx").on(t.startsAt),
    index("icpc_contests_source_form_idx")
      .on(t.sourceFormId)
      .where(sql`${t.sourceFormId} IS NOT NULL`),
    uniqueIndex("icpc_contests_domjudge_contest_id_uidx")
      .on(t.domjudgeContestId)
      .where(sql`${t.domjudgeContestId} IS NOT NULL`),
  ],
);

/** Problem belonging to an ICPC contest, with cached samples and CDP package path for quick mid-contest tweaks. */
export const icpcProblems = pgTable(
  "icpc_problems",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    contestId: uuid("contest_id")
      .notNull()
      .references(() => icpcContests.id, { onDelete: "cascade" }),
    domjudgeProblemId: text("domjudge_problem_id"),
    letter: text("letter").notNull(),
    title: text("title").notNull(),
    balloonColor: text("balloon_color").notNull().default("#3B82F6"),
    balloonLabel: text("balloon_label").notNull().default("Blue"),
    timeLimitMs: integer("time_limit_ms").notNull().default(2000),
    memoryLimitMb: integer("memory_limit_mb").notNull().default(256),
    // Optional per-problem override; null inherits icpcContests.judgingMode.
    judgingMode: text("judging_mode", { enum: ["auto", "auto_manual", "manual"] }),
    statementVersion: integer("statement_version").notNull().default(1),
    samples: jsonb("samples").$type<IcpcProblemSample[]>().notNull().default([]),
    statementPath: text("statement_path"),
    packagePath: text("package_path"),
    activeRevisionId: uuid("active_revision_id"),
    manifestSha256: text("manifest_sha256"),
    judgeSpecHash: text("judge_spec_hash"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("icpc_problems_contest_letter_uniq").on(t.contestId, t.letter),
    uniqueIndex("icpc_problems_contest_dj_uniq")
      .on(t.contestId, t.domjudgeProblemId)
      .where(sql`${t.domjudgeProblemId} IS NOT NULL`),
    index("icpc_problems_contest_idx").on(t.contestId),
  ],
);

/** Model / jury reference solutions per problem used for shadow verification when limits or tests change. */
export const icpcProblemSolutions = pgTable(
  "icpc_problem_solutions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    problemId: uuid("problem_id")
      .notNull()
      .references(() => icpcProblems.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    language: text("language", { enum: ["cpp", "java", "python"] }).notNull().default("cpp"),
    sourceCode: text("source_code").notNull(),
    expectedVerdict: text("expected_verdict", { enum: ["AC", "TLE", "WA", "MLE", "RTE"] }).notNull().default("AC"),
    lastVerdict: text("last_verdict"),
    lastMaxRuntimeMs: integer("last_max_runtime_ms"),
    lastTestedAt: timestamp("last_tested_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("icpc_problem_solutions_problem_idx").on(t.problemId),
  ],
);

/** Registered team in an ICPC contest, supporting both linked Arena accounts and standalone lab credentials. */
export const icpcTeams = pgTable(
  "icpc_teams",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    contestId: uuid("contest_id")
      .notNull()
      .references(() => icpcContests.id, { onDelete: "cascade" }),
    domjudgeTeamId: text("domjudge_team_id"),
    name: text("name").notNull(),
    affiliation: text("affiliation"),
    category: text("category", { enum: ["official", "unofficial", "guest"] }).notNull().default("official"),
    lab: text("lab"),
    seat: text("seat"),
    loginUsername: text("login_username").notNull(),
    passcodeHash: text("passcode_hash").notNull(),
    passcodeEncrypted: text("passcode_encrypted").notNull(),
    sourceResponseId: uuid("source_response_id").references(() => formResponses.id, { onDelete: "set null" }),
    penaltyAdjustmentMin: integer("penalty_adjustment_min").notNull().default(0),
    isDisqualified: boolean("is_disqualified").notNull().default(false),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("icpc_teams_contest_username_uniq").on(t.contestId, t.loginUsername),
    uniqueIndex("icpc_teams_contest_dj_uniq")
      .on(t.contestId, t.domjudgeTeamId)
      .where(sql`${t.domjudgeTeamId} IS NOT NULL`),
    index("icpc_teams_contest_lab_idx").on(t.contestId, t.lab, t.seat),
    index("icpc_teams_source_response_idx").on(t.sourceResponseId),
  ],
);

/** Members belonging to an ICPC team (optionally linked to Arena user accounts). */
export const icpcTeamMembers = pgTable(
  "icpc_team_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => icpcTeams.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    displayName: text("display_name").notNull(),
    email: text("email"),
    studentId: text("student_id"),
  },
  (t) => [
    index("icpc_team_members_team_idx").on(t.teamId),
    index("icpc_team_members_user_idx").on(t.userId),
    index("icpc_team_members_student_id_idx")
      .on(t.studentId)
      .where(sql`${t.studentId} IS NOT NULL`),
    index("icpc_team_members_lower_email_idx")
      .on(sql`lower(${t.email})`)
      .where(sql`${t.email} IS NOT NULL`),
  ],
);

/** Balloon & special-prize delivery queue with atomic claim/release/deliver state. */
export const icpcBalloons = pgTable(
  "icpc_balloons",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    contestId: uuid("contest_id")
      .notNull()
      .references(() => icpcContests.id, { onDelete: "cascade" }),
    teamId: uuid("team_id")
      .notNull()
      .references(() => icpcTeams.id, { onDelete: "cascade" }),
    problemId: uuid("problem_id").references(() => icpcProblems.id, { onDelete: "set null" }),
    domjudgeSubmissionId: text("domjudge_submission_id"),
    solvedAt: timestamp("solved_at", { withTimezone: true }).notNull().defaultNow(),
    isFirstSolve: boolean("is_first_solve").notNull().default(false),
    isFirstEverSolve: boolean("is_first_ever_solve").notNull().default(false),
    balloonCount: integer("balloon_count").notNull().default(1),
    prizeLabel: text("prize_label"),
    extraItems: text("extra_items"),
    runnerNote: text("runner_note"),
    isManual: boolean("is_manual").notNull().default(false),
    status: text("status", { enum: ["unclaimed", "claimed", "delivered"] }).notNull().default("unclaimed"),
    claimedBy: uuid("claimed_by").references(() => users.id, { onDelete: "set null" }),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    deliveredBy: uuid("delivered_by").references(() => users.id, { onDelete: "set null" }),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("icpc_balloons_auto_uniq")
      .on(t.contestId, t.teamId, t.problemId)
      .where(sql`${t.isManual} = false AND ${t.problemId} IS NOT NULL`),
    uniqueIndex("icpc_balloons_first_ever_uniq")
      .on(t.contestId)
      .where(sql`${t.isFirstEverSolve} = true`),
    uniqueIndex("icpc_balloons_first_problem_uniq")
      .on(t.contestId, t.problemId)
      .where(sql`${t.isFirstSolve} = true AND ${t.problemId} IS NOT NULL`),
    index("icpc_balloons_contest_status_idx").on(t.contestId, t.status, t.solvedAt),
    index("icpc_balloons_contest_team_idx").on(t.contestId, t.teamId),
    index("icpc_balloons_contest_dj_sub_idx")
      .on(t.contestId, t.domjudgeSubmissionId)
      .where(sql`${t.domjudgeSubmissionId} IS NOT NULL`),
    index("icpc_balloons_claimed_by_idx").on(t.contestId, t.claimedBy),
  ],
);

/** Per-contest staff assignments so volunteers can act as judges or balloon runners for a single contest. */
export const icpcStaff = pgTable(
  "icpc_staff",
  {
    contestId: uuid("contest_id")
      .notNull()
      .references(() => icpcContests.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["admin", "judge", "balloon_runner"] }).notNull(),
    assignedBy: uuid("assigned_by").references(() => users.id, { onDelete: "set null" }),
    assignedAt: timestamp("assigned_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.contestId, t.userId, t.role] }),
    index("icpc_staff_user_idx").on(t.userId),
  ],
);

/**
 * Approval-gated ICPC judge onboarding requests, active Lab PC temporary passes,
 * and time-boxed per-contest DOMjudge (`judge.psutacm.com`) access grants.
 */
export const icpcJudgeRequests = pgTable(
  "icpc_judge_requests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    contestId: uuid("contest_id")
      .notNull()
      .references(() => icpcContests.id, { onDelete: "cascade" }),
    mode: text("mode", { enum: ["google", "lab_pass"] }).notNull(),
    status: text("status", { enum: ["pending", "approved", "denied", "revoked"] })
      .notNull()
      .default("pending"),
    displayName: text("display_name").notNull(),
    email: text("email"),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    isExternalGuest: boolean("is_external_guest").notNull().default(false),
    grantDomjudge: boolean("grant_domjudge").notNull().default(false),
    pairingCode: text("pairing_code").notNull(),
    clientTokenHash: text("client_token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
    decidedByName: text("decided_by_name"),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [
    index("icpc_judge_requests_contest_status_idx").on(t.contestId, t.status, t.createdAt),
    index("icpc_judge_requests_user_idx").on(t.userId),
    index("icpc_judge_requests_domjudge_idx").on(t.grantDomjudge, t.status, t.expiresAt),
  ],
);

/** Manual judge verdicts for ICPC contests running in hybrid `auto_manual` judging mode. */
export const icpcSubmissionReviews = pgTable(
  "icpc_submission_reviews",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    contestId: uuid("contest_id")
      .notNull()
      .references(() => icpcContests.id, { onDelete: "cascade" }),
    domjudgeSubmissionId: text("domjudge_submission_id").notNull(),
    verdict: text("verdict", { enum: ["AC", "WA", "TLE", "MLE", "RTE", "CE"] }).notNull(),
    note: text("note"),
    reviewedBy: uuid("reviewed_by").references(() => users.id, { onDelete: "set null" }),
    reviewedByName: text("reviewed_by_name"),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("icpc_submission_reviews_contest_sub_uniq").on(t.contestId, t.domjudgeSubmissionId),
    index("icpc_submission_reviews_contest_idx").on(t.contestId),
  ],
);

/** Tracks which judge has claimed ("taken") a DOMjudge clarification so other judges see who is handling it. */
export const icpcClarificationClaims = pgTable(
  "icpc_clarification_claims",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    contestId: uuid("contest_id")
      .notNull()
      .references(() => icpcContests.id, { onDelete: "cascade" }),
    clarificationId: text("clarification_id").notNull(),
    claimedBy: uuid("claimed_by").references(() => users.id, { onDelete: "cascade" }),
    claimedBySeatId: uuid("claimed_by_seat_id").references(() => icpcJudgeRequests.id, { onDelete: "cascade" }),
    claimedByName: text("claimed_by_name"),
    claimedAt: timestamp("claimed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("icpc_clar_claims_contest_clar_uniq").on(t.contestId, t.clarificationId),
    index("icpc_clar_claims_contest_idx").on(t.contestId),
  ],
);

/** PC²-style contestant source-code print requests delivered by lab runners. */
export const icpcPrintJobs = pgTable(
  "icpc_print_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    contestId: uuid("contest_id")
      .notNull()
      .references(() => icpcContests.id, { onDelete: "cascade" }),
    teamId: uuid("team_id")
      .notNull()
      .references(() => icpcTeams.id, { onDelete: "cascade" }),
    filename: text("filename").notNull(),
    language: text("language").notNull().default("cpp"),
    code: text("code").notNull(),
    lineCount: integer("line_count").notNull().default(0),
    status: text("status", { enum: ["queued", "printing", "delivered", "cancelled"] })
      .notNull()
      .default("queued"),
    claimedBy: uuid("claimed_by").references(() => users.id, { onDelete: "set null" }),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    deliveredBy: uuid("delivered_by").references(() => users.id, { onDelete: "set null" }),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("icpc_print_jobs_contest_status_idx").on(t.contestId, t.status, t.createdAt),
    index("icpc_print_jobs_contest_team_idx").on(t.contestId, t.teamId, t.createdAt),
  ],
);

/** Append-only audit trail for critical ICPC judge and admin actions (verdicts, overrides, broadcasts, clock/freeze, DQ/penalty). */
export const icpcJudgeAuditLog = pgTable(
  "icpc_judge_audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    contestId: uuid("contest_id")
      .notNull()
      .references(() => icpcContests.id, { onDelete: "cascade" }),
    actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "set null" }),
    actorName: text("actor_name").notNull(),
    action: text("action", {
      enum: [
        "verdict_publish",
        "verdict_override",
        "clarification_broadcast",
        "clarification_promote",
        "contest_freeze",
        "contest_unfreeze",
        "contest_clock",
        "contest_status",
        "team_adjustment",
        "staff_assign",
        "staff_remove",
        "role_policy_update",
        "contest_lockout_attempt",
        "judge_request_approve",
        "judge_request_deny",
        "judge_pass_revoke",
      ],
    }).notNull(),
    targetType: text("target_type", { enum: ["submission", "clarification", "contest", "team", "staff"] }).notNull(),
    targetId: text("target_id").notNull(),
    summary: text("summary").notNull(),
    details: jsonb("details").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("icpc_judge_audit_log_contest_created_idx").on(t.contestId, t.createdAt),
    index("icpc_judge_audit_log_target_idx").on(t.contestId, t.targetType, t.targetId, t.createdAt),
  ],
);

/** Latest IDE workspace files per ICPC team (upserted in place during contest so final code is never lost to the anti-cheat snapshot cap). */
export const icpcTeamFiles = pgTable(
  "icpc_team_files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    contestId: uuid("contest_id")
      .notNull()
      .references(() => icpcContests.id, { onDelete: "cascade" }),
    teamId: uuid("team_id")
      .notNull()
      .references(() => icpcTeams.id, { onDelete: "cascade" }),
    filePath: text("file_path").notNull(),
    language: text("language").notNull().default("cpp"),
    code: text("code").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("icpc_team_files_contest_team_path_lower_uniq").on(
      t.contestId,
      t.teamId,
      sql`lower(${t.filePath})`,
    ),
  ],
);

/** Permanent Postgres archive of submitted ICPC source code & verdicts so past contests survive DOMjudge resets. */
export const icpcSubmissionArchives = pgTable(
  "icpc_submission_archives",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    contestId: uuid("contest_id")
      .notNull()
      .references(() => icpcContests.id, { onDelete: "cascade" }),
    teamId: uuid("team_id")
      .notNull()
      .references(() => icpcTeams.id, { onDelete: "cascade" }),
    problemId: uuid("problem_id").references(() => icpcProblems.id, { onDelete: "set null" }),
    domjudgeSubmissionId: text("domjudge_submission_id").notNull(),
    problemLetter: text("problem_letter").notNull(),
    language: text("language").notNull(),
    filename: text("filename").notNull(),
    code: text("code").notNull(),
    contestTime: text("contest_time"),
    verdict: text("verdict"),
    maxRunTimeMs: integer("max_run_time_ms"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("icpc_submission_archives_contest_sub_uniq").on(t.contestId, t.domjudgeSubmissionId),
    index("icpc_submission_archives_contest_team_idx").on(t.contestId, t.teamId, t.submittedAt),
    index("icpc_submission_archives_contest_verdict_idx").on(t.contestId, t.verdict),
  ],
);
// Teams: competition teams formed on Arena (ICPC / PCPC / JCPC / practice),
// with auto-derived verified member details (PSUT student ID from email, CF
// handle/rating, batch), direct invites + join links, named PXL IDE rooms,
// and manager CSV exports.
// ---------------------------------------------------------------------------

export const teams = pgTable(
  "teams",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: text("slug").notNull().unique(),
    name: text("name").notNull(),
    contestLabel: text("contest_label"),
    cfTeamName: text("cf_team_name"),
    bio: text("bio"),
    // Configurable cap (2–5, default 3 for ICPC).
    maxSize: integer("max_size").notNull().default(3),
    visibility: text("visibility", { enum: ["public", "private"] }).notNull().default("public"),
    // Shareable join code; null when join-by-link is turned off.
    joinCode: text("join_code").unique(),
    // Optional lineage when a team was auto-created or synced from a form / form response.
    sourceFormId: uuid("source_form_id").references(() => forms.id, { onDelete: "set null" }),
    sourceResponseId: uuid("source_response_id").references(() => formResponses.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("teams_visibility_archived_idx").on(t.visibility, t.archivedAt, t.createdAt),
    index("teams_archived_created_idx").on(t.archivedAt, t.createdAt),
    index("teams_source_form_idx").on(t.sourceFormId).where(sql`${t.sourceFormId} is not null`),
    uniqueIndex("teams_source_response_unique_idx").on(t.sourceResponseId).where(sql`${t.sourceResponseId} is not null`),
  ],
);

export const teamMembers = pgTable(
  "team_members",
  {
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["captain", "member"] }).notNull().default("member"),
    joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.teamId, t.userId] }),
    index("team_members_user_idx").on(t.userId),
  ],
);

/** Non-Arena roster entries (e.g. teammates from form submissions who haven't signed up on Arena yet). Automatically promoted to `team_members` if they later sign in with a matching email or student ID. */
export const teamExternalMembers = pgTable(
  "team_external_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    email: text("email"),
    studentId: text("student_id"),
    cfHandle: text("cf_handle"),
    role: text("role", { enum: ["captain", "member"] }).notNull().default("member"),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("team_external_members_team_idx").on(t.teamId),
    index("team_external_members_email_idx").on(t.email).where(sql`${t.email} is not null`),
    index("team_external_members_sid_idx").on(t.studentId).where(sql`${t.studentId} is not null`),
  ],
);

export const teamInvites = pgTable(
  "team_invites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    inviteeId: uuid("invitee_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    invitedById: uuid("invited_by_id").references(() => users.id, { onDelete: "set null" }),
    status: text("status", { enum: ["pending", "accepted", "declined", "cancelled"] }).notNull().default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("team_invites_one_pending_idx").on(t.teamId, t.inviteeId).where(sql`${t.status} = 'pending'`),
    index("team_invites_invitee_status_idx").on(t.inviteeId, t.status, t.createdAt),
    index("team_invites_team_status_idx").on(t.teamId, t.status, t.createdAt),
  ],
);

/** Named shared PXL IDE collaborative rooms belonging to a team. */
export const teamIdeRooms = pgTable(
  "team_ide_rooms",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    roomId: text("room_id").notNull(),
    // Random per-room passcode set on the PXL IDE server so outsiders with the URL cannot enter.
    roomSecret: text("room_secret"),
    title: text("title").notNull(),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("team_ide_rooms_room_id_idx").on(t.roomId),
    index("team_ide_rooms_team_created_idx").on(t.teamId, t.archivedAt, t.createdAt),
  ],
);

// ---------------------------------------------------------------------------
// Arena Team Coaching (Phase 2 — coaches assigned to competition teams)
// ---------------------------------------------------------------------------

/** Active and historical coach <-> team assignments. */
export const teamCoaches = pgTable(
  "team_coaches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    coachId: uuid("coach_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    assignedById: uuid("assigned_by_id").references(() => users.id, { onDelete: "set null" }),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("team_coaches_active_unique_idx").on(t.teamId, t.coachId).where(sql`${t.endedAt} is null`),
    index("team_coaches_coach_active_idx").on(t.coachId, t.endedAt),
    index("team_coaches_team_active_idx").on(t.teamId, t.endedAt),
  ],
);

/** Practice problems, Codeforces gyms, or study links assigned by a team coach or added by team members. */
export const teamCoachAssignments = pgTable(
  "team_coach_assignments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    kind: text("kind", { enum: ["problem", "gym", "link"] }).notNull().default("problem"),
    source: text("source").$type<TeamItemSource>().notNull().default("coach"),
    title: text("title").notNull(),
    problemKey: text("problem_key"),
    url: text("url"),
    note: text("note"),
    dueAt: timestamp("due_at", { withTimezone: true }),
    doneAt: timestamp("done_at", { withTimezone: true }),
    doneById: uuid("done_by_id").references(() => users.id, { onDelete: "set null" }),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("team_coach_assignments_team_idx").on(t.teamId, t.removedAt, t.createdAt)],
);

/** Team coaching milestones & auto-tracked targets (shared Goal Engine with solo/self coaching). */
export const teamCoachGoals = pgTable(
  "team_coach_goals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    kind: text("kind").$type<GoalKind>().notNull().default("custom"),
    title: text("title").notNull(),
    target: integer("target"),
    config: jsonb("config").$type<GoalConfig>(),
    teamRule: text("team_rule").$type<TeamGoalRule>().notNull().default("team_total"),
    source: text("source").$type<TeamItemSource>().notNull().default("coach"),
    dueAt: timestamp("due_at", { withTimezone: true }),
    doneAt: timestamp("done_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("team_coach_goals_team_idx").on(t.teamId, t.deletedAt, t.createdAt)],
);

/** Session feedback / team playbook notes (shared with the team) and private coach-only notes. */
export const teamCoachNotes = pgTable(
  "team_coach_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
    visibility: text("visibility", { enum: ["shared", "coach_only"] }).notNull().default("shared"),
    source: text("source").$type<TeamItemSource>().notNull().default("coach"),
    body: text("body").notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("team_coach_notes_team_idx").on(t.teamId, t.visibility, t.deletedAt, t.createdAt)],
);

/** Competition teams currently looking for a team coach (#509). */
export const teamCoachPool = pgTable("team_coach_pool", {
  teamId: uuid("team_id")
    .primaryKey()
    .references(() => teams.id, { onDelete: "cascade" }),
  note: text("note"),
  joinedById: uuid("joined_by_id").references(() => users.id, { onDelete: "set null" }),
  joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
});

/** A team in the pool starred a coach they'd like (#509). */
export const teamCoachStars = pgTable(
  "team_coach_stars",
  {
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    coachId: uuid("coach_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.teamId, t.coachId] }), index("team_coach_stars_coach_idx").on(t.coachId)],
);

/** Offers sent by approved coaches to teams waiting in the team coaching pool (#509). */
export const teamCoachOffers = pgTable(
  "team_coach_offers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    coachId: uuid("coach_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    status: coachOfferStatusEnum("status").notNull().default("pending"),
    message: text("message"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("team_coach_offers_one_pending_idx").on(t.coachId, t.teamId).where(sql`${t.status} = 'pending'`),
    index("team_coach_offers_team_idx").on(t.teamId, t.status),
  ],
);

// ---------------------------------------------------------------------------
// PXL Native Judging Platform (CAS/Merkle revisions, submissions, judgements,
// clarifications, workers, fair queue jobs, cluster delta sync & dry-runs)
// ---------------------------------------------------------------------------

export type NativeJudgementRunSummary = {
  ordinal: number;
  name?: string;
  verdict: string;
  runTimeMs: number | null;
  memoryKb: number | null;
  checkerMessage?: string | null;
};

/** Registered Arena nodes (Cloud replicas, Slim LAN nodes) and pxl-worker identities. */
export const clusterNodes = pgTable(
  "cluster_nodes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    nodeId: text("node_id").notNull().unique(),
    name: text("name").notNull(),
    role: text("role", { enum: ["cloud_primary", "cloud_replica", "lan_contest", "worker"] }).notNull(),
    publicKeyEd25519: text("public_key_ed25519"),
    tokenHash: text("token_hash").notNull().unique(),
    scopedContestId: uuid("scoped_contest_id").references(() => icpcContests.id, { onDelete: "cascade" }),
    status: text("status", { enum: ["active", "draining", "revoked"] }).notNull().default("active"),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("cluster_nodes_role_status_idx").on(t.role, t.status),
    index("cluster_nodes_contest_idx").on(t.scopedContestId),
  ],
);

/** Append-only replicated event log for partition-tolerant LAN <-> Cloud delta sync. */
export const clusterEvents = pgTable(
  "cluster_events",
  {
    eventId: text("event_id").primaryKey(),
    originNodeId: text("origin_node_id").notNull(),
    originSeq: bigint("origin_seq", { mode: "number" }).notNull(),
    contestId: uuid("contest_id").references(() => icpcContests.id, { onDelete: "cascade" }),
    eventType: text("event_type").notNull(),
    hlcTs: text("hlc_ts").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    signerNodeId: text("signer_node_id"),
    signature: text("signature"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("cluster_events_origin_seq_uniq").on(t.originNodeId, t.originSeq),
    index("cluster_events_contest_hlc_idx").on(t.contestId, t.hlcTs),
    index("cluster_events_created_idx").on(t.createdAt),
  ],
);

/** Per-origin sequence watermark for O(1) delta sync cursors. */
export const clusterWatermarks = pgTable("cluster_watermarks", {
  originNodeId: text("origin_node_id").primaryKey(),
  lastSeq: bigint("last_seq", { mode: "number" }).notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Immutable CAS/Merkle revision of an ICPC problem package. */
export const icpcProblemRevisions = pgTable(
  "icpc_problem_revisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    problemId: uuid("problem_id")
      .notNull()
      .references(() => icpcProblems.id, { onDelete: "cascade" }),
    contestId: uuid("contest_id")
      .notNull()
      .references(() => icpcContests.id, { onDelete: "cascade" }),
    revision: integer("revision").notNull(),
    status: text("status", { enum: ["draft", "published", "archived"] }).notNull().default("published"),
    manifestJson: jsonb("manifest_json").$type<Record<string, unknown>>().notNull(),
    manifestSha256: text("manifest_sha256").notNull(),
    judgeSpecHash: text("judge_spec_hash").notNull(),
    testcaseCount: integer("testcase_count").notNull().default(0),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("icpc_problem_revisions_problem_rev_uniq").on(t.problemId, t.revision),
    index("icpc_problem_revisions_contest_idx").on(t.contestId, t.problemId),
    index("icpc_problem_revisions_manifest_idx").on(t.manifestSha256),
  ],
);

/** Arena-native ICPC submissions (source of truth for native & shadow modes). */
export const icpcSubmissions = pgTable(
  "icpc_submissions",
  {
    id: text("id").primaryKey(), // ULID
    contestId: uuid("contest_id")
      .notNull()
      .references(() => icpcContests.id, { onDelete: "cascade" }),
    problemId: uuid("problem_id")
      .notNull()
      .references(() => icpcProblems.id, { onDelete: "cascade" }),
    teamId: uuid("team_id").references(() => icpcTeams.id, { onDelete: "set null" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    language: text("language", { enum: ["cpp", "java", "python"] }).notNull(),
    filename: text("filename").notNull(),
    sourceCode: text("source_code").notNull(),
    sourceSha256: text("source_sha256").notNull(),
    clientDedupKey: text("client_dedup_key"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
    contestTimeMs: integer("contest_time_ms").notNull().default(0),
    autoVerdict: text("auto_verdict"),
    autoJudgementId: text("auto_judgement_id"),
    manualVerdict: text("manual_verdict", { enum: ["AC", "WA", "TLE", "MLE", "RTE", "CE"] }),
    manualNote: text("manual_note"),
    manualByUserId: uuid("manual_by_user_id").references(() => users.id, { onDelete: "set null" }),
    manualByName: text("manual_by_name"),
    manualAt: timestamp("manual_at", { withTimezone: true }),
    verdictSource: text("verdict_source", { enum: ["auto", "manual_locked"] }).notNull().default("auto"),
    effectiveVerdict: text("effective_verdict").notNull().default("PENDING"),
    maxRunTimeMs: integer("max_run_time_ms"),
    domjudgeSubmissionId: text("domjudge_submission_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("icpc_submissions_client_dedup_uniq")
      .on(t.contestId, t.teamId, t.clientDedupKey)
      .where(sql`${t.clientDedupKey} IS NOT NULL`),
    index("icpc_submissions_contest_time_idx").on(t.contestId, t.submittedAt),
    index("icpc_submissions_contest_team_prob_idx").on(t.contestId, t.teamId, t.problemId),
    index("icpc_submissions_contest_prob_verdict_idx").on(t.contestId, t.problemId, t.effectiveVerdict),
    index("icpc_submissions_contest_verdict_submitted_idx").on(t.contestId, t.effectiveVerdict, t.submittedAt),
    index("icpc_submissions_contest_source_sha_idx").on(t.contestId, t.sourceSha256),
  ],
);

/** Immutable judgement results produced by pxl-worker (or shadow/memoized evaluations). */
export const icpcJudgements = pgTable(
  "icpc_judgements",
  {
    id: text("id").primaryKey(), // ULID
    submissionId: text("submission_id")
      .notNull()
      .references(() => icpcSubmissions.id, { onDelete: "cascade" }),
    contestId: uuid("contest_id")
      .notNull()
      .references(() => icpcContests.id, { onDelete: "cascade" }),
    problemRevisionId: uuid("problem_revision_id").references(() => icpcProblemRevisions.id, {
      onDelete: "set null",
    }),
    judgeSpecHash: text("judge_spec_hash"),
    attemptEpoch: integer("attempt_epoch").notNull().default(1),
    workerId: text("worker_id"),
    isReferenceVerified: boolean("is_reference_verified").notNull().default(false),
    needsReferenceVerify: boolean("needs_reference_verify").notNull().default(false),
    verdict: text("verdict").notNull(),
    maxCpuMs: integer("max_cpu_ms"),
    rawCpuMs: integer("raw_cpu_ms"),
    maxMemoryKb: integer("max_memory_kb"),
    toolchainHash: text("toolchain_hash"),
    compileOutput: text("compile_output"),
    runsJson: jsonb("runs_json").$type<NativeJudgementRunSummary[]>().notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("icpc_judgements_submission_idx").on(t.submissionId, t.createdAt),
    index("icpc_judgements_contest_idx").on(t.contestId, t.createdAt),
    index("icpc_judgements_memo_idx").on(t.judgeSpecHash, t.toolchainHash, t.isReferenceVerified),
  ],
);

/** Arena-native ICPC clarifications (threads, direct judge replies, and global broadcasts). */
export const icpcClarifications = pgTable(
  "icpc_clarifications",
  {
    id: text("id").primaryKey(), // ULID
    contestId: uuid("contest_id")
      .notNull()
      .references(() => icpcContests.id, { onDelete: "cascade" }),
    problemId: uuid("problem_id").references(() => icpcProblems.id, { onDelete: "set null" }),
    fromTeamId: uuid("from_team_id").references(() => icpcTeams.id, { onDelete: "set null" }),
    toTeamId: uuid("to_team_id").references(() => icpcTeams.id, { onDelete: "set null" }),
    parentId: text("parent_id").references((): AnyPgColumn => icpcClarifications.id, { onDelete: "set null" }),
    body: text("body").notNull(),
    isBroadcast: boolean("is_broadcast").notNull().default(false),
    authorRole: text("author_role", { enum: ["team", "judge"] }).notNull(),
    authorUserId: uuid("author_user_id").references(() => users.id, { onDelete: "set null" }),
    answered: boolean("answered").notNull().default(false),
    contestTime: text("contest_time").notNull().default("0:00:00"),
    domjudgeClarificationId: text("domjudge_clarification_id"),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("icpc_clarifications_contest_created_idx").on(t.contestId, t.createdAt),
    index("icpc_clarifications_contest_team_idx").on(t.contestId, t.fromTeamId, t.toTeamId),
    index("icpc_clarifications_contest_archived_created_idx").on(t.contestId, t.archivedAt, t.createdAt),
    index("icpc_clarifications_contest_parent_created_idx")
      .on(t.contestId, t.parentId, t.createdAt, t.isBroadcast)
      .where(sql`${t.parentId} IS NOT NULL`),
  ],
);

/** Live registry of connected pxl-worker nodes, capabilities, calibration, and pool state. */
export const judgeWorkers = pgTable(
  "judge_workers",
  {
    id: text("id").primaryKey(),
    nodeId: text("node_id")
      .notNull()
      .references(() => clusterNodes.nodeId, { onDelete: "cascade" }),
    name: text("name").notNull(),
    pool: text("pool", { enum: ["reference", "official", "ide", "emergency"] }).notNull().default("official"),
    arch: text("arch").notNull().default("x86_64"),
    isolationMode: text("isolation_mode", {
      enum: ["linux_isolate", "wsl2_isolate", "docker_isolate", "process_dev", "untrusted"],
    })
      .notNull()
      .default("linux_isolate"),
    cpuScaleMilli: integer("cpu_scale_milli").notNull().default(1000),
    slots: integer("slots").notNull().default(1),
    activeSlots: integer("active_slots").notNull().default(0),
    status: text("status", { enum: ["online", "draining", "quarantined", "offline", "revoked"] })
      .notNull()
      .default("online"),
    consecutiveFailures: integer("consecutive_failures").notNull().default(0),
    warmProblemsJson: jsonb("warm_problems_json").$type<string[]>().notNull().default([]),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("judge_workers_pool_status_idx").on(t.pool, t.status, t.lastSeenAt),
    index("judge_workers_node_idx").on(t.nodeId),
  ],
);

/** Durable fair-queued execution jobs with progress-coupled leases & fencing epochs. */
export const judgeJobs = pgTable(
  "judge_jobs",
  {
    id: text("id").primaryKey(), // ULID
    kind: text("kind", { enum: ["submission", "shadow_testcase", "ide_run"] }).notNull(),
    contestId: uuid("contest_id").references(() => icpcContests.id, { onDelete: "cascade" }),
    submissionId: text("submission_id").references(() => icpcSubmissions.id, { onDelete: "cascade" }),
    problemId: uuid("problem_id").references(() => icpcProblems.id, { onDelete: "cascade" }),
    teamId: uuid("team_id").references(() => icpcTeams.id, { onDelete: "set null" }),
    priority: smallint("priority").notNull().default(0), // 0=P0, 1=P1, 2=P2, 3=P3
    requiredPool: text("required_pool", { enum: ["reference", "official", "ide", "emergency", "any"] })
      .notNull()
      .default("official"),
    payloadJson: jsonb("payload_json").$type<Record<string, unknown>>().notNull(),
    status: text("status", { enum: ["queued", "running", "completed", "failed", "canceled"] })
      .notNull()
      .default("queued"),
    attemptEpoch: integer("attempt_epoch").notNull().default(0),
    claimedByWorkerId: text("claimed_by_worker_id"),
    stage: text("stage", {
      enum: ["queued", "downloading", "compiling", "running", "checking", "finalizing"],
    })
      .notNull()
      .default("queued"),
    stageStartedAt: timestamp("stage_started_at", { withTimezone: true }),
    progressIndex: integer("progress_index").notNull().default(0),
    totalCases: integer("total_cases").notNull().default(0),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
    hardDeadlineAt: timestamp("hard_deadline_at", { withTimezone: true }),
    failureCount: integer("failure_count").notNull().default(0),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("judge_jobs_queue_claim_idx").on(t.status, t.priority, t.requiredPool, t.createdAt),
    index("judge_jobs_lease_expiry_idx").on(t.status, t.leaseExpiresAt),
    index("judge_jobs_contest_status_idx").on(t.contestId, t.status),
    index("judge_jobs_submission_idx").on(t.submissionId),
    uniqueIndex("judge_jobs_active_submission_uniq")
      .on(t.submissionId)
      .where(sql`${t.kind} = 'submission' AND ${t.status} IN ('queued', 'running')`),
  ],
);

/** Staged shadow testcase dry-runs (preview verdict flips before committing a new package revision). */
export const icpcTestcasePreviews = pgTable(
  "icpc_testcase_previews",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    contestId: uuid("contest_id")
      .notNull()
      .references(() => icpcContests.id, { onDelete: "cascade" }),
    problemId: uuid("problem_id")
      .notNull()
      .references(() => icpcProblems.id, { onDelete: "cascade" }),
    baseRevisionId: uuid("base_revision_id").references(() => icpcProblemRevisions.id, { onDelete: "set null" }),
    testcaseName: text("testcase_name").notNull(),
    groupName: text("group_name", { enum: ["sample", "secret"] }).notNull().default("secret"),
    inSha256: text("in_sha256").notNull(),
    inBytes: integer("in_bytes").notNull().default(0),
    ansSha256: text("ans_sha256").notNull(),
    ansBytes: integer("ans_bytes").notNull().default(0),
    targetScope: text("target_scope", { enum: ["models_only", "models_and_ac", "all_submissions"] })
      .notNull()
      .default("models_and_ac"),
    status: text("status", { enum: ["running", "ready", "committed", "discarded"] }).notNull().default("running"),
    totalTargets: integer("total_targets").notNull().default(0),
    completedTargets: integer("completed_targets").notNull().default(0),
    flippedCount: integer("flipped_count").notNull().default(0),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    committedRevisionId: uuid("committed_revision_id").references(() => icpcProblemRevisions.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("icpc_testcase_previews_problem_idx").on(t.problemId, t.status, t.createdAt)],
);

/** Individual model-solution or submission outcomes for a Shadow Testcase Impact Preview. */
export const icpcTestcasePreviewResults = pgTable(
  "icpc_testcase_preview_results",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    previewId: uuid("preview_id")
      .notNull()
      .references(() => icpcTestcasePreviews.id, { onDelete: "cascade" }),
    targetKind: text("target_kind", { enum: ["model_solution", "submission"] }).notNull(),
    submissionId: text("submission_id").references(() => icpcSubmissions.id, { onDelete: "cascade" }),
    modelSolutionId: uuid("model_solution_id").references(() => icpcProblemSolutions.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    oldVerdict: text("old_verdict").notNull(),
    newVerdict: text("new_verdict").notNull(),
    verdictChanged: boolean("verdict_changed").notNull().default(false),
    runTimeMs: integer("run_time_ms"),
    memoryKb: integer("memory_kb"),
    checkerMessage: text("checker_message"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("icpc_testcase_preview_results_preview_idx").on(t.previewId, t.verdictChanged)],
);

// ---------------------------------------------------------------------------
// PXL Arena Rating System (Elo-MMR, append-only ledger + deterministic replay)
// ---------------------------------------------------------------------------

/** Published (or voided) rated events across Solo ICPC contests, Tournaments, and future v2 Mini Divs / Team contests. */
export const arenaRatingEvents = pgTable(
  "arena_rating_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    scope: text("scope", { enum: ["solo", "team"] }).notNull().default("solo"),
    sourceType: text("source_type", { enum: ["icpc", "tournament", "minidiv"] }).notNull(),
    sourceId: uuid("source_id").notNull(),
    semesterId: uuid("semester_id")
      .notNull()
      .references(() => semesters.id, { onDelete: "restrict" }),
    title: text("title").notNull(),
    contestClass: text("contest_class", { enum: ["bo", "socks", "whiskers", "luna"] }).$type<ContestClassId>(),
    weight: doublePrecision("weight").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    status: text("status", { enum: ["finalized", "voided"] }).notNull().default("finalized"),
    configSnapshot: jsonb("config_snapshot").$type<ArenaRatingConfig>().notNull(),
    participantsSnapshot: jsonb("participants_snapshot").$type<ReplayEventPayload>().notNull(),
    ratedCount: integer("rated_count").notNull().default(0),
    publishedBy: uuid("published_by").references(() => users.id, { onDelete: "set null" }),
    publishedAt: timestamp("published_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("arena_rating_events_source_uniq").on(t.scope, t.sourceType, t.sourceId),
    index("arena_rating_events_scope_time_idx").on(t.scope, t.status, t.occurredAt),
    index("arena_rating_events_semester_idx").on(t.semesterId, t.occurredAt),
  ],
);

/** Deterministic per-competitor rating change rows produced by replaying `arena_rating_events` on All-Time & Semester tracks. */
export const arenaRatingChanges = pgTable(
  "arena_rating_changes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => arenaRatingEvents.id, { onDelete: "cascade" }),
    track: text("track", { enum: ["all_time", "semester"] }).notNull(),
    semesterId: uuid("semester_id").references(() => semesters.id, { onDelete: "restrict" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    teamId: uuid("team_id").references(() => teams.id, { onDelete: "cascade" }),
    rank: integer("rank").notNull(),
    oldRating: integer("old_rating"),
    newRating: integer("new_rating").notNull(),
    delta: integer("delta").notNull(),
    performance: integer("performance").notNull(),
    muAfter: doublePrecision("mu_after").notNull(),
    sigmaAfter: doublePrecision("sigma_after").notNull(),
    ratedCountAfter: integer("rated_count_after").notNull(),
    meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
  },
  (t) => [
    index("arena_rating_changes_event_track_idx").on(t.eventId, t.track, t.rank),
    index("arena_rating_changes_user_track_idx").on(t.userId, t.track, t.eventId),
    index("arena_rating_changes_semester_user_idx").on(t.semesterId, t.userId),
  ],
);

/** Current & peak Arena Rating per member per semester (replayed fresh per semester, archived forever). */
export const arenaSemesterRatings = pgTable(
  "arena_semester_ratings",
  {
    semesterId: uuid("semester_id")
      .notNull()
      .references(() => semesters.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    rating: integer("rating").notNull(),
    maxRating: integer("max_rating").notNull(),
    mu: doublePrecision("mu").notNull(),
    sigma: doublePrecision("sigma").notNull(),
    ratedCount: integer("rated_count").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.semesterId, t.userId] }),
    index("arena_semester_ratings_board_idx").on(t.semesterId, t.rating.desc()),
  ],
);

// ---------------------------------------------------------------------------
// Shared Problem Vault (Polygon native packages, Codeforces/Gym, External links)
// & Native Tournament Match Submissions (judged via pxl-worker + CAS)
// ---------------------------------------------------------------------------

export const problemVault = pgTable(
  "problem_vault",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    sourceKind: text("source_kind", { enum: ["polygon", "codeforces", "link"] }).notNull(),
    judgingMode: text("judging_mode", { enum: ["native", "cf_poll", "manual"] }).notNull(),
    difficulty: text("difficulty", { enum: ["easy", "medium", "hard"] }).notNull().default("medium"),
    topics: jsonb("topics").$type<string[]>().notNull().default([]),
    notes: text("notes"),
    problemKey: text("problem_key"),
    problemUrl: text("problem_url"),
    contestId: integer("contest_id"),
    problemIndex: text("problem_index"),
    groupCode: text("group_code"),
    cfRating: integer("cf_rating"),
    polygonProblemId: integer("polygon_problem_id"),
    manifestSha256: text("manifest_sha256"),
    manifestJson: jsonb("manifest_json").$type<Record<string, unknown>>(),
    judgeSpecHash: text("judge_spec_hash"),
    statementPdfHash: text("statement_pdf_hash"),
    timeLimitMs: integer("time_limit_ms").notNull().default(2000),
    memoryLimitMb: integer("memory_limit_mb").notNull().default(256),
    samples: jsonb("samples").$type<IcpcProblemSample[]>().notNull().default([]),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("problem_vault_diff_source_idx").on(t.difficulty, t.sourceKind),
    index("problem_vault_created_at_idx").on(t.createdAt),
    index("problem_vault_manifest_idx")
      .on(t.manifestSha256)
      .where(sql`${t.manifestSha256} IS NOT NULL`),
  ],
);

export const problemVaultUsages = pgTable(
  "problem_vault_usages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    vaultProblemId: uuid("vault_problem_id")
      .notNull()
      .references(() => problemVault.id, { onDelete: "cascade" }),
    targetKind: text("target_kind", { enum: ["icpc", "tournament", "minidiv"] }).notNull(),
    targetId: uuid("target_id").notNull(),
    targetTitle: text("target_title").notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("problem_vault_usages_problem_idx").on(t.vaultProblemId, t.usedAt),
    uniqueIndex("problem_vault_usages_uniq").on(t.vaultProblemId, t.targetKind, t.targetId),
  ],
);

export const tournamentMatchSubmissions = pgTable(
  "tournament_match_submissions",
  {
    id: text("id").primaryKey(), // ULID
    matchId: uuid("match_id")
      .notNull()
      .references(() => tournamentMatches.id, { onDelete: "cascade" }),
    tournamentId: uuid("tournament_id")
      .notNull()
      .references(() => tournaments.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    language: text("language", { enum: ["cpp", "java", "python"] }).notNull().default("cpp"),
    sourceCode: text("source_code").notNull(),
    verdict: text("verdict").notNull().default("PENDING"),
    maxRuntimeMs: integer("max_runtime_ms"),
    maxMemoryKb: integer("max_memory_kb"),
    passedTests: integer("passed_tests").notNull().default(0),
    totalTests: integer("total_tests").notNull().default(0),
    compileOutput: text("compile_output"),
    jobId: text("job_id"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
    judgedAt: timestamp("judged_at", { withTimezone: true }),
  },
  (t) => [
    index("tournament_match_subs_match_idx").on(t.matchId, t.submittedAt),
    index("tournament_match_subs_user_idx").on(t.matchId, t.userId, t.submittedAt),
  ],
);

export type StageDeckCustomSlideRow = {
  id: string;
  title: string;
  subtitle?: string;
  badge?: string;
  body: string;
  imageUrl?: string;
  placement: "after_welcome" | "after_rules" | "after_draw";
};

/** Per-contest Stage / Projector deck state: server-locked draw seed, reveal progress, and custom organizer slides. */
export const contestStageDecks = pgTable(
  "contest_stage_decks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    contestKind: text("contest_kind", { enum: ["tournament", "icpc", "minidiv"] }).notNull(),
    contestId: uuid("contest_id").notNull(),
    drawSeed: text("draw_seed").notNull(),
    drawRevealCount: integer("draw_reveal_count").notNull().default(0),
    customSlides: jsonb("custom_slides").$type<StageDeckCustomSlideRow[]>().notNull().default([]),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("contest_stage_decks_target_uniq").on(t.contestKind, t.contestId)],
);



