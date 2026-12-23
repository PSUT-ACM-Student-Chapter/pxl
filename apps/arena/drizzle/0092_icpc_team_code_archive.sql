CREATE TABLE "icpc_submission_archives" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contest_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"problem_id" uuid,
	"domjudge_submission_id" text NOT NULL,
	"problem_letter" text NOT NULL,
	"language" text NOT NULL,
	"filename" text NOT NULL,
	"code" text NOT NULL,
	"contest_time" text,
	"verdict" text,
	"max_run_time_ms" integer,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "icpc_team_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contest_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"file_path" text NOT NULL,
	"language" text DEFAULT 'cpp' NOT NULL,
	"code" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "icpc_submission_archives" ADD CONSTRAINT "icpc_submission_archives_contest_id_icpc_contests_id_fk" FOREIGN KEY ("contest_id") REFERENCES "public"."icpc_contests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_submission_archives" ADD CONSTRAINT "icpc_submission_archives_team_id_icpc_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."icpc_teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_submission_archives" ADD CONSTRAINT "icpc_submission_archives_problem_id_icpc_problems_id_fk" FOREIGN KEY ("problem_id") REFERENCES "public"."icpc_problems"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_team_files" ADD CONSTRAINT "icpc_team_files_contest_id_icpc_contests_id_fk" FOREIGN KEY ("contest_id") REFERENCES "public"."icpc_contests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_team_files" ADD CONSTRAINT "icpc_team_files_team_id_icpc_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."icpc_teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "icpc_submission_archives_contest_sub_uniq" ON "icpc_submission_archives" USING btree ("contest_id","domjudge_submission_id");--> statement-breakpoint
CREATE INDEX "icpc_submission_archives_contest_team_idx" ON "icpc_submission_archives" USING btree ("contest_id","team_id","submitted_at");--> statement-breakpoint
CREATE INDEX "icpc_submission_archives_contest_verdict_idx" ON "icpc_submission_archives" USING btree ("contest_id","verdict");--> statement-breakpoint
CREATE UNIQUE INDEX "icpc_team_files_contest_team_path_uniq" ON "icpc_team_files" USING btree ("contest_id","team_id","file_path");--> statement-breakpoint
CREATE INDEX "icpc_team_files_contest_team_idx" ON "icpc_team_files" USING btree ("contest_id","team_id");