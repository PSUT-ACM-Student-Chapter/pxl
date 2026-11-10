CREATE TYPE "public"."minidiv_status" AS ENUM('lobby', 'running', 'finished', 'cancelled');--> statement-breakpoint
CREATE TABLE "minidiv_events" (
	"submission_id" bigint PRIMARY KEY NOT NULL,
	"minidiv_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"letter" text NOT NULL,
	"verdict" text NOT NULL,
	"passed_tests" integer DEFAULT 0 NOT NULL,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "minidiv_players" (
	"minidiv_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"polled_at" timestamp with time zone,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "minidiv_players_minidiv_id_user_id_pk" PRIMARY KEY("minidiv_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "minidiv_problems" (
	"minidiv_id" uuid NOT NULL,
	"letter" text NOT NULL,
	"problem_key" text NOT NULL,
	"problem_name" text NOT NULL,
	"problem_rating" integer NOT NULL,
	CONSTRAINT "minidiv_problems_minidiv_id_letter_pk" PRIMARY KEY("minidiv_id","letter")
);
--> statement-breakpoint
CREATE TABLE "minidivs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"host_id" uuid NOT NULL,
	"title" text NOT NULL,
	"status" "minidiv_status" DEFAULT 'lobby' NOT NULL,
	"problem_count" integer NOT NULL,
	"duration_min" integer NOT NULL,
	"rating_offset" integer DEFAULT 100 NOT NULL,
	"tag" text,
	"starts_at" timestamp with time zone,
	"ends_at" timestamp with time zone,
	"polled_at" timestamp with time zone,
	"winner_id" uuid,
	"player_count" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "minidiv_events" ADD CONSTRAINT "minidiv_events_minidiv_id_minidivs_id_fk" FOREIGN KEY ("minidiv_id") REFERENCES "public"."minidivs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "minidiv_events" ADD CONSTRAINT "minidiv_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "minidiv_players" ADD CONSTRAINT "minidiv_players_minidiv_id_minidivs_id_fk" FOREIGN KEY ("minidiv_id") REFERENCES "public"."minidivs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "minidiv_players" ADD CONSTRAINT "minidiv_players_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "minidiv_problems" ADD CONSTRAINT "minidiv_problems_minidiv_id_minidivs_id_fk" FOREIGN KEY ("minidiv_id") REFERENCES "public"."minidivs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "minidivs" ADD CONSTRAINT "minidivs_host_id_users_id_fk" FOREIGN KEY ("host_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "minidivs" ADD CONSTRAINT "minidivs_winner_id_users_id_fk" FOREIGN KEY ("winner_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "minidiv_events_idx" ON "minidiv_events" USING btree ("minidiv_id");--> statement-breakpoint
-- Weekly crowns / podiums now come from GIT GUD gitgudders, not solve points.
DELETE FROM "weekly_results" WHERE "scope" = 'all';--> statement-breakpoint
DELETE FROM "user_badges" WHERE "badge_id" LIKE 'weekly-crown:%' OR "badge_id" LIKE 'podium:%';--> statement-breakpoint
UPDATE "users" SET "showcase" = array(SELECT b FROM unnest("showcase") AS b WHERE b NOT LIKE 'weekly-crown:%' AND b NOT LIKE 'podium:%');
