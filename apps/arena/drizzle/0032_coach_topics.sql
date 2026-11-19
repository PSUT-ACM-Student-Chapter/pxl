CREATE TABLE "coach_topics" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"coaching_id" uuid NOT NULL,
	"title" text NOT NULL,
	"link" text,
	"note" text,
	"status" text DEFAULT 'todo' NOT NULL,
	"status_by" uuid,
	"status_at" timestamp with time zone,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "coach_assignments" ADD COLUMN "topic_id" uuid;--> statement-breakpoint
ALTER TABLE "coach_topics" ADD CONSTRAINT "coach_topics_coaching_id_coachings_id_fk" FOREIGN KEY ("coaching_id") REFERENCES "public"."coachings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coach_topics" ADD CONSTRAINT "coach_topics_status_by_users_id_fk" FOREIGN KEY ("status_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "coach_topics_coaching_idx" ON "coach_topics" USING btree ("coaching_id","position");--> statement-breakpoint
ALTER TABLE "coach_assignments" ADD CONSTRAINT "coach_assignments_topic_id_coach_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."coach_topics"("id") ON DELETE set null ON UPDATE no action;