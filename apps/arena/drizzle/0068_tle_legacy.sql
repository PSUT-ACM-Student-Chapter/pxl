CREATE TABLE "tle_legacy" (
	"discord_id" text PRIMARY KEY NOT NULL,
	"handles" text[] DEFAULT '{}' NOT NULL,
	"solved" integer NOT NULL,
	"gp" integer NOT NULL,
	"claimed_by" uuid,
	"claimed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "tle_legacy" ADD CONSTRAINT "tle_legacy_claimed_by_users_id_fk" FOREIGN KEY ("claimed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
