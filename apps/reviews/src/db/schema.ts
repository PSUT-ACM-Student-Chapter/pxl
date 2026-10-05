import {
  boolean,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const levelEnum = pgEnum("level", ["level_0", "level_1", "level_2"]);
export const difficultyEnum = pgEnum("difficulty", ["too_easy", "just_right", "too_hard"]);

export const trainers = pgTable("trainers", {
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
  // Google Drive folder that holds this trainer's exported reports.
  // Created automatically on first sync if left empty.
  driveFolderId: text("drive_folder_id"),
  // The email the folder is currently shared with (so we share once per email).
  driveSharedEmail: text("drive_shared_email"),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const lectures = pgTable(
  "lectures",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    trainerId: uuid("trainer_id")
      .notNull()
      .references(() => trainers.id, { onDelete: "cascade" }),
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
    driveFileId: text("drive_file_id"),
    driveSyncedAt: timestamp("drive_synced_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("lectures_code_idx").on(t.code), index("lectures_trainer_idx").on(t.trainerId)],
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
    // Set by an admin to hide an abusive or identifying comment from the
    // trainer and the Drive export. The ratings still count.
    commentHidden: boolean("comment_hidden").notNull().default(false),
    // HMAC(secret, anonymous-device-id + lecture-id). Lets us reject a second
    // review from the same browser without ever storing who the reviewer is.
    submissionKey: text("submission_key").notNull(),
    // Day precision only: exact times could be matched to who left the room when.
    createdOn: timestamp("created_on", { withTimezone: true, mode: "date" }).notNull(),
  },
  (t) => [
    uniqueIndex("reviews_submission_idx").on(t.lectureId, t.submissionKey),
    index("reviews_lecture_idx").on(t.lectureId),
  ],
);

// Fixed-window counters for rate limiting. `bucket` is HMAC(scope + network +
// window), so no IP address is ever stored, and rows expire with their window.
export const rateLimits = pgTable("rate_limits", {
  bucket: text("bucket").primaryKey(),
  count: integer("count").notNull().default(0),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

export type Trainer = typeof trainers.$inferSelect;
export type Lecture = typeof lectures.$inferSelect;
export type Review = typeof reviews.$inferSelect;
