ALTER TABLE "form_responses" ADD COLUMN IF NOT EXISTS "attendance_status" text;--> statement-breakpoint
ALTER TABLE "form_responses" ADD COLUMN IF NOT EXISTS "attendance_decline_scope" text;--> statement-breakpoint
ALTER TABLE "form_responses" ADD COLUMN IF NOT EXISTS "attendance_sent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "form_responses" ADD COLUMN IF NOT EXISTS "attendance_sent_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "form_responses" ADD COLUMN IF NOT EXISTS "attendance_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "form_responses" ADD COLUMN IF NOT EXISTS "attendance_actor_email" text;--> statement-breakpoint
ALTER TABLE "form_responses" ADD COLUMN IF NOT EXISTS "attendance_actor_name" text;--> statement-breakpoint
ALTER TABLE "form_responses" ADD COLUMN IF NOT EXISTS "attendance_note" text;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "form_responses_attendance_idx" ON "form_responses" USING btree ("form_id","attendance_status");