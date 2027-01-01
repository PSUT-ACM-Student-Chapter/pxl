-- Additive migration for #823: per-edition HIIT audience (rating / batch / member kind / specific people)
-- and placement (featured on Home, listed on /hiit only, or link-only). Defaults keep every existing
-- edition public and featured, so old code keeps working during the rolling deploy.

ALTER TABLE "hiit_editions" ADD COLUMN IF NOT EXISTS "audience" jsonb DEFAULT '{}'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "hiit_editions" ADD COLUMN IF NOT EXISTS "placement" text DEFAULT 'featured' NOT NULL;
