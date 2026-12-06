CREATE TABLE "wrapped_cf_roster" (
	"year" integer NOT NULL,
	"handle_lower" text NOT NULL,
	"handle" text NOT NULL,
	"is_extra" boolean DEFAULT true NOT NULL,
	"label" text,
	"batch" integer,
	"summary" jsonb,
	"synced_at" timestamp with time zone,
	"sync_error" text,
	"added_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wrapped_cf_roster_year_handle_lower_pk" PRIMARY KEY("year","handle_lower")
);
--> statement-breakpoint
CREATE TABLE "wrapped_discord_stats" (
	"year" integer NOT NULL,
	"discord_id" text NOT NULL,
	"username" text NOT NULL,
	"message_count" integer DEFAULT 0 NOT NULL,
	"attachment_count" integer DEFAULT 0 NOT NULL,
	"reactions_received" integer DEFAULT 0 NOT NULL,
	"replies_received" integer DEFAULT 0 NOT NULL,
	"active_days" integer DEFAULT 0 NOT NULL,
	"longest_streak" integer DEFAULT 0 NOT NULL,
	"help_channel_messages" integer DEFAULT 0 NOT NULL,
	"top_emoji" text,
	"top_emoji_count" integer DEFAULT 0 NOT NULL,
	"channel_counts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"hour_counts" integer[] DEFAULT '{}' NOT NULL,
	"weekday_counts" integer[] DEFAULT '{}' NOT NULL,
	"day_counts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"reply_partners" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"top_message_url" text,
	"top_message_reactions" integer DEFAULT 0 NOT NULL,
	"top_message_channel" text,
	"busiest_day" text,
	"busiest_day_count" integer DEFAULT 0 NOT NULL,
	"legacy_bot_commands" integer DEFAULT 0 NOT NULL,
	"legacy_bot_top_commands" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"legacy_bot_nogud_count" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wrapped_discord_stats_year_discord_id_pk" PRIMARY KEY("year","discord_id")
);
--> statement-breakpoint
CREATE TABLE "wrapped_editions" (
	"year" integer PRIMARY KEY NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"discord_guild_id" text,
	"discord_scan_all" boolean DEFAULT false NOT NULL,
	"discord_channel_ids" text[] DEFAULT '{}' NOT NULL,
	"legacy_bot_channel_ids" text[] DEFAULT '{}' NOT NULL,
	"legacy_bot_id" text,
	"legacy_bot_prefix" text DEFAULT ';' NOT NULL,
	"discord_synced_at" timestamp with time zone,
	"club_snapshot" jsonb,
	"club_built_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wrapped_snapshots" (
	"year" integer NOT NULL,
	"user_id" uuid NOT NULL,
	"payload" jsonb NOT NULL,
	"is_public" boolean DEFAULT true NOT NULL,
	"goal_pledge" text,
	"viewed_at" timestamp with time zone,
	"built_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wrapped_snapshots_year_user_id_pk" PRIMARY KEY("year","user_id")
);
--> statement-breakpoint
ALTER TABLE "wrapped_cf_roster" ADD CONSTRAINT "wrapped_cf_roster_added_by_users_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wrapped_snapshots" ADD CONSTRAINT "wrapped_snapshots_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "wrapped_cf_roster_year_synced_idx" ON "wrapped_cf_roster" USING btree ("year","synced_at");--> statement-breakpoint
CREATE INDEX "wrapped_discord_year_msgs_idx" ON "wrapped_discord_stats" USING btree ("year","message_count");--> statement-breakpoint
CREATE INDEX "wrapped_snapshots_year_idx" ON "wrapped_snapshots" USING btree ("year");