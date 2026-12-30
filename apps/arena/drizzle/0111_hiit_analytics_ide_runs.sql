-- Additive migration for PR 4/4 (#810): PXL IDE run attribution + HIIT day engagement tracking.
-- Safe across rolling deploys (nullable columns + new table, all IF NOT EXISTS).

ALTER TABLE "code_runs" ADD COLUMN IF NOT EXISTS "problem_key" text;
--> statement-breakpoint
ALTER TABLE "code_runs" ADD COLUMN IF NOT EXISTS "source" text;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "code_runs_problem_at_idx" ON "code_runs" USING btree ("problem_key","at") WHERE "problem_key" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "problem_tries_problem_key_idx" ON "problem_tries" USING btree ("problem_key");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "hiit_day_engagement" (
	"hiit_day_id" uuid NOT NULL,
	"edition_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"hints_revealed" integer DEFAULT 0 NOT NULL,
	"editorial_opened_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hiit_day_engagement_hiit_day_id_user_id_pk" PRIMARY KEY("hiit_day_id","user_id")
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "hiit_day_engagement" ADD CONSTRAINT "hiit_day_engagement_hiit_day_id_hiit_days_id_fk" FOREIGN KEY ("hiit_day_id") REFERENCES "public"."hiit_days"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "hiit_day_engagement" ADD CONSTRAINT "hiit_day_engagement_edition_id_hiit_editions_id_fk" FOREIGN KEY ("edition_id") REFERENCES "public"."hiit_editions"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "hiit_day_engagement" ADD CONSTRAINT "hiit_day_engagement_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "hiit_day_engagement_edition_idx" ON "hiit_day_engagement" USING btree ("edition_id","user_id");
