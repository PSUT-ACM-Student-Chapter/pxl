CREATE TABLE IF NOT EXISTS "sessions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "token_hash" text NOT NULL UNIQUE,
  "user_id" text NOT NULL,
  "email" text NOT NULL,
  "name" text NOT NULL,
  "handle" text,
  "is_super" boolean DEFAULT false NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "sessions_expires_idx" ON "sessions" ("expires_at");
CREATE INDEX IF NOT EXISTS "sessions_email_idx" ON "sessions" ("email");

CREATE TABLE IF NOT EXISTS "policy_sync_cache" (
  "id" text PRIMARY KEY NOT NULL,
  "version" integer NOT NULL,
  "etag" text NOT NULL,
  "snapshot" jsonb NOT NULL,
  "synced_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "dashboards" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "slug" text NOT NULL,
  "title" text NOT NULL,
  "description" text,
  "owner_user_id" text NOT NULL,
  "owner_handle" text,
  "visibility" text DEFAULT 'private' NOT NULL,
  "default_range" text DEFAULT '30d' NOT NULL,
  "global_filters" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "discord_webhook_url" text,
  "digest_enabled" boolean DEFAULT false NOT NULL,
  "digest_day_of_week" integer DEFAULT 0 NOT NULL,
  "digest_hour_utc" integer DEFAULT 15 NOT NULL,
  "last_digest_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "dashboards_slug_idx" ON "dashboards" ("slug");
CREATE INDEX IF NOT EXISTS "dashboards_owner_idx" ON "dashboards" ("owner_user_id");
CREATE INDEX IF NOT EXISTS "dashboards_visibility_idx" ON "dashboards" ("visibility");

CREATE TABLE IF NOT EXISTS "dashboard_widgets" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "dashboard_id" uuid NOT NULL REFERENCES "dashboards"("id") ON DELETE CASCADE,
  "position" integer DEFAULT 0 NOT NULL,
  "span" integer DEFAULT 1 NOT NULL,
  "title" text NOT NULL,
  "viz_type" text NOT NULL,
  "query_spec" jsonb NOT NULL,
  "display_opts" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "dashboard_widgets_dash_pos_idx" ON "dashboard_widgets" ("dashboard_id", "position");

CREATE TABLE IF NOT EXISTS "saved_queries" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "title" text NOT NULL,
  "description" text,
  "engine" text NOT NULL,
  "query_text" text NOT NULL,
  "owner_user_id" text NOT NULL,
  "owner_handle" text,
  "visibility" text DEFAULT 'private' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "saved_queries_owner_idx" ON "saved_queries" ("owner_user_id");

CREATE TABLE IF NOT EXISTS "query_audit_log" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "actor_user_id" text NOT NULL,
  "actor_handle" text,
  "engine" text NOT NULL,
  "source" text NOT NULL,
  "query_fingerprint" text NOT NULL,
  "query_preview" text NOT NULL,
  "row_count" integer DEFAULT 0 NOT NULL,
  "duration_ms" integer DEFAULT 0 NOT NULL,
  "cached" boolean DEFAULT false NOT NULL,
  "status" text NOT NULL,
  "error_detail" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "query_audit_log_created_idx" ON "query_audit_log" ("created_at");
CREATE INDEX IF NOT EXISTS "query_audit_log_actor_idx" ON "query_audit_log" ("actor_user_id");
