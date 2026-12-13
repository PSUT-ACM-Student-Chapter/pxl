ALTER TABLE "icpc_contests" ADD COLUMN IF NOT EXISTS "judging_mode" text DEFAULT 'auto' NOT NULL;
--> statement-breakpoint
ALTER TABLE "icpc_contests" ADD COLUMN IF NOT EXISTS "block_post_ac_submissions" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "icpc_contests" ADD COLUMN IF NOT EXISTS "ide_restrictions" jsonb DEFAULT '{"disableShare":true,"disableUpload":true,"disableDownload":false,"disableTemplates":false,"disableExternalPaste":false,"disablePresent":false}'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "ide_contest_sessions" ADD COLUMN IF NOT EXISTS "target_icpc_contest_id" uuid REFERENCES "icpc_contests"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "ide_contest_sessions" ADD COLUMN IF NOT EXISTS "restrictions" jsonb DEFAULT '{"disableShare":true,"disableUpload":true,"disableDownload":false,"disableTemplates":false,"disableExternalPaste":false,"disablePresent":false}'::jsonb NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ide_contest_sessions_icpc_idx" ON "ide_contest_sessions" ("target_icpc_contest_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ide_contest_sessions_active_icpc_uniq" ON "ide_contest_sessions" ("target_icpc_contest_id") WHERE "status" = 'active' AND "target_icpc_contest_id" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "icpc_submission_reviews" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "contest_id" uuid NOT NULL REFERENCES "icpc_contests"("id") ON DELETE CASCADE,
  "domjudge_submission_id" text NOT NULL,
  "verdict" text NOT NULL,
  "note" text,
  "reviewed_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "reviewed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "icpc_submission_reviews_contest_sub_uniq" ON "icpc_submission_reviews" ("contest_id", "domjudge_submission_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "icpc_submission_reviews_contest_idx" ON "icpc_submission_reviews" ("contest_id");
