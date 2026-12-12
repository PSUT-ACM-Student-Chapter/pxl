-- Allow lab-login ICPC teams to participate in IDE Contest Mode without an Arena user account.
ALTER TABLE "ide_contest_participants" ALTER COLUMN "user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "ide_contest_participants" ADD COLUMN IF NOT EXISTS "icpc_team_id" uuid REFERENCES "public"."icpc_teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ide_contest_participants_session_team_uidx" ON "ide_contest_participants" USING btree ("session_id", "icpc_team_id") WHERE ("icpc_team_id" IS NOT NULL);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ide_contest_participants_team_idx" ON "ide_contest_participants" USING btree ("icpc_team_id");--> statement-breakpoint

ALTER TABLE "ide_contest_events" ALTER COLUMN "user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "ide_contest_events" ADD COLUMN IF NOT EXISTS "icpc_team_id" uuid REFERENCES "public"."icpc_teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "ide_contest_snapshots" ALTER COLUMN "user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "ide_contest_snapshots" ADD COLUMN IF NOT EXISTS "icpc_team_id" uuid REFERENCES "public"."icpc_teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint

-- Append-only audit log for critical ICPC judge & admin actions.
CREATE TABLE IF NOT EXISTS "icpc_judge_audit_log" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "contest_id" uuid NOT NULL REFERENCES "public"."icpc_contests"("id") ON DELETE cascade ON UPDATE no action,
  "actor_user_id" uuid REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action,
  "actor_name" text NOT NULL,
  "action" text NOT NULL,
  "target_type" text NOT NULL,
  "target_id" text NOT NULL,
  "summary" text NOT NULL,
  "details" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "icpc_judge_audit_log_contest_created_idx" ON "icpc_judge_audit_log" USING btree ("contest_id", "created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "icpc_judge_audit_log_target_idx" ON "icpc_judge_audit_log" USING btree ("contest_id", "target_type", "target_id", "created_at");--> statement-breakpoint

-- Enforce 1-to-1 DOMjudge contest isolation at the database level.
CREATE UNIQUE INDEX IF NOT EXISTS "icpc_contests_domjudge_contest_id_uidx" ON "icpc_contests" USING btree ("domjudge_contest_id") WHERE ("domjudge_contest_id" IS NOT NULL);
