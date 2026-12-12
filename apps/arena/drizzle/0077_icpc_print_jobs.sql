CREATE TABLE IF NOT EXISTS "icpc_print_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contest_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"filename" text NOT NULL,
	"language" text DEFAULT 'cpp' NOT NULL,
	"code" text NOT NULL,
	"line_count" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"claimed_by" uuid,
	"claimed_at" timestamp with time zone,
	"delivered_by" uuid,
	"delivered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "icpc_print_jobs" ADD CONSTRAINT "icpc_print_jobs_contest_id_icpc_contests_id_fk" FOREIGN KEY ("contest_id") REFERENCES "public"."icpc_contests"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "icpc_print_jobs" ADD CONSTRAINT "icpc_print_jobs_team_id_icpc_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."icpc_teams"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "icpc_print_jobs" ADD CONSTRAINT "icpc_print_jobs_claimed_by_users_id_fk" FOREIGN KEY ("claimed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "icpc_print_jobs" ADD CONSTRAINT "icpc_print_jobs_delivered_by_users_id_fk" FOREIGN KEY ("delivered_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "icpc_print_jobs_contest_status_idx" ON "icpc_print_jobs" USING btree ("contest_id","status","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "icpc_print_jobs_contest_team_idx" ON "icpc_print_jobs" USING btree ("contest_id","team_id","created_at");
