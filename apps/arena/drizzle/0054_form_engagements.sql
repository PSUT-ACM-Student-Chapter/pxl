CREATE TABLE IF NOT EXISTS "form_engagements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"form_id" uuid NOT NULL REFERENCES "forms"("id") ON DELETE cascade,
	"user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
	"stage" text DEFAULT 'opened' NOT NULL,
	"answered_count" integer DEFAULT 0 NOT NULL,
	"total_questions" integer DEFAULT 0 NOT NULL,
	"last_section_title" text,
	"draft_answers" jsonb,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_active_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "form_engagements_form_user_idx" ON "form_engagements" USING btree ("form_id","user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "form_engagements_form_stage_idx" ON "form_engagements" USING btree ("form_id","stage","last_active_at");
