CREATE TYPE "public"."duel_status" AS ENUM('pending', 'active', 'finished', 'declined', 'cancelled', 'expired');--> statement-breakpoint
CREATE TYPE "public"."member_kind" AS ENUM('student', 'alumni', 'trainer');--> statement-breakpoint
CREATE TABLE "allowlist" (
	"email" text PRIMARY KEY NOT NULL,
	"kind" "member_kind" DEFAULT 'alumni' NOT NULL,
	"note" text,
	"added_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "duel_events" (
	"submission_id" bigint PRIMARY KEY NOT NULL,
	"duel_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"verdict" text NOT NULL,
	"passed_tests" integer DEFAULT 0 NOT NULL,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "duels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"challenger_id" uuid NOT NULL,
	"opponent_id" uuid NOT NULL,
	"status" "duel_status" DEFAULT 'pending' NOT NULL,
	"target_rating" integer NOT NULL,
	"duration_min" integer NOT NULL,
	"rated" boolean DEFAULT true NOT NULL,
	"problem_key" text,
	"problem_name" text,
	"problem_rating" integer,
	"starts_at" timestamp with time zone,
	"ends_at" timestamp with time zone,
	"polled_at" timestamp with time zone,
	"challenger_solved_at" timestamp with time zone,
	"challenger_wrong" integer DEFAULT 0 NOT NULL,
	"opponent_solved_at" timestamp with time zone,
	"opponent_wrong" integer DEFAULT 0 NOT NULL,
	"winner_id" uuid,
	"resigned_by" uuid,
	"challenger_delta" integer,
	"opponent_delta" integer,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "handle_checks" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"handle" text NOT NULL,
	"contest_id" integer NOT NULL,
	"problem_index" text NOT NULL,
	"problem_name" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "kv" (
	"key" text PRIMARY KEY NOT NULL,
	"value" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "problems" (
	"key" text PRIMARY KEY NOT NULL,
	"contest_id" integer NOT NULL,
	"index" text NOT NULL,
	"name" text NOT NULL,
	"rating" integer,
	"tags" text[] DEFAULT '{}' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rating_changes" (
	"user_id" uuid NOT NULL,
	"contest_id" integer NOT NULL,
	"contest_name" text NOT NULL,
	"rank" integer NOT NULL,
	"old_rating" integer NOT NULL,
	"new_rating" integer NOT NULL,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "rating_changes_user_id_contest_id_pk" PRIMARY KEY("user_id","contest_id")
);
--> statement-breakpoint
CREATE TABLE "solves" (
	"user_id" uuid NOT NULL,
	"problem_key" text NOT NULL,
	"contest_id" integer NOT NULL,
	"problem_index" text NOT NULL,
	"problem_name" text NOT NULL,
	"problem_rating" integer,
	"tags" text[] DEFAULT '{}' NOT NULL,
	"submission_id" bigint NOT NULL,
	"solved_at" timestamp with time zone NOT NULL,
	"points" integer NOT NULL,
	CONSTRAINT "solves_user_id_problem_key_pk" PRIMARY KEY("user_id","problem_key")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"kind" "member_kind" DEFAULT 'student' NOT NULL,
	"is_admin" boolean DEFAULT false NOT NULL,
	"batch" integer,
	"hidden" boolean DEFAULT false NOT NULL,
	"banned" boolean DEFAULT false NOT NULL,
	"session_version" integer DEFAULT 0 NOT NULL,
	"cf_handle" text,
	"cf_handle_lower" text,
	"cf_verified_at" timestamp with time zone,
	"cf_rating" integer,
	"cf_max_rating" integer,
	"cf_rank" text,
	"cf_avatar" text,
	"cf_last_online" timestamp with time zone,
	"cf_last_submission_id" bigint,
	"cf_synced_at" timestamp with time zone,
	"duel_rating" integer DEFAULT 1200 NOT NULL,
	"duel_wins" integer DEFAULT 0 NOT NULL,
	"duel_losses" integer DEFAULT 0 NOT NULL,
	"duel_draws" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email"),
	CONSTRAINT "users_cf_handle_lower_unique" UNIQUE("cf_handle_lower")
);
--> statement-breakpoint
ALTER TABLE "allowlist" ADD CONSTRAINT "allowlist_added_by_users_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "duel_events" ADD CONSTRAINT "duel_events_duel_id_duels_id_fk" FOREIGN KEY ("duel_id") REFERENCES "public"."duels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "duel_events" ADD CONSTRAINT "duel_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "duels" ADD CONSTRAINT "duels_challenger_id_users_id_fk" FOREIGN KEY ("challenger_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "duels" ADD CONSTRAINT "duels_opponent_id_users_id_fk" FOREIGN KEY ("opponent_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "duels" ADD CONSTRAINT "duels_winner_id_users_id_fk" FOREIGN KEY ("winner_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "duels" ADD CONSTRAINT "duels_resigned_by_users_id_fk" FOREIGN KEY ("resigned_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handle_checks" ADD CONSTRAINT "handle_checks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rating_changes" ADD CONSTRAINT "rating_changes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "solves" ADD CONSTRAINT "solves_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "duel_events_duel_idx" ON "duel_events" USING btree ("duel_id");--> statement-breakpoint
CREATE INDEX "duels_challenger_idx" ON "duels" USING btree ("challenger_id");--> statement-breakpoint
CREATE INDEX "duels_opponent_idx" ON "duels" USING btree ("opponent_id");--> statement-breakpoint
CREATE INDEX "duels_status_idx" ON "duels" USING btree ("status");--> statement-breakpoint
CREATE INDEX "problems_rating_idx" ON "problems" USING btree ("rating");--> statement-breakpoint
CREATE INDEX "rating_changes_time_idx" ON "rating_changes" USING btree ("at");--> statement-breakpoint
CREATE INDEX "solves_time_idx" ON "solves" USING btree ("solved_at");--> statement-breakpoint
CREATE INDEX "users_rating_idx" ON "users" USING btree ("cf_rating");