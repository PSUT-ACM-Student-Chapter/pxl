CREATE TABLE "trainee_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"problem_key" text,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "trainee_notes" ADD CONSTRAINT "trainee_notes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "trainee_notes_one_cheatsheet_idx" ON "trainee_notes" USING btree ("user_id") WHERE "trainee_notes"."kind" = 'cheatsheet';--> statement-breakpoint
CREATE INDEX "trainee_notes_user_idx" ON "trainee_notes" USING btree ("user_id","updated_at");