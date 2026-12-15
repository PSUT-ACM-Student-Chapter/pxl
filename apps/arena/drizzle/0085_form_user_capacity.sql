ALTER TABLE "forms" ADD COLUMN IF NOT EXISTS "max_users" integer;
--> statement-breakpoint
ALTER TABLE "forms" ADD COLUMN IF NOT EXISTS "allow_user_cap_overflow" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "form_responses" ADD COLUMN IF NOT EXISTS "party_size" integer DEFAULT 1 NOT NULL;