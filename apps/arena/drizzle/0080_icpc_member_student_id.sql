-- Store PSUT student ID on ICPC team members so Arena accounts can be linked at import time or on contest-day lab login.
ALTER TABLE "icpc_team_members" ADD COLUMN IF NOT EXISTS "student_id" text;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "icpc_team_members_student_id_idx" ON "icpc_team_members" USING btree ("student_id") WHERE ("student_id" IS NOT NULL);