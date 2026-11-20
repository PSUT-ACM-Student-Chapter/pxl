CREATE TABLE "coach_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"coaching_id" uuid NOT NULL,
	"assignment_id" uuid,
	"topic_id" uuid,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"check_sent_at" timestamp with time zone,
	"auto_stopped" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "coach_sessions" ADD CONSTRAINT "coach_sessions_coaching_id_coachings_id_fk" FOREIGN KEY ("coaching_id") REFERENCES "public"."coachings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coach_sessions" ADD CONSTRAINT "coach_sessions_assignment_id_coach_assignments_id_fk" FOREIGN KEY ("assignment_id") REFERENCES "public"."coach_assignments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coach_sessions" ADD CONSTRAINT "coach_sessions_topic_id_coach_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."coach_topics"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "coach_sessions_one_running_idx" ON "coach_sessions" USING btree ("coaching_id") WHERE "coach_sessions"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "coach_sessions_coaching_idx" ON "coach_sessions" USING btree ("coaching_id","started_at");