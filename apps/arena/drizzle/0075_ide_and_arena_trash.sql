DROP INDEX IF EXISTS "hiit_days_edition_num_idx";--> statement-breakpoint
ALTER TABLE "ide_workspaces" ADD COLUMN "trash" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "coach_charts" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "coach_goals" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "coach_notes" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "coach_topics" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "hiit_days" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "hiit_editions" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "todo_blocks" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "todo_tasks" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "track_items" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "track_templates" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "trainee_notes" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "coach_charts_deleted_idx" ON "coach_charts" USING btree ("deleted_at") WHERE "coach_charts"."deleted_at" is not null;--> statement-breakpoint
CREATE INDEX "coach_goals_deleted_idx" ON "coach_goals" USING btree ("deleted_at") WHERE "coach_goals"."deleted_at" is not null;--> statement-breakpoint
CREATE INDEX "coach_notes_deleted_idx" ON "coach_notes" USING btree ("deleted_at") WHERE "coach_notes"."deleted_at" is not null;--> statement-breakpoint
CREATE INDEX "coach_topics_deleted_idx" ON "coach_topics" USING btree ("deleted_at") WHERE "coach_topics"."deleted_at" is not null;--> statement-breakpoint
CREATE INDEX "hiit_days_deleted_idx" ON "hiit_days" USING btree ("deleted_at") WHERE "hiit_days"."deleted_at" is not null;--> statement-breakpoint
CREATE INDEX "hiit_editions_deleted_idx" ON "hiit_editions" USING btree ("deleted_at") WHERE "hiit_editions"."deleted_at" is not null;--> statement-breakpoint
CREATE INDEX "todo_blocks_deleted_idx" ON "todo_blocks" USING btree ("deleted_at") WHERE "todo_blocks"."deleted_at" is not null;--> statement-breakpoint
CREATE INDEX "todo_tasks_deleted_idx" ON "todo_tasks" USING btree ("deleted_at") WHERE "todo_tasks"."deleted_at" is not null;--> statement-breakpoint
CREATE INDEX "track_items_deleted_idx" ON "track_items" USING btree ("deleted_at") WHERE "track_items"."deleted_at" is not null;--> statement-breakpoint
CREATE INDEX "track_templates_deleted_idx" ON "track_templates" USING btree ("deleted_at") WHERE "track_templates"."deleted_at" is not null;--> statement-breakpoint
CREATE INDEX "trainee_notes_deleted_idx" ON "trainee_notes" USING btree ("deleted_at") WHERE "trainee_notes"."deleted_at" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "hiit_days_edition_num_idx" ON "hiit_days" USING btree ("edition_id","day_number") WHERE "hiit_days"."deleted_at" is null;