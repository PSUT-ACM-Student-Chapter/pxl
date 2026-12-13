ALTER TABLE "icpc_contests" ADD COLUMN IF NOT EXISTS "submission_cooldown_sec" integer DEFAULT 10 NOT NULL;
--> statement-breakpoint
ALTER TABLE "icpc_contests" ADD COLUMN IF NOT EXISTS "announcements" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "icpc_contests" ADD COLUMN IF NOT EXISTS "projector_key" text;
--> statement-breakpoint
ALTER TABLE "icpc_teams" ADD COLUMN IF NOT EXISTS "last_seen_at" timestamp with time zone;
