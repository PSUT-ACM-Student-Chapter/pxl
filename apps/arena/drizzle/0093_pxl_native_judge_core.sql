CREATE TABLE "cluster_events" (
	"event_id" text PRIMARY KEY NOT NULL,
	"origin_node_id" text NOT NULL,
	"origin_seq" bigint NOT NULL,
	"contest_id" uuid,
	"event_type" text NOT NULL,
	"hlc_ts" text NOT NULL,
	"payload" jsonb NOT NULL,
	"signer_node_id" text,
	"signature" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cluster_nodes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"node_id" text NOT NULL,
	"name" text NOT NULL,
	"role" text NOT NULL,
	"public_key_ed25519" text,
	"token_hash" text NOT NULL,
	"scoped_contest_id" uuid,
	"status" text DEFAULT 'active' NOT NULL,
	"revoked_at" timestamp with time zone,
	"last_seen_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cluster_nodes_node_id_unique" UNIQUE("node_id"),
	CONSTRAINT "cluster_nodes_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "cluster_watermarks" (
	"origin_node_id" text PRIMARY KEY NOT NULL,
	"last_seq" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "icpc_clarifications" (
	"id" text PRIMARY KEY NOT NULL,
	"contest_id" uuid NOT NULL,
	"problem_id" uuid,
	"from_team_id" uuid,
	"to_team_id" uuid,
	"parent_id" text,
	"body" text NOT NULL,
	"is_broadcast" boolean DEFAULT false NOT NULL,
	"author_role" text NOT NULL,
	"author_user_id" uuid,
	"answered" boolean DEFAULT false NOT NULL,
	"contest_time" text DEFAULT '0:00:00' NOT NULL,
	"domjudge_clarification_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "icpc_judgements" (
	"id" text PRIMARY KEY NOT NULL,
	"submission_id" text NOT NULL,
	"contest_id" uuid NOT NULL,
	"problem_revision_id" uuid,
	"judge_spec_hash" text,
	"attempt_epoch" integer DEFAULT 1 NOT NULL,
	"worker_id" text,
	"is_reference_verified" boolean DEFAULT false NOT NULL,
	"needs_reference_verify" boolean DEFAULT false NOT NULL,
	"verdict" text NOT NULL,
	"max_cpu_ms" integer,
	"raw_cpu_ms" integer,
	"max_memory_kb" integer,
	"toolchain_hash" text,
	"compile_output" text,
	"runs_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "icpc_problem_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"problem_id" uuid NOT NULL,
	"contest_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"status" text DEFAULT 'published' NOT NULL,
	"manifest_json" jsonb NOT NULL,
	"manifest_sha256" text NOT NULL,
	"judge_spec_hash" text NOT NULL,
	"testcase_count" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "icpc_submissions" (
	"id" text PRIMARY KEY NOT NULL,
	"contest_id" uuid NOT NULL,
	"problem_id" uuid NOT NULL,
	"team_id" uuid,
	"user_id" uuid,
	"language" text NOT NULL,
	"filename" text NOT NULL,
	"source_code" text NOT NULL,
	"source_sha256" text NOT NULL,
	"client_dedup_key" text,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"contest_time_ms" integer DEFAULT 0 NOT NULL,
	"auto_verdict" text,
	"auto_judgement_id" text,
	"manual_verdict" text,
	"manual_note" text,
	"manual_by_user_id" uuid,
	"manual_by_name" text,
	"manual_at" timestamp with time zone,
	"verdict_source" text DEFAULT 'auto' NOT NULL,
	"effective_verdict" text DEFAULT 'PENDING' NOT NULL,
	"max_run_time_ms" integer,
	"domjudge_submission_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "icpc_testcase_preview_results" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"preview_id" uuid NOT NULL,
	"target_kind" text NOT NULL,
	"submission_id" text,
	"model_solution_id" uuid,
	"label" text NOT NULL,
	"old_verdict" text NOT NULL,
	"new_verdict" text NOT NULL,
	"verdict_changed" boolean DEFAULT false NOT NULL,
	"run_time_ms" integer,
	"memory_kb" integer,
	"checker_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "icpc_testcase_previews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contest_id" uuid NOT NULL,
	"problem_id" uuid NOT NULL,
	"base_revision_id" uuid,
	"testcase_name" text NOT NULL,
	"group_name" text DEFAULT 'secret' NOT NULL,
	"in_sha256" text NOT NULL,
	"in_bytes" integer DEFAULT 0 NOT NULL,
	"ans_sha256" text NOT NULL,
	"ans_bytes" integer DEFAULT 0 NOT NULL,
	"target_scope" text DEFAULT 'models_and_ac' NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"total_targets" integer DEFAULT 0 NOT NULL,
	"completed_targets" integer DEFAULT 0 NOT NULL,
	"flipped_count" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"committed_revision_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "judge_jobs" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"contest_id" uuid,
	"submission_id" text,
	"problem_id" uuid,
	"team_id" uuid,
	"priority" smallint DEFAULT 0 NOT NULL,
	"required_pool" text DEFAULT 'official' NOT NULL,
	"payload_json" jsonb NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"attempt_epoch" integer DEFAULT 0 NOT NULL,
	"claimed_by_worker_id" text,
	"stage" text DEFAULT 'queued' NOT NULL,
	"stage_started_at" timestamp with time zone,
	"progress_index" integer DEFAULT 0 NOT NULL,
	"total_cases" integer DEFAULT 0 NOT NULL,
	"lease_expires_at" timestamp with time zone,
	"hard_deadline_at" timestamp with time zone,
	"failure_count" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "judge_workers" (
	"id" text PRIMARY KEY NOT NULL,
	"node_id" text NOT NULL,
	"name" text NOT NULL,
	"pool" text DEFAULT 'official' NOT NULL,
	"arch" text DEFAULT 'x86_64' NOT NULL,
	"isolation_mode" text DEFAULT 'linux_isolate' NOT NULL,
	"cpu_scale_milli" integer DEFAULT 1000 NOT NULL,
	"slots" integer DEFAULT 1 NOT NULL,
	"active_slots" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'online' NOT NULL,
	"consecutive_failures" integer DEFAULT 0 NOT NULL,
	"warm_problems_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "icpc_contests" ADD COLUMN "judge_backend" text DEFAULT 'domjudge' NOT NULL;--> statement-breakpoint
ALTER TABLE "icpc_contests" ADD COLUMN "shadow_domjudge_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "icpc_contests" ADD COLUMN "active_snapshot_hash" text;--> statement-breakpoint
ALTER TABLE "icpc_contests" ADD COLUMN "config_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "icpc_contests" ADD COLUMN "hlc_ts" text;--> statement-breakpoint
ALTER TABLE "icpc_problems" ADD COLUMN "active_revision_id" uuid;--> statement-breakpoint
ALTER TABLE "icpc_problems" ADD COLUMN "manifest_sha256" text;--> statement-breakpoint
ALTER TABLE "icpc_problems" ADD COLUMN "judge_spec_hash" text;--> statement-breakpoint
ALTER TABLE "cluster_events" ADD CONSTRAINT "cluster_events_contest_id_icpc_contests_id_fk" FOREIGN KEY ("contest_id") REFERENCES "public"."icpc_contests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cluster_nodes" ADD CONSTRAINT "cluster_nodes_scoped_contest_id_icpc_contests_id_fk" FOREIGN KEY ("scoped_contest_id") REFERENCES "public"."icpc_contests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cluster_nodes" ADD CONSTRAINT "cluster_nodes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_clarifications" ADD CONSTRAINT "icpc_clarifications_contest_id_icpc_contests_id_fk" FOREIGN KEY ("contest_id") REFERENCES "public"."icpc_contests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_clarifications" ADD CONSTRAINT "icpc_clarifications_problem_id_icpc_problems_id_fk" FOREIGN KEY ("problem_id") REFERENCES "public"."icpc_problems"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_clarifications" ADD CONSTRAINT "icpc_clarifications_from_team_id_icpc_teams_id_fk" FOREIGN KEY ("from_team_id") REFERENCES "public"."icpc_teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_clarifications" ADD CONSTRAINT "icpc_clarifications_to_team_id_icpc_teams_id_fk" FOREIGN KEY ("to_team_id") REFERENCES "public"."icpc_teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_clarifications" ADD CONSTRAINT "icpc_clarifications_parent_id_icpc_clarifications_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."icpc_clarifications"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_clarifications" ADD CONSTRAINT "icpc_clarifications_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_judgements" ADD CONSTRAINT "icpc_judgements_submission_id_icpc_submissions_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."icpc_submissions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_judgements" ADD CONSTRAINT "icpc_judgements_contest_id_icpc_contests_id_fk" FOREIGN KEY ("contest_id") REFERENCES "public"."icpc_contests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_judgements" ADD CONSTRAINT "icpc_judgements_problem_revision_id_icpc_problem_revisions_id_fk" FOREIGN KEY ("problem_revision_id") REFERENCES "public"."icpc_problem_revisions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_problem_revisions" ADD CONSTRAINT "icpc_problem_revisions_problem_id_icpc_problems_id_fk" FOREIGN KEY ("problem_id") REFERENCES "public"."icpc_problems"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_problem_revisions" ADD CONSTRAINT "icpc_problem_revisions_contest_id_icpc_contests_id_fk" FOREIGN KEY ("contest_id") REFERENCES "public"."icpc_contests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_problem_revisions" ADD CONSTRAINT "icpc_problem_revisions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_submissions" ADD CONSTRAINT "icpc_submissions_contest_id_icpc_contests_id_fk" FOREIGN KEY ("contest_id") REFERENCES "public"."icpc_contests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_submissions" ADD CONSTRAINT "icpc_submissions_problem_id_icpc_problems_id_fk" FOREIGN KEY ("problem_id") REFERENCES "public"."icpc_problems"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_submissions" ADD CONSTRAINT "icpc_submissions_team_id_icpc_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."icpc_teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_submissions" ADD CONSTRAINT "icpc_submissions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_submissions" ADD CONSTRAINT "icpc_submissions_manual_by_user_id_users_id_fk" FOREIGN KEY ("manual_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_testcase_preview_results" ADD CONSTRAINT "icpc_testcase_preview_results_preview_id_icpc_testcase_previews_id_fk" FOREIGN KEY ("preview_id") REFERENCES "public"."icpc_testcase_previews"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_testcase_preview_results" ADD CONSTRAINT "icpc_testcase_preview_results_submission_id_icpc_submissions_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."icpc_submissions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_testcase_preview_results" ADD CONSTRAINT "icpc_testcase_preview_results_model_solution_id_icpc_problem_solutions_id_fk" FOREIGN KEY ("model_solution_id") REFERENCES "public"."icpc_problem_solutions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_testcase_previews" ADD CONSTRAINT "icpc_testcase_previews_contest_id_icpc_contests_id_fk" FOREIGN KEY ("contest_id") REFERENCES "public"."icpc_contests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_testcase_previews" ADD CONSTRAINT "icpc_testcase_previews_problem_id_icpc_problems_id_fk" FOREIGN KEY ("problem_id") REFERENCES "public"."icpc_problems"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_testcase_previews" ADD CONSTRAINT "icpc_testcase_previews_base_revision_id_icpc_problem_revisions_id_fk" FOREIGN KEY ("base_revision_id") REFERENCES "public"."icpc_problem_revisions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_testcase_previews" ADD CONSTRAINT "icpc_testcase_previews_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_testcase_previews" ADD CONSTRAINT "icpc_testcase_previews_committed_revision_id_icpc_problem_revisions_id_fk" FOREIGN KEY ("committed_revision_id") REFERENCES "public"."icpc_problem_revisions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "judge_jobs" ADD CONSTRAINT "judge_jobs_contest_id_icpc_contests_id_fk" FOREIGN KEY ("contest_id") REFERENCES "public"."icpc_contests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "judge_jobs" ADD CONSTRAINT "judge_jobs_submission_id_icpc_submissions_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."icpc_submissions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "judge_jobs" ADD CONSTRAINT "judge_jobs_problem_id_icpc_problems_id_fk" FOREIGN KEY ("problem_id") REFERENCES "public"."icpc_problems"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "judge_jobs" ADD CONSTRAINT "judge_jobs_team_id_icpc_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."icpc_teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "judge_workers" ADD CONSTRAINT "judge_workers_node_id_cluster_nodes_node_id_fk" FOREIGN KEY ("node_id") REFERENCES "public"."cluster_nodes"("node_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cluster_events_origin_seq_uniq" ON "cluster_events" USING btree ("origin_node_id","origin_seq");--> statement-breakpoint
CREATE INDEX "cluster_events_contest_hlc_idx" ON "cluster_events" USING btree ("contest_id","hlc_ts");--> statement-breakpoint
CREATE INDEX "cluster_events_created_idx" ON "cluster_events" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "cluster_nodes_role_status_idx" ON "cluster_nodes" USING btree ("role","status");--> statement-breakpoint
CREATE INDEX "cluster_nodes_contest_idx" ON "cluster_nodes" USING btree ("scoped_contest_id");--> statement-breakpoint
CREATE INDEX "icpc_clarifications_contest_created_idx" ON "icpc_clarifications" USING btree ("contest_id","created_at");--> statement-breakpoint
CREATE INDEX "icpc_clarifications_contest_team_idx" ON "icpc_clarifications" USING btree ("contest_id","from_team_id","to_team_id");--> statement-breakpoint
CREATE INDEX "icpc_judgements_submission_idx" ON "icpc_judgements" USING btree ("submission_id","created_at");--> statement-breakpoint
CREATE INDEX "icpc_judgements_contest_idx" ON "icpc_judgements" USING btree ("contest_id","created_at");--> statement-breakpoint
CREATE INDEX "icpc_judgements_memo_idx" ON "icpc_judgements" USING btree ("judge_spec_hash","toolchain_hash","is_reference_verified");--> statement-breakpoint
CREATE UNIQUE INDEX "icpc_problem_revisions_problem_rev_uniq" ON "icpc_problem_revisions" USING btree ("problem_id","revision");--> statement-breakpoint
CREATE INDEX "icpc_problem_revisions_contest_idx" ON "icpc_problem_revisions" USING btree ("contest_id","problem_id");--> statement-breakpoint
CREATE INDEX "icpc_problem_revisions_manifest_idx" ON "icpc_problem_revisions" USING btree ("manifest_sha256");--> statement-breakpoint
CREATE UNIQUE INDEX "icpc_submissions_client_dedup_uniq" ON "icpc_submissions" USING btree ("contest_id","team_id","client_dedup_key") WHERE "icpc_submissions"."client_dedup_key" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "icpc_submissions_contest_time_idx" ON "icpc_submissions" USING btree ("contest_id","submitted_at");--> statement-breakpoint
CREATE INDEX "icpc_submissions_contest_team_prob_idx" ON "icpc_submissions" USING btree ("contest_id","team_id","problem_id");--> statement-breakpoint
CREATE INDEX "icpc_submissions_contest_prob_verdict_idx" ON "icpc_submissions" USING btree ("contest_id","problem_id","effective_verdict");--> statement-breakpoint
CREATE INDEX "icpc_submissions_contest_source_sha_idx" ON "icpc_submissions" USING btree ("contest_id","source_sha256");--> statement-breakpoint
CREATE INDEX "icpc_testcase_preview_results_preview_idx" ON "icpc_testcase_preview_results" USING btree ("preview_id","verdict_changed");--> statement-breakpoint
CREATE INDEX "icpc_testcase_previews_problem_idx" ON "icpc_testcase_previews" USING btree ("problem_id","status","created_at");--> statement-breakpoint
CREATE INDEX "judge_jobs_queue_claim_idx" ON "judge_jobs" USING btree ("status","priority","required_pool","created_at");--> statement-breakpoint
CREATE INDEX "judge_jobs_lease_expiry_idx" ON "judge_jobs" USING btree ("status","lease_expires_at");--> statement-breakpoint
CREATE INDEX "judge_jobs_contest_status_idx" ON "judge_jobs" USING btree ("contest_id","status");--> statement-breakpoint
CREATE INDEX "judge_jobs_submission_idx" ON "judge_jobs" USING btree ("submission_id");--> statement-breakpoint
CREATE UNIQUE INDEX "judge_jobs_active_submission_uniq" ON "judge_jobs" USING btree ("submission_id") WHERE "judge_jobs"."kind" = 'submission' AND "judge_jobs"."status" IN ('queued', 'running');--> statement-breakpoint
CREATE INDEX "judge_workers_pool_status_idx" ON "judge_workers" USING btree ("pool","status","last_seen_at");--> statement-breakpoint
CREATE INDEX "judge_workers_node_idx" ON "judge_workers" USING btree ("node_id");
--> statement-breakpoint
CREATE SEQUENCE IF NOT EXISTS "cluster_events_local_seq" START WITH 1 INCREMENT BY 1;
