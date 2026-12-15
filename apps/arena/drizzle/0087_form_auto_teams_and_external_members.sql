CREATE TABLE IF NOT EXISTS "team_external_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team_id" uuid NOT NULL,
	"name" text NOT NULL,
	"email" text,
	"student_id" text,
	"cf_handle" text,
	"role" text DEFAULT 'member' NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "forms" ADD COLUMN IF NOT EXISTS "auto_create_teams_on_close" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "forms" ADD COLUMN IF NOT EXISTS "teams_synced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "teams" ADD COLUMN IF NOT EXISTS "source_form_id" uuid;--> statement-breakpoint
ALTER TABLE "teams" ADD COLUMN IF NOT EXISTS "source_response_id" uuid;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "team_external_members" ADD CONSTRAINT "team_external_members_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "team_external_members_team_idx" ON "team_external_members" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "team_external_members_email_idx" ON "team_external_members" USING btree ("email") WHERE "team_external_members"."email" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "team_external_members_sid_idx" ON "team_external_members" USING btree ("student_id") WHERE "team_external_members"."student_id" is not null;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "teams" ADD CONSTRAINT "teams_source_form_id_forms_id_fk" FOREIGN KEY ("source_form_id") REFERENCES "public"."forms"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "teams" ADD CONSTRAINT "teams_source_response_id_form_responses_id_fk" FOREIGN KEY ("source_response_id") REFERENCES "public"."form_responses"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "teams_source_form_idx" ON "teams" USING btree ("source_form_id") WHERE "teams"."source_form_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "teams_source_response_unique_idx" ON "teams" USING btree ("source_response_id") WHERE "teams"."source_response_id" is not null;
