ALTER TYPE "public"."coach_goal_kind" ADD VALUE IF NOT EXISTS 'hiit' BEFORE 'custom';--> statement-breakpoint
ALTER TYPE "public"."coach_goal_kind" ADD VALUE IF NOT EXISTS 'contests' BEFORE 'custom';--> statement-breakpoint
ALTER TYPE "public"."coach_goal_kind" ADD VALUE IF NOT EXISTS 'streak' BEFORE 'custom';--> statement-breakpoint
ALTER TYPE "public"."coach_goal_kind" ADD VALUE IF NOT EXISTS 'gitgud' BEFORE 'custom';--> statement-breakpoint
ALTER TYPE "public"."coach_goal_kind" ADD VALUE IF NOT EXISTS 'track' BEFORE 'custom';--> statement-breakpoint
ALTER TYPE "public"."coach_goal_kind" ADD VALUE IF NOT EXISTS 'study_time' BEFORE 'custom';--> statement-breakpoint
ALTER TABLE "coaches" ADD COLUMN IF NOT EXISTS "accepts_solo" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "coaches" ADD COLUMN IF NOT EXISTS "accepts_teams" boolean DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE "coaches" c
SET "accepts_teams" = true
WHERE EXISTS (
  SELECT 1 FROM "team_coaches" tc WHERE tc."coach_id" = c."user_id" AND tc."ended_at" IS NULL
) OR EXISTS (
  SELECT 1 FROM "user_roles" ur
  JOIN "roles" r ON r."slug" = ur."role_slug"
  WHERE ur."user_id" = c."user_id" AND ('team_coaching.coach' = ANY(r."capabilities") OR '*' = ANY(r."capabilities"))
);--> statement-breakpoint
ALTER TABLE "coachings" ADD COLUMN IF NOT EXISTS "mode" text DEFAULT 'paired' NOT NULL;--> statement-breakpoint
DROP INDEX IF EXISTS "coachings_one_coach_idx";--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "coachings_one_paired_idx" ON "coachings" USING btree ("trainee_id") WHERE ("ended_at" is null and "mode" = 'paired');--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "coachings_one_self_idx" ON "coachings" USING btree ("trainee_id") WHERE ("ended_at" is null and "mode" = 'self');--> statement-breakpoint
ALTER TABLE "coach_goals" ADD COLUMN IF NOT EXISTS "config" jsonb;--> statement-breakpoint
ALTER TABLE "coach_goals" ADD COLUMN IF NOT EXISTS "source" text DEFAULT 'coach' NOT NULL;--> statement-breakpoint
ALTER TABLE "coach_goals" ADD COLUMN IF NOT EXISTS "created_by_id" uuid REFERENCES "public"."users"("id") ON DELETE set null;--> statement-breakpoint
ALTER TABLE "coach_assignments" ADD COLUMN IF NOT EXISTS "source" text DEFAULT 'coach' NOT NULL;--> statement-breakpoint
ALTER TABLE "coach_assignments" ADD COLUMN IF NOT EXISTS "created_by_id" uuid REFERENCES "public"."users"("id") ON DELETE set null;--> statement-breakpoint
ALTER TABLE "team_coach_goals" ADD COLUMN IF NOT EXISTS "kind" text DEFAULT 'custom' NOT NULL;--> statement-breakpoint
ALTER TABLE "team_coach_goals" ADD COLUMN IF NOT EXISTS "target" integer;--> statement-breakpoint
ALTER TABLE "team_coach_goals" ADD COLUMN IF NOT EXISTS "config" jsonb;--> statement-breakpoint
ALTER TABLE "team_coach_goals" ADD COLUMN IF NOT EXISTS "team_rule" text DEFAULT 'team_total' NOT NULL;--> statement-breakpoint
ALTER TABLE "team_coach_goals" ADD COLUMN IF NOT EXISTS "source" text DEFAULT 'coach' NOT NULL;--> statement-breakpoint
ALTER TABLE "team_coach_assignments" ADD COLUMN IF NOT EXISTS "source" text DEFAULT 'coach' NOT NULL;--> statement-breakpoint
ALTER TABLE "team_coach_notes" ADD COLUMN IF NOT EXISTS "source" text DEFAULT 'coach' NOT NULL;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "team_coach_pool" (
	"team_id" uuid PRIMARY KEY NOT NULL REFERENCES "public"."teams"("id") ON DELETE cascade,
	"note" text,
	"joined_by_id" uuid REFERENCES "public"."users"("id") ON DELETE set null,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "team_coach_stars" (
	"team_id" uuid NOT NULL REFERENCES "public"."teams"("id") ON DELETE cascade,
	"coach_id" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE cascade,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "team_coach_stars_team_id_coach_id_pk" PRIMARY KEY("team_id","coach_id")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "team_coach_stars_coach_idx" ON "team_coach_stars" USING btree ("coach_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "team_coach_offers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team_id" uuid NOT NULL REFERENCES "public"."teams"("id") ON DELETE cascade,
	"coach_id" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE cascade,
	"status" "coach_offer_status" DEFAULT 'pending' NOT NULL,
	"message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "team_coach_offers_one_pending_idx" ON "team_coach_offers" USING btree ("coach_id","team_id") WHERE ("status" = 'pending');--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "team_coach_offers_team_idx" ON "team_coach_offers" USING btree ("team_id","status");
