ALTER TYPE "public"."coach_goal_kind" ADD VALUE 'tle' BEFORE 'custom';--> statement-breakpoint
ALTER TABLE "coach_goals" ADD COLUMN "tle_from" integer;--> statement-breakpoint
ALTER TABLE "coach_goals" ADD COLUMN "tle_to" integer;