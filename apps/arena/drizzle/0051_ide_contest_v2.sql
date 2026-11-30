ALTER TABLE "duels" ADD COLUMN IF NOT EXISTS "ide_contest_mode" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "duels" ADD COLUMN IF NOT EXISTS "ide_strict_mode" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "tournaments" ADD COLUMN IF NOT EXISTS "ide_contest_mode" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "tournaments" ADD COLUMN IF NOT EXISTS "ide_strict_mode" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "ide_contest_sessions" ADD COLUMN IF NOT EXISTS "target_duel_id" uuid;
--> statement-breakpoint
ALTER TABLE "ide_contest_sessions" ADD COLUMN IF NOT EXISTS "target_tournament_id" uuid;
--> statement-breakpoint
ALTER TABLE "ide_contest_sessions" ADD COLUMN IF NOT EXISTS "strict_mode" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "ide_contest_participants" ADD COLUMN IF NOT EXISTS "has_real_contest_file" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ide_contest_sessions" ADD CONSTRAINT "ide_contest_sessions_target_duel_id_duels_id_fk" FOREIGN KEY ("target_duel_id") REFERENCES "public"."duels"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ide_contest_sessions" ADD CONSTRAINT "ide_contest_sessions_target_tournament_id_tournaments_id_fk" FOREIGN KEY ("target_tournament_id") REFERENCES "public"."tournaments"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ide_contest_sessions_duel_idx" ON "ide_contest_sessions" USING btree ("target_duel_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ide_contest_sessions_tournament_idx" ON "ide_contest_sessions" USING btree ("target_tournament_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ide_contest_snapshots" (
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
DO $$ BEGIN
 ALTER TABLE "ide_contest_snapshots" ADD CONSTRAINT "ide_contest_snapshots_session_id_ide_contest_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."ide_contest_sessions"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ide_contest_snapshots" ADD CONSTRAINT "ide_contest_snapshots_participant_id_ide_contest_participants_id_fk" FOREIGN KEY ("participant_id") REFERENCES "public"."ide_contest_participants"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ide_contest_snapshots" ADD CONSTRAINT "ide_contest_snapshots_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ide_contest_snapshots_participant_idx" ON "ide_contest_snapshots" USING btree ("participant_id","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ide_contest_snapshots_session_idx" ON "ide_contest_snapshots" USING btree ("session_id","created_at");
