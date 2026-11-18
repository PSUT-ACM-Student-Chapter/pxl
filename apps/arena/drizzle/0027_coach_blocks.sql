CREATE TABLE "coach_blocks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"coaching_id" uuid NOT NULL,
	"name" text NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "coach_assignments" ADD COLUMN "block_id" uuid;--> statement-breakpoint
ALTER TABLE "coach_goals" ADD COLUMN "block_id" uuid;--> statement-breakpoint
ALTER TABLE "coach_blocks" ADD CONSTRAINT "coach_blocks_coaching_id_coachings_id_fk" FOREIGN KEY ("coaching_id") REFERENCES "public"."coachings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "coach_blocks_coaching_idx" ON "coach_blocks" USING btree ("coaching_id","starts_on");--> statement-breakpoint
ALTER TABLE "coach_assignments" ADD CONSTRAINT "coach_assignments_block_id_coach_blocks_id_fk" FOREIGN KEY ("block_id") REFERENCES "public"."coach_blocks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coach_goals" ADD CONSTRAINT "coach_goals_block_id_coach_blocks_id_fk" FOREIGN KEY ("block_id") REFERENCES "public"."coach_blocks"("id") ON DELETE set null ON UPDATE no action;