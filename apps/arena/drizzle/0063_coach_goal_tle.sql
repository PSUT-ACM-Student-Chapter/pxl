ALTER TYPE "public"."coach_goal_kind" ADD VALUE IF NOT EXISTS 'tle' BEFORE 'custom';--> statement-breakpoint
ALTER TABLE "coach_goals" ADD COLUMN IF NOT EXISTS "tle_from" integer;--> statement-breakpoint
ALTER TABLE "coach_goals" ADD COLUMN IF NOT EXISTS "tle_to" integer;
