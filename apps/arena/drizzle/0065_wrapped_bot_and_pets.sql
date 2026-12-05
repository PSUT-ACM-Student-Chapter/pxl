ALTER TABLE "wrapped_editions" ADD COLUMN "pets_channel_id" text;--> statement-breakpoint
ALTER TABLE "wrapped_discord_stats" ADD COLUMN "bot_details" jsonb;
