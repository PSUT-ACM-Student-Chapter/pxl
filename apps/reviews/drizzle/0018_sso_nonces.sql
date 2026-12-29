CREATE TABLE IF NOT EXISTS "sso_nonces" (
	"nonce" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sso_nonces_expires_at_idx" ON "sso_nonces" USING btree ("expires_at");