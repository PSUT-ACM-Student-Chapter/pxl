ALTER TABLE "icpc_clarifications" ADD COLUMN IF NOT EXISTS "archived_at" timestamp with time zone;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "icpc_clarifications_contest_archived_created_idx" ON "icpc_clarifications" USING btree ("contest_id","archived_at","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "icpc_clarifications_contest_parent_created_idx" ON "icpc_clarifications" USING btree ("contest_id","parent_id","created_at","is_broadcast") WHERE "parent_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "icpc_submissions_contest_verdict_submitted_idx" ON "icpc_submissions" USING btree ("contest_id","effective_verdict","submitted_at");
