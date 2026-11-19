CREATE TABLE "coach_hints" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"assignment_id" uuid NOT NULL,
	"position" smallint NOT NULL,
	"body" text NOT NULL,
	"after_min" integer NOT NULL,
	"opened_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "coach_assignments" ADD COLUMN "started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "coach_hints" ADD CONSTRAINT "coach_hints_assignment_id_coach_assignments_id_fk" FOREIGN KEY ("assignment_id") REFERENCES "public"."coach_assignments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "coach_hints_assignment_position_idx" ON "coach_hints" USING btree ("assignment_id","position");