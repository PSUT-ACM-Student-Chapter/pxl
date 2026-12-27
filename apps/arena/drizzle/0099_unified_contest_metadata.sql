ALTER TABLE "minidivs" ADD COLUMN IF NOT EXISTS "delivery_mode" text DEFAULT 'online' NOT NULL;--> statement-breakpoint
ALTER TABLE "minidivs" ADD COLUMN IF NOT EXISTS "venue" text;--> statement-breakpoint
ALTER TABLE "minidivs" ADD COLUMN IF NOT EXISTS "problem_source" text DEFAULT 'codeforces' NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "minidivs_created_at_idx" ON "minidivs" USING btree ("created_at");--> statement-breakpoint
ALTER TABLE "tournaments" ADD COLUMN IF NOT EXISTS "delivery_mode" text DEFAULT 'online' NOT NULL;--> statement-breakpoint
ALTER TABLE "tournaments" ADD COLUMN IF NOT EXISTS "venue" text;--> statement-breakpoint
ALTER TABLE "tournaments" ADD COLUMN IF NOT EXISTS "problem_source" text DEFAULT 'codeforces' NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tournaments_created_at_idx" ON "tournaments" USING btree ("created_at");--> statement-breakpoint
ALTER TABLE "icpc_contests" ADD COLUMN IF NOT EXISTS "delivery_mode" text DEFAULT 'onsite' NOT NULL;--> statement-breakpoint
ALTER TABLE "icpc_contests" ADD COLUMN IF NOT EXISTS "venue" text;--> statement-breakpoint
ALTER TABLE "icpc_contests" ADD COLUMN IF NOT EXISTS "problem_source" text DEFAULT 'polygon' NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "icpc_contests_starts_at_idx" ON "icpc_contests" USING btree ("starts_at");
