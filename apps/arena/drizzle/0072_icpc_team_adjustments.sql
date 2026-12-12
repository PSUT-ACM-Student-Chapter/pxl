ALTER TABLE "icpc_teams" ADD COLUMN IF NOT EXISTS "penalty_adjustment_min" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "icpc_teams" ADD COLUMN IF NOT EXISTS "is_disqualified" boolean DEFAULT false NOT NULL;
