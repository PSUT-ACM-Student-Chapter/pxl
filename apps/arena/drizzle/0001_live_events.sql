CREATE TABLE "live_events" (
	"submission_id" bigint PRIMARY KEY NOT NULL,
	"contest_id" integer NOT NULL,
	"user_id" uuid NOT NULL,
	"problem_index" text NOT NULL,
	"problem_name" text NOT NULL,
	"verdict" text NOT NULL,
	"passed_tests" integer DEFAULT 0 NOT NULL,
	"relative_sec" integer NOT NULL,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "live_events" ADD CONSTRAINT "live_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "live_events_contest_idx" ON "live_events" USING btree ("contest_id","at");