CREATE TABLE "problem_samples" (
	"problem_key" text PRIMARY KEY NOT NULL,
	"tests" jsonb NOT NULL,
	"added_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "problem_samples" ADD CONSTRAINT "problem_samples_added_by_users_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;