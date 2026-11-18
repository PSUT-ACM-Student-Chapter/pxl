CREATE TABLE "coach_rules" (
	"coaching_id" uuid NOT NULL,
	"rule" text NOT NULL,
	"count" integer NOT NULL,
	"offset" integer NOT NULL,
	"days" integer NOT NULL,
	"on_since" timestamp with time zone,
	CONSTRAINT "coach_rules_coaching_id_rule_pk" PRIMARY KEY("coaching_id","rule")
);
--> statement-breakpoint
ALTER TABLE "coach_rules" ADD CONSTRAINT "coach_rules_coaching_id_coachings_id_fk" FOREIGN KEY ("coaching_id") REFERENCES "public"."coachings"("id") ON DELETE cascade ON UPDATE no action;