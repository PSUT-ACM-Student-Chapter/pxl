CREATE TABLE "admin_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"admin_id" uuid,
	"admin_label" text NOT NULL,
	"action" text NOT NULL,
	"target" text,
	"detail" text,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "member_kinds" (
	"slug" text PRIMARY KEY NOT NULL,
	"label" text NOT NULL,
	"description" text,
	"built_in" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
-- The three kinds the old enum had; every existing row uses one of them.
INSERT INTO "member_kinds" ("slug", "label", "description", "built_in") VALUES
	('student', 'Student', 'PSUT student signing in with @std.psut.edu.jo', true),
	('alumni', 'Alumni', 'PSUT graduate', true),
	('trainer', 'Trainer', 'Chapter trainer or coach', true);
--> statement-breakpoint
-- enum -> text: drop the enum-typed defaults first, convert, then set text defaults.
ALTER TABLE "allowlist" ALTER COLUMN "kind" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "allowlist" ALTER COLUMN "kind" SET DATA TYPE text USING "kind"::text;--> statement-breakpoint
ALTER TABLE "allowlist" ALTER COLUMN "kind" SET DEFAULT 'alumni';--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "kind" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "kind" SET DATA TYPE text USING "kind"::text;--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "kind" SET DEFAULT 'student';--> statement-breakpoint
ALTER TABLE "allowlist" ADD COLUMN "expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "admin_log" ADD CONSTRAINT "admin_log_admin_id_users_id_fk" FOREIGN KEY ("admin_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "admin_log_at_idx" ON "admin_log" USING btree ("at");--> statement-breakpoint
ALTER TABLE "allowlist" ADD CONSTRAINT "allowlist_kind_member_kinds_slug_fk" FOREIGN KEY ("kind") REFERENCES "public"."member_kinds"("slug") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_kind_member_kinds_slug_fk" FOREIGN KEY ("kind") REFERENCES "public"."member_kinds"("slug") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
DROP TYPE "public"."member_kind";
