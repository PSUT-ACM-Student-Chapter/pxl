CREATE TABLE "icpc_balloons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contest_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"problem_id" uuid,
	"domjudge_submission_id" text,
	"solved_at" timestamp with time zone DEFAULT now() NOT NULL,
	"is_first_solve" boolean DEFAULT false NOT NULL,
	"is_first_ever_solve" boolean DEFAULT false NOT NULL,
	"balloon_count" integer DEFAULT 1 NOT NULL,
	"prize_label" text,
	"extra_items" text,
	"runner_note" text,
	"is_manual" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'unclaimed' NOT NULL,
	"claimed_by" uuid,
	"claimed_at" timestamp with time zone,
	"delivered_by" uuid,
	"delivered_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "icpc_contests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"short_code" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"domjudge_contest_id" text,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"freeze_minutes_before_end" integer DEFAULT 60 NOT NULL,
	"is_frozen" boolean DEFAULT false NOT NULL,
	"ide_policy" text DEFAULT 'strict_ide' NOT NULL,
	"ide_contest_session_id" uuid,
	"source_form_id" uuid,
	"balloon_rules" jsonb DEFAULT '{"regularCount":1,"firstProblemSolveCount":2,"firstProblemBadge":"First to Solve","firstEverSolveCount":3,"firstEverBadge":"First Blood"}'::jsonb NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "icpc_contests_slug_unique" UNIQUE("slug"),
	CONSTRAINT "icpc_contests_short_code_unique" UNIQUE("short_code")
);
--> statement-breakpoint
CREATE TABLE "icpc_problem_solutions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"problem_id" uuid NOT NULL,
	"name" text NOT NULL,
	"language" text DEFAULT 'cpp' NOT NULL,
	"source_code" text NOT NULL,
	"expected_verdict" text DEFAULT 'AC' NOT NULL,
	"last_verdict" text,
	"last_max_runtime_ms" integer,
	"last_tested_at" timestamp with time zone,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "icpc_problems" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contest_id" uuid NOT NULL,
	"domjudge_problem_id" text,
	"letter" text NOT NULL,
	"title" text NOT NULL,
	"balloon_color" text DEFAULT '#3B82F6' NOT NULL,
	"balloon_label" text DEFAULT 'Blue' NOT NULL,
	"time_limit_ms" integer DEFAULT 2000 NOT NULL,
	"memory_limit_mb" integer DEFAULT 256 NOT NULL,
	"statement_version" integer DEFAULT 1 NOT NULL,
	"samples" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"statement_path" text,
	"package_path" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "icpc_staff" (
	"contest_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text NOT NULL,
	"assigned_by" uuid,
	"assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "icpc_staff_contest_id_user_id_role_pk" PRIMARY KEY("contest_id","user_id","role")
);
--> statement-breakpoint
CREATE TABLE "icpc_team_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team_id" uuid NOT NULL,
	"user_id" uuid,
	"display_name" text NOT NULL,
	"email" text
);
--> statement-breakpoint
CREATE TABLE "icpc_teams" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contest_id" uuid NOT NULL,
	"domjudge_team_id" text,
	"name" text NOT NULL,
	"affiliation" text,
	"category" text DEFAULT 'official' NOT NULL,
	"lab" text,
	"seat" text,
	"login_username" text NOT NULL,
	"passcode_hash" text NOT NULL,
	"passcode_encrypted" text NOT NULL,
	"source_response_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "icpc_balloons" ADD CONSTRAINT "icpc_balloons_contest_id_icpc_contests_id_fk" FOREIGN KEY ("contest_id") REFERENCES "public"."icpc_contests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_balloons" ADD CONSTRAINT "icpc_balloons_team_id_icpc_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."icpc_teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_balloons" ADD CONSTRAINT "icpc_balloons_problem_id_icpc_problems_id_fk" FOREIGN KEY ("problem_id") REFERENCES "public"."icpc_problems"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_balloons" ADD CONSTRAINT "icpc_balloons_claimed_by_users_id_fk" FOREIGN KEY ("claimed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_balloons" ADD CONSTRAINT "icpc_balloons_delivered_by_users_id_fk" FOREIGN KEY ("delivered_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_contests" ADD CONSTRAINT "icpc_contests_ide_contest_session_id_ide_contest_sessions_id_fk" FOREIGN KEY ("ide_contest_session_id") REFERENCES "public"."ide_contest_sessions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_contests" ADD CONSTRAINT "icpc_contests_source_form_id_forms_id_fk" FOREIGN KEY ("source_form_id") REFERENCES "public"."forms"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_contests" ADD CONSTRAINT "icpc_contests_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_problem_solutions" ADD CONSTRAINT "icpc_problem_solutions_problem_id_icpc_problems_id_fk" FOREIGN KEY ("problem_id") REFERENCES "public"."icpc_problems"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_problem_solutions" ADD CONSTRAINT "icpc_problem_solutions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_problems" ADD CONSTRAINT "icpc_problems_contest_id_icpc_contests_id_fk" FOREIGN KEY ("contest_id") REFERENCES "public"."icpc_contests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_staff" ADD CONSTRAINT "icpc_staff_contest_id_icpc_contests_id_fk" FOREIGN KEY ("contest_id") REFERENCES "public"."icpc_contests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_staff" ADD CONSTRAINT "icpc_staff_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_staff" ADD CONSTRAINT "icpc_staff_assigned_by_users_id_fk" FOREIGN KEY ("assigned_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_team_members" ADD CONSTRAINT "icpc_team_members_team_id_icpc_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."icpc_teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_team_members" ADD CONSTRAINT "icpc_team_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_teams" ADD CONSTRAINT "icpc_teams_contest_id_icpc_contests_id_fk" FOREIGN KEY ("contest_id") REFERENCES "public"."icpc_contests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_teams" ADD CONSTRAINT "icpc_teams_source_response_id_form_responses_id_fk" FOREIGN KEY ("source_response_id") REFERENCES "public"."form_responses"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "icpc_balloons_auto_uniq" ON "icpc_balloons" USING btree ("contest_id","team_id","problem_id") WHERE "icpc_balloons"."is_manual" = false AND "icpc_balloons"."problem_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "icpc_balloons_first_ever_uniq" ON "icpc_balloons" USING btree ("contest_id") WHERE "icpc_balloons"."is_first_ever_solve" = true;--> statement-breakpoint
