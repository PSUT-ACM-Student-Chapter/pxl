CREATE TYPE "public"."tournament_difficulty" AS ENUM('easy', 'medium', 'hard');--> statement-breakpoint
CREATE TYPE "public"."tournament_format" AS ENUM('knockout', 'swiss');--> statement-breakpoint
CREATE TYPE "public"."tournament_match_status" AS ENUM('pending', 'scheduled', 'live', 'finished', 'bye', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."tournament_status" AS ENUM('draft', 'registration', 'running', 'finished', 'cancelled');--> statement-breakpoint
CREATE TABLE "tournament_matches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tournament_id" uuid NOT NULL,
	"round" integer NOT NULL,
	"slot" integer NOT NULL,
	"player_a_id" uuid,
	"player_b_id" uuid,
	"winner_id" uuid,
	"is_draw" boolean DEFAULT false NOT NULL,
	"status" "tournament_match_status" DEFAULT 'pending' NOT NULL,
	"difficulty" "tournament_difficulty",
	"scheduled_at" timestamp with time zone,
	"duel_id" uuid,
	"next_match_id" uuid,
	"next_slot" text,
	"forfeited_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tournament_players" (
	"tournament_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"seed" integer,
	"rating_at_reg" integer DEFAULT 0 NOT NULL,
	"points" integer DEFAULT 0 NOT NULL,
	"buchholz" integer DEFAULT 0 NOT NULL,
	"eliminated" boolean DEFAULT false NOT NULL,
	"registered_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tournament_players_tournament_id_user_id_pk" PRIMARY KEY("tournament_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "tournament_problems" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tournament_id" uuid,
	"problem_key" text NOT NULL,
	"problem_name" text NOT NULL,
	"problem_url" text NOT NULL,
	"contest_id" integer NOT NULL,
	"problem_index" text NOT NULL,
	"group_code" text,
	"difficulty" "tournament_difficulty" NOT NULL,
	"cf_rating" integer,
	"added_by" uuid,
	"used_in_match_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tournaments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"format" "tournament_format" DEFAULT 'knockout' NOT NULL,
	"status" "tournament_status" DEFAULT 'registration' NOT NULL,
	"max_players" integer DEFAULT 16 NOT NULL,
	"swiss_rounds" integer,
	"min_rating" integer,
	"max_rating" integer,
	"allow_unrated" boolean DEFAULT true NOT NULL,
	"match_duration_min" integer DEFAULT 45 NOT NULL,
	"rated_duels" boolean DEFAULT false NOT NULL,
	"easy_max_rating" integer DEFAULT 1200 NOT NULL,
	"medium_max_rating" integer DEFAULT 1600 NOT NULL,
	"cf_fallback" boolean DEFAULT true NOT NULL,
	"easy_target_rating" integer DEFAULT 900 NOT NULL,
	"medium_target_rating" integer DEFAULT 1300 NOT NULL,
	"hard_target_rating" integer DEFAULT 1700 NOT NULL,
	"reg_closes_at" timestamp with time zone,
	"starts_at" timestamp with time zone,
	"round_interval_min" integer DEFAULT 60 NOT NULL,
	"total_rounds" integer DEFAULT 0 NOT NULL,
	"current_round" integer DEFAULT 0 NOT NULL,
	"winner_id" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "duels" ADD COLUMN "problem_url" text;--> statement-breakpoint
ALTER TABLE "tournament_matches" ADD CONSTRAINT "tournament_matches_tournament_id_tournaments_id_fk" FOREIGN KEY ("tournament_id") REFERENCES "public"."tournaments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tournament_matches" ADD CONSTRAINT "tournament_matches_player_a_id_users_id_fk" FOREIGN KEY ("player_a_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tournament_matches" ADD CONSTRAINT "tournament_matches_player_b_id_users_id_fk" FOREIGN KEY ("player_b_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tournament_matches" ADD CONSTRAINT "tournament_matches_winner_id_users_id_fk" FOREIGN KEY ("winner_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tournament_matches" ADD CONSTRAINT "tournament_matches_duel_id_duels_id_fk" FOREIGN KEY ("duel_id") REFERENCES "public"."duels"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tournament_matches" ADD CONSTRAINT "tournament_matches_forfeited_by_users_id_fk" FOREIGN KEY ("forfeited_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tournament_players" ADD CONSTRAINT "tournament_players_tournament_id_tournaments_id_fk" FOREIGN KEY ("tournament_id") REFERENCES "public"."tournaments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tournament_players" ADD CONSTRAINT "tournament_players_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tournament_problems" ADD CONSTRAINT "tournament_problems_tournament_id_tournaments_id_fk" FOREIGN KEY ("tournament_id") REFERENCES "public"."tournaments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tournament_problems" ADD CONSTRAINT "tournament_problems_added_by_users_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tournaments" ADD CONSTRAINT "tournaments_winner_id_users_id_fk" FOREIGN KEY ("winner_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tournaments" ADD CONSTRAINT "tournaments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "tournament_matches_slot_uniq" ON "tournament_matches" USING btree ("tournament_id","round","slot");--> statement-breakpoint
CREATE INDEX "tournament_matches_duel_idx" ON "tournament_matches" USING btree ("duel_id");--> statement-breakpoint
CREATE INDEX "tournament_players_user_idx" ON "tournament_players" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "tournament_problems_tourney_idx" ON "tournament_problems" USING btree ("tournament_id","difficulty");--> statement-breakpoint
CREATE INDEX "tournaments_status_idx" ON "tournaments" USING btree ("status");