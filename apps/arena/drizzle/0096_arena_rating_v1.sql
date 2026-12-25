ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "arena_rating" integer;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "arena_max_rating" integer;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "arena_mu" double precision;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "arena_sigma" double precision;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "arena_rated_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "users_arena_rating_idx" ON "users" USING btree ("arena_rating") WHERE "users"."arena_rating" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "tournaments" ADD COLUMN IF NOT EXISTS "arena_rated" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "icpc_contests" ADD COLUMN IF NOT EXISTS "participant_mode" text DEFAULT 'team' NOT NULL;--> statement-breakpoint
ALTER TABLE "icpc_contests" ADD COLUMN IF NOT EXISTS "registration_mode" text DEFAULT 'staff_managed' NOT NULL;--> statement-breakpoint
ALTER TABLE "icpc_contests" ADD COLUMN IF NOT EXISTS "arena_rated" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "icpc_contests" ADD COLUMN IF NOT EXISTS "contest_class" text;--> statement-breakpoint
ALTER TABLE "icpc_contests" ADD COLUMN IF NOT EXISTS "rated_min_rating" integer;--> statement-breakpoint
ALTER TABLE "icpc_contests" ADD COLUMN IF NOT EXISTS "rated_max_rating" integer;--> statement-breakpoint
ALTER TABLE "icpc_contests" ADD COLUMN IF NOT EXISTS "allow_unrated" boolean DEFAULT true NOT NULL;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "arena_rating_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"scope" text DEFAULT 'solo' NOT NULL,
	"source_type" text NOT NULL,
	"source_id" uuid NOT NULL,
	"semester_id" uuid NOT NULL,
	"title" text NOT NULL,
	"contest_class" text,
	"weight" double precision NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'finalized' NOT NULL,
	"config_snapshot" jsonb NOT NULL,
	"participants_snapshot" jsonb NOT NULL,
	"rated_count" integer DEFAULT 0 NOT NULL,
	"published_by" uuid,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "arena_rating_changes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"track" text NOT NULL,
	"semester_id" uuid,
	"user_id" uuid,
	"team_id" uuid,
	"rank" integer NOT NULL,
	"old_rating" integer,
	"new_rating" integer NOT NULL,
	"delta" integer NOT NULL,
	"performance" integer NOT NULL,
	"mu_after" double precision NOT NULL,
	"sigma_after" double precision NOT NULL,
	"rated_count_after" integer NOT NULL,
	"meta" jsonb DEFAULT '{}'::jsonb NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "arena_semester_ratings" (
	"semester_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"rating" integer NOT NULL,
	"max_rating" integer NOT NULL,
	"mu" double precision NOT NULL,
	"sigma" double precision NOT NULL,
	"rated_count" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "arena_semester_ratings_semester_id_user_id_pk" PRIMARY KEY("semester_id","user_id")
);--> statement-breakpoint
ALTER TABLE "arena_rating_events" ADD CONSTRAINT "arena_rating_events_semester_id_semesters_id_fk" FOREIGN KEY ("semester_id") REFERENCES "public"."semesters"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "arena_rating_events" ADD CONSTRAINT "arena_rating_events_published_by_users_id_fk" FOREIGN KEY ("published_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "arena_rating_changes" ADD CONSTRAINT "arena_rating_changes_event_id_arena_rating_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."arena_rating_events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "arena_rating_changes" ADD CONSTRAINT "arena_rating_changes_semester_id_semesters_id_fk" FOREIGN KEY ("semester_id") REFERENCES "public"."semesters"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "arena_rating_changes" ADD CONSTRAINT "arena_rating_changes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "arena_rating_changes" ADD CONSTRAINT "arena_rating_changes_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "arena_semester_ratings" ADD CONSTRAINT "arena_semester_ratings_semester_id_semesters_id_fk" FOREIGN KEY ("semester_id") REFERENCES "public"."semesters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "arena_semester_ratings" ADD CONSTRAINT "arena_semester_ratings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "arena_rating_events_source_uniq" ON "arena_rating_events" USING btree ("scope","source_type","source_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "arena_rating_events_scope_time_idx" ON "arena_rating_events" USING btree ("scope","status","occurred_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "arena_rating_events_semester_idx" ON "arena_rating_events" USING btree ("semester_id","occurred_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "arena_rating_changes_event_track_idx" ON "arena_rating_changes" USING btree ("event_id","track","rank");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "arena_rating_changes_user_track_idx" ON "arena_rating_changes" USING btree ("user_id","track","event_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "arena_rating_changes_semester_user_idx" ON "arena_rating_changes" USING btree ("semester_id","user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "arena_semester_ratings_board_idx" ON "arena_semester_ratings" USING btree ("semester_id","rating" DESC NULLS LAST);
