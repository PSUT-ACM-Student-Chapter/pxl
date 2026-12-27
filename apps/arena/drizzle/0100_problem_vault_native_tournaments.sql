CREATE TABLE IF NOT EXISTS "problem_vault" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"source_kind" text NOT NULL,
	"judging_mode" text NOT NULL,
	"difficulty" text DEFAULT 'medium' NOT NULL,
	"topics" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"notes" text,
	"problem_key" text,
	"problem_url" text,
	"contest_id" integer,
	"problem_index" text,
	"group_code" text,
	"cf_rating" integer,
	"polygon_problem_id" integer,
	"manifest_sha256" text,
	"manifest_json" jsonb,
	"judge_spec_hash" text,
	"statement_pdf_hash" text,
	"time_limit_ms" integer DEFAULT 2000 NOT NULL,
	"memory_limit_mb" integer DEFAULT 256 NOT NULL,
	"samples" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "problem_vault" ADD CONSTRAINT "problem_vault_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "problem_vault_diff_source_idx" ON "problem_vault" USING btree ("difficulty","source_kind");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "problem_vault_created_at_idx" ON "problem_vault" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "problem_vault_manifest_idx" ON "problem_vault" USING btree ("manifest_sha256") WHERE "problem_vault"."manifest_sha256" IS NOT NULL;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "problem_vault_usages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vault_problem_id" uuid NOT NULL,
	"target_kind" text NOT NULL,
	"target_id" uuid NOT NULL,
	"target_title" text NOT NULL,
	"used_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "problem_vault_usages" ADD CONSTRAINT "problem_vault_usages_vault_problem_id_problem_vault_id_fk" FOREIGN KEY ("vault_problem_id") REFERENCES "public"."problem_vault"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "problem_vault_usages_problem_idx" ON "problem_vault_usages" USING btree ("vault_problem_id","used_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "problem_vault_usages_uniq" ON "problem_vault_usages" USING btree ("vault_problem_id","target_kind","target_id");--> statement-breakpoint
ALTER TABLE "tournament_problems" ADD COLUMN IF NOT EXISTS "vault_problem_id" uuid;--> statement-breakpoint
ALTER TABLE "tournament_problems" ADD COLUMN IF NOT EXISTS "source_kind" text DEFAULT 'codeforces' NOT NULL;--> statement-breakpoint
ALTER TABLE "tournament_problems" ADD COLUMN IF NOT EXISTS "judging_mode" text DEFAULT 'cf_poll' NOT NULL;--> statement-breakpoint
ALTER TABLE "tournament_problems" ADD COLUMN IF NOT EXISTS "manifest_sha256" text;--> statement-breakpoint
ALTER TABLE "tournament_problems" ADD COLUMN IF NOT EXISTS "judge_spec_hash" text;--> statement-breakpoint
ALTER TABLE "tournament_problems" ADD COLUMN IF NOT EXISTS "statement_pdf_hash" text;--> statement-breakpoint
ALTER TABLE "tournament_problems" ADD COLUMN IF NOT EXISTS "time_limit_ms" integer DEFAULT 2000 NOT NULL;--> statement-breakpoint
ALTER TABLE "tournament_problems" ADD COLUMN IF NOT EXISTS "memory_limit_mb" integer DEFAULT 256 NOT NULL;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "tournament_problems" ADD CONSTRAINT "tournament_problems_vault_problem_id_problem_vault_id_fk" FOREIGN KEY ("vault_problem_id") REFERENCES "public"."problem_vault"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tournament_problems_vault_idx" ON "tournament_problems" USING btree ("vault_problem_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "tournament_problems_tourney_vault_uniq" ON "tournament_problems" USING btree ("tournament_id","vault_problem_id") WHERE "tournament_problems"."vault_problem_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "tournament_matches" ADD COLUMN IF NOT EXISTS "started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tournament_matches" ADD COLUMN IF NOT EXISTS "ends_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tournament_matches" ADD COLUMN IF NOT EXISTS "judging_mode" text DEFAULT 'cf_poll' NOT NULL;--> statement-breakpoint
ALTER TABLE "tournament_matches" ADD COLUMN IF NOT EXISTS "tournament_problem_id" uuid;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "tournament_matches" ADD CONSTRAINT "tournament_matches_tournament_problem_id_tournament_problems_id_fk" FOREIGN KEY ("tournament_problem_id") REFERENCES "public"."tournament_problems"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tournament_matches_problem_idx" ON "tournament_matches" USING btree ("tournament_problem_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tournament_match_submissions" (
	"id" text PRIMARY KEY NOT NULL,
	"match_id" uuid NOT NULL,
	"tournament_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"language" text DEFAULT 'cpp' NOT NULL,
	"source_code" text NOT NULL,
	"verdict" text DEFAULT 'PENDING' NOT NULL,
	"max_runtime_ms" integer,
	"max_memory_kb" integer,
	"passed_tests" integer DEFAULT 0 NOT NULL,
	"total_tests" integer DEFAULT 0 NOT NULL,
	"compile_output" text,
	"job_id" text,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"judged_at" timestamp with time zone
);--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "tournament_match_submissions" ADD CONSTRAINT "tournament_match_submissions_match_id_tournament_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."tournament_matches"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "tournament_match_submissions" ADD CONSTRAINT "tournament_match_submissions_tournament_id_tournaments_id_fk" FOREIGN KEY ("tournament_id") REFERENCES "public"."tournaments"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "tournament_match_submissions" ADD CONSTRAINT "tournament_match_submissions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tournament_match_subs_match_idx" ON "tournament_match_submissions" USING btree ("match_id","submitted_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tournament_match_subs_user_idx" ON "tournament_match_submissions" USING btree ("match_id","user_id","submitted_at");
