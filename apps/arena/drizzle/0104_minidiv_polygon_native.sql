ALTER TABLE "minidiv_problems" ADD COLUMN IF NOT EXISTS "vault_problem_id" uuid;--> statement-breakpoint
ALTER TABLE "minidiv_problems" ADD COLUMN IF NOT EXISTS "manifest_sha256" text;--> statement-breakpoint
ALTER TABLE "minidiv_problems" ADD COLUMN IF NOT EXISTS "judge_spec_hash" text;--> statement-breakpoint
ALTER TABLE "minidiv_problems" ADD COLUMN IF NOT EXISTS "statement_pdf_hash" text;--> statement-breakpoint
ALTER TABLE "minidiv_problems" ADD COLUMN IF NOT EXISTS "time_limit_ms" integer DEFAULT 2000 NOT NULL;--> statement-breakpoint
ALTER TABLE "minidiv_problems" ADD COLUMN IF NOT EXISTS "memory_limit_mb" integer DEFAULT 256 NOT NULL;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "minidiv_problems" ADD CONSTRAINT "minidiv_problems_vault_problem_id_problem_vault_id_fk" FOREIGN KEY ("vault_problem_id") REFERENCES "public"."problem_vault"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "minidiv_problems_vault_idx" ON "minidiv_problems" USING btree ("vault_problem_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "minidiv_submissions" (
	"id" text PRIMARY KEY NOT NULL,
	"minidiv_id" uuid NOT NULL,
	"letter" text NOT NULL,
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
 ALTER TABLE "minidiv_submissions" ADD CONSTRAINT "minidiv_submissions_minidiv_id_minidivs_id_fk" FOREIGN KEY ("minidiv_id") REFERENCES "public"."minidivs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "minidiv_submissions" ADD CONSTRAINT "minidiv_submissions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "minidiv_subs_minidiv_idx" ON "minidiv_submissions" USING btree ("minidiv_id","submitted_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "minidiv_subs_user_idx" ON "minidiv_submissions" USING btree ("minidiv_id","user_id","submitted_at");