CREATE UNIQUE INDEX "icpc_balloons_first_problem_uniq" ON "icpc_balloons" USING btree ("contest_id","problem_id") WHERE "icpc_balloons"."is_first_solve" = true AND "icpc_balloons"."problem_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "icpc_balloons_contest_status_idx" ON "icpc_balloons" USING btree ("contest_id","status","solved_at");--> statement-breakpoint
CREATE INDEX "icpc_balloons_claimed_by_idx" ON "icpc_balloons" USING btree ("contest_id","claimed_by");--> statement-breakpoint
CREATE INDEX "icpc_contests_status_starts_idx" ON "icpc_contests" USING btree ("status","starts_at");--> statement-breakpoint
CREATE INDEX "icpc_problem_solutions_problem_idx" ON "icpc_problem_solutions" USING btree ("problem_id");--> statement-breakpoint
CREATE UNIQUE INDEX "icpc_problems_contest_letter_uniq" ON "icpc_problems" USING btree ("contest_id","letter");--> statement-breakpoint
CREATE UNIQUE INDEX "icpc_problems_contest_dj_uniq" ON "icpc_problems" USING btree ("contest_id","domjudge_problem_id") WHERE "icpc_problems"."domjudge_problem_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "icpc_problems_contest_idx" ON "icpc_problems" USING btree ("contest_id");--> statement-breakpoint
CREATE INDEX "icpc_staff_user_idx" ON "icpc_staff" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "icpc_team_members_team_idx" ON "icpc_team_members" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX "icpc_team_members_user_idx" ON "icpc_team_members" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "icpc_teams_contest_username_uniq" ON "icpc_teams" USING btree ("contest_id","login_username");--> statement-breakpoint
CREATE UNIQUE INDEX "icpc_teams_contest_dj_uniq" ON "icpc_teams" USING btree ("contest_id","domjudge_team_id") WHERE "icpc_teams"."domjudge_team_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "icpc_teams_contest_lab_idx" ON "icpc_teams" USING btree ("contest_id","lab","seat");--> statement-breakpoint
CREATE INDEX "icpc_teams_source_response_idx" ON "icpc_teams" USING btree ("source_response_id");