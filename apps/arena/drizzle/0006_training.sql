CREATE TYPE "public"."training_mode" AS ENUM('infinite', 'survival', 'timed15', 'timed30', 'timed60');--> statement-breakpoint
CREATE TABLE "trainings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"mode" "training_mode" NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"score" integer DEFAULT 0 NOT NULL,
	"lives" integer,
	"time_left_sec" integer,
	"rating" integer NOT NULL,
	"peak_rating" integer NOT NULL,
	"problem_key" text NOT NULL,
	"problem_name" text NOT NULL,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"seen" text[] DEFAULT '{}' NOT NULL
);
--> statement-breakpoint
ALTER TABLE "trainings" ADD CONSTRAINT "trainings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "trainings_one_active_idx" ON "trainings" USING btree ("user_id") WHERE "trainings"."active";--> statement-breakpoint
CREATE INDEX "trainings_mode_score_idx" ON "trainings" USING btree ("mode","score");