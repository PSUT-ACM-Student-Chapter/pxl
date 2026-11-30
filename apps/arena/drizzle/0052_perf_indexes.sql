CREATE TABLE "ide_contest_archives" (
	"session_id" uuid PRIMARY KEY NOT NULL,
	"archived_at" timestamp with time zone DEFAULT now() NOT NULL,
	"participant_count" integer DEFAULT 0 NOT NULL,
	"event_count" integer DEFAULT 0 NOT NULL,
	"red_count" integer DEFAULT 0 NOT NULL,
	"yellow_count" integer DEFAULT 0 NOT NULL,
	"green_count" integer DEFAULT 0 NOT NULL,
	"raw_bytes" integer DEFAULT 0 NOT NULL,
	"compressed_bytes" integer DEFAULT 0 NOT NULL,
	"payload_gzip" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ide_contest_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"participant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"type" text NOT NULL,
	"severity" text DEFAULT 'info' NOT NULL,
	"points" integer DEFAULT 0 NOT NULL,
	"meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ide_contest_participants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"client_instance_ids" text[] DEFAULT '{}' NOT NULL,
	"ip_hashes" text[] DEFAULT '{}' NOT NULL,
	"device_count" integer DEFAULT 1 NOT NULL,
	"has_real_contest_file" boolean DEFAULT false NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"suspicion_score" integer DEFAULT 0 NOT NULL,
	"verdict" text DEFAULT 'green' NOT NULL,
	"summary" jsonb,
	"review_status" text DEFAULT 'pending' NOT NULL,
	"review_note" text,
	"reviewed_by_id" uuid,
	"reviewed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "ide_contest_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"created_by_id" uuid,
	"scope" text DEFAULT 'users' NOT NULL,
	"target_user_ids" uuid[] DEFAULT '{}' NOT NULL,
	"target_track_slug" text,
	"target_semester_id" uuid,
	"target_minidiv_id" uuid,
	"target_duel_id" uuid,
	"target_tournament_id" uuid,
	"strict_mode" boolean DEFAULT false NOT NULL,
	"join_code" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"starts_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"retention_days" integer DEFAULT 14 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ide_contest_sessions_join_code_unique" UNIQUE("join_code")
);
--> statement-breakpoint
CREATE TABLE "ide_contest_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"participant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"file_name" text NOT NULL,
	"language" text NOT NULL,
	"code" text NOT NULL,
	"char_count" integer DEFAULT 0 NOT NULL,
	"reason" text DEFAULT 'periodic' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "duels" ADD COLUMN "ide_contest_mode" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "duels" ADD COLUMN "ide_strict_mode" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "tournaments" ADD COLUMN "ide_contest_mode" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "tournaments" ADD COLUMN "ide_strict_mode" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "ide_contest_archives" ADD CONSTRAINT "ide_contest_archives_session_id_ide_contest_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."ide_contest_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ide_contest_events" ADD CONSTRAINT "ide_contest_events_session_id_ide_contest_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."ide_contest_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ide_contest_events" ADD CONSTRAINT "ide_contest_events_participant_id_ide_contest_participants_id_fk" FOREIGN KEY ("participant_id") REFERENCES "public"."ide_contest_participants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ide_contest_events" ADD CONSTRAINT "ide_contest_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ide_contest_participants" ADD CONSTRAINT "ide_contest_participants_session_id_ide_contest_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."ide_contest_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ide_contest_participants" ADD CONSTRAINT "ide_contest_participants_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ide_contest_participants" ADD CONSTRAINT "ide_contest_participants_reviewed_by_id_users_id_fk" FOREIGN KEY ("reviewed_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ide_contest_sessions" ADD CONSTRAINT "ide_contest_sessions_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ide_contest_sessions" ADD CONSTRAINT "ide_contest_sessions_target_semester_id_semesters_id_fk" FOREIGN KEY ("target_semester_id") REFERENCES "public"."semesters"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ide_contest_sessions" ADD CONSTRAINT "ide_contest_sessions_target_minidiv_id_minidivs_id_fk" FOREIGN KEY ("target_minidiv_id") REFERENCES "public"."minidivs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ide_contest_sessions" ADD CONSTRAINT "ide_contest_sessions_target_duel_id_duels_id_fk" FOREIGN KEY ("target_duel_id") REFERENCES "public"."duels"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ide_contest_sessions" ADD CONSTRAINT "ide_contest_sessions_target_tournament_id_tournaments_id_fk" FOREIGN KEY ("target_tournament_id") REFERENCES "public"."tournaments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ide_contest_snapshots" ADD CONSTRAINT "ide_contest_snapshots_session_id_ide_contest_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."ide_contest_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ide_contest_snapshots" ADD CONSTRAINT "ide_contest_snapshots_participant_id_ide_contest_participants_id_fk" FOREIGN KEY ("participant_id") REFERENCES "public"."ide_contest_participants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ide_contest_snapshots" ADD CONSTRAINT "ide_contest_snapshots_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ide_contest_events_participant_idx" ON "ide_contest_events" USING btree ("participant_id","created_at");--> statement-breakpoint
CREATE INDEX "ide_contest_events_session_idx" ON "ide_contest_events" USING btree ("session_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "ide_contest_participants_session_user_uidx" ON "ide_contest_participants" USING btree ("session_id","user_id");--> statement-breakpoint
CREATE INDEX "ide_contest_participants_session_verdict_idx" ON "ide_contest_participants" USING btree ("session_id","verdict","suspicion_score");--> statement-breakpoint
CREATE INDEX "ide_contest_participants_user_idx" ON "ide_contest_participants" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "ide_contest_sessions_status_ends_idx" ON "ide_contest_sessions" USING btree ("status","ends_at");--> statement-breakpoint
CREATE INDEX "ide_contest_sessions_minidiv_idx" ON "ide_contest_sessions" USING btree ("target_minidiv_id");--> statement-breakpoint
CREATE INDEX "ide_contest_sessions_duel_idx" ON "ide_contest_sessions" USING btree ("target_duel_id");--> statement-breakpoint
CREATE INDEX "ide_contest_sessions_tournament_idx" ON "ide_contest_sessions" USING btree ("target_tournament_id");--> statement-breakpoint
CREATE INDEX "ide_contest_snapshots_participant_idx" ON "ide_contest_snapshots" USING btree ("participant_id","created_at");--> statement-breakpoint
CREATE INDEX "ide_contest_snapshots_session_idx" ON "ide_contest_snapshots" USING btree ("session_id","created_at");