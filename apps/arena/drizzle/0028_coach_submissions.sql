CREATE TABLE "coach_submissions" (
	"submission_id" bigint PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"contest_id" integer NOT NULL,
	"problem_key" text NOT NULL,
	"verdict" text NOT NULL,
	"passed_tests" integer NOT NULL,
	"participant_type" text NOT NULL,
	"relative_sec" integer,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "coach_submissions" ADD CONSTRAINT "coach_submissions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "coach_submissions_user_at_idx" ON "coach_submissions" USING btree ("user_id","at");--> statement-breakpoint
CREATE INDEX "coach_submissions_user_contest_idx" ON "coach_submissions" USING btree ("user_id","contest_id");