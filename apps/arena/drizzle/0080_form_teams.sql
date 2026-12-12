CREATE TABLE "form_team_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team_id" uuid NOT NULL,
	"form_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "form_teams" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"form_id" uuid NOT NULL,
	"name" text NOT NULL,
	"note" text,
	"source" text DEFAULT 'manual' NOT NULL,
	"members_snapshot" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"share_email" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "icpc_judge_audit_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contest_id" uuid NOT NULL,
	"actor_user_id" uuid,
	"actor_name" text NOT NULL,
	"action" text NOT NULL,
	"target_type" text NOT NULL,
	"target_id" text NOT NULL,
	"summary" text NOT NULL,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ide_contest_events" ALTER COLUMN "user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "ide_contest_participants" ALTER COLUMN "user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "ide_contest_snapshots" ALTER COLUMN "user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "ide_contest_events" ADD COLUMN "icpc_team_id" uuid;--> statement-breakpoint
ALTER TABLE "ide_contest_participants" ADD COLUMN "icpc_team_id" uuid;--> statement-breakpoint
ALTER TABLE "ide_contest_snapshots" ADD COLUMN "icpc_team_id" uuid;--> statement-breakpoint
ALTER TABLE "form_team_members" ADD CONSTRAINT "form_team_members_team_id_form_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."form_teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_team_members" ADD CONSTRAINT "form_team_members_form_id_forms_id_fk" FOREIGN KEY ("form_id") REFERENCES "public"."forms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_team_members" ADD CONSTRAINT "form_team_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_teams" ADD CONSTRAINT "form_teams_form_id_forms_id_fk" FOREIGN KEY ("form_id") REFERENCES "public"."forms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_teams" ADD CONSTRAINT "form_teams_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_judge_audit_log" ADD CONSTRAINT "icpc_judge_audit_log_contest_id_icpc_contests_id_fk" FOREIGN KEY ("contest_id") REFERENCES "public"."icpc_contests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_judge_audit_log" ADD CONSTRAINT "icpc_judge_audit_log_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "form_team_members_form_user_idx" ON "form_team_members" USING btree ("form_id","user_id");--> statement-breakpoint
CREATE INDEX "form_team_members_team_idx" ON "form_team_members" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX "form_teams_form_time_idx" ON "form_teams" USING btree ("form_id","created_at");--> statement-breakpoint
CREATE INDEX "icpc_judge_audit_log_contest_created_idx" ON "icpc_judge_audit_log" USING btree ("contest_id","created_at");--> statement-breakpoint
CREATE INDEX "icpc_judge_audit_log_target_idx" ON "icpc_judge_audit_log" USING btree ("contest_id","target_type","target_id","created_at");--> statement-breakpoint
ALTER TABLE "ide_contest_events" ADD CONSTRAINT "ide_contest_events_icpc_team_id_icpc_teams_id_fk" FOREIGN KEY ("icpc_team_id") REFERENCES "public"."icpc_teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ide_contest_participants" ADD CONSTRAINT "ide_contest_participants_icpc_team_id_icpc_teams_id_fk" FOREIGN KEY ("icpc_team_id") REFERENCES "public"."icpc_teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ide_contest_snapshots" ADD CONSTRAINT "ide_contest_snapshots_icpc_team_id_icpc_teams_id_fk" FOREIGN KEY ("icpc_team_id") REFERENCES "public"."icpc_teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "icpc_contests_domjudge_contest_id_uidx" ON "icpc_contests" USING btree ("domjudge_contest_id") WHERE "icpc_contests"."domjudge_contest_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "ide_contest_participants_session_team_uidx" ON "ide_contest_participants" USING btree ("session_id","icpc_team_id") WHERE "ide_contest_participants"."icpc_team_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "ide_contest_participants_team_idx" ON "ide_contest_participants" USING btree ("icpc_team_id");