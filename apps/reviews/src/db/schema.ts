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

export const levelEnum = pgEnum("level", ["beginner", "intermediate", "advanced"]);
export const difficultyEnum = pgEnum("difficulty", ["too_easy", "just_right", "too_hard"]);

export const trainers = pgTable("trainers", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  // Google Drive folder that holds this trainer's exported reports.
  // Created automatically on first sync if left empty.
  driveFolderId: text("drive_folder_id"),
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
    level: levelEnum("level").notNull().default("beginner"),
    heldOn: timestamp("held_on", { withTimezone: true }).notNull().defaultNow(),
    // Short code shown at the end of the lecture (and as a QR). Only people
    // in the room get it, which keeps random visitors out of the stats.
    code: text("code").notNull(),
    isOpen: boolean("is_open").notNull().default(true),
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
    problems: integer("problems").notNull(),
    engagement: integer("engagement").notNull(),
    preparation: integer("preparation").notNull(),
    overall: integer("overall").notNull(),
    difficulty: difficultyEnum("difficulty").notNull(),
    liked: text("liked"),
    improve: text("improve"),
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

export type Trainer = typeof trainers.$inferSelect;
export type Lecture = typeof lectures.$inferSelect;
export type Review = typeof reviews.$inferSelect;
