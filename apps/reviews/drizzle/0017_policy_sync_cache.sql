CREATE TABLE IF NOT EXISTS "policy_sync_cache" (
	"app" text PRIMARY KEY NOT NULL,
	"version" bigint DEFAULT 0 NOT NULL,
	"etag" text,
	"token" text NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL
);
