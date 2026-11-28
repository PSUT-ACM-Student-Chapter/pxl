ALTER TABLE "code_files" ADD COLUMN "template_kind" text;--> statement-breakpoint
ALTER TABLE "code_files" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "ide_templates" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
CREATE INDEX "code_files_templates_idx" ON "code_files" USING btree ("updated_at") WHERE "code_files"."template_kind" is not null and "code_files"."share_token" is not null and "code_files"."deleted_at" is null;