ALTER TABLE "coach_assignments" ADD COLUMN IF NOT EXISTS "group_code" text;--> statement-breakpoint
ALTER TABLE "coach_assignments" ADD COLUMN IF NOT EXISTS "position" integer;
