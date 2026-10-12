CREATE TYPE "public"."quest_status" AS ENUM('active', 'solved', 'abandoned', 'expired', 'void');--> statement-breakpoint
CREATE TABLE "daily_problems" (
	"day" text NOT NULL,
	"tier" integer NOT NULL,
	"problem_key" text NOT NULL,
	"problem_name" text NOT NULL,
	"problem_rating" integer NOT NULL,
	CONSTRAINT "daily_problems_day_tier_pk" PRIMARY KEY("day","tier")
);
--> statement-breakpoint
CREATE TABLE "daily_solves" (
	"day" text NOT NULL,
	"tier" integer NOT NULL,
	"user_id" uuid NOT NULL,
	"solved_at" timestamp with time zone NOT NULL,
	"seconds" integer NOT NULL,
	CONSTRAINT "daily_solves_day_tier_user_id_pk" PRIMARY KEY("day","tier","user_id")
);
--> statement-breakpoint
CREATE TABLE "quests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"status" "quest_status" DEFAULT 'active' NOT NULL,
	"chosen_rating" integer NOT NULL,
	"chosen_tag" text,
	"problem_key" text NOT NULL,
	"problem_name" text NOT NULL,
	"problem_rating" integer NOT NULL,
	"tags" text[] DEFAULT '{}' NOT NULL,
	"rating_at_roll" integer,
	"rolled_at" timestamp with time zone DEFAULT now() NOT NULL,
	"rerolls" integer DEFAULT 0 NOT NULL,
	"combo_before" integer DEFAULT 0 NOT NULL,
	"solved_at" timestamp with time zone,
	"submission_id" bigint,
	"gp" integer,
	"ended_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "quest_combo" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "daily_solves" ADD CONSTRAINT "daily_solves_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quests" ADD CONSTRAINT "quests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "daily_solves_user_idx" ON "daily_solves" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "quests_one_active_idx" ON "quests" USING btree ("user_id") WHERE "quests"."status" = 'active';--> statement-breakpoint
CREATE INDEX "quests_user_idx" ON "quests" USING btree ("user_id","ended_at");