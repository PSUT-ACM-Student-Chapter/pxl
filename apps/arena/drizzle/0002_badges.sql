CREATE TABLE "club_badges" (
	"slug" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"icon" text NOT NULL,
	"description" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "contests" (
	"id" integer PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"duration_sec" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_badges" (
	"user_id" uuid NOT NULL,
	"badge_id" text NOT NULL,
	"detail" text,
	"announced" boolean DEFAULT true NOT NULL,
	"awarded_by" uuid,
	"earned_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_badges_user_id_badge_id_pk" PRIMARY KEY("user_id","badge_id")
);
--> statement-breakpoint
CREATE TABLE "weekly_results" (
	"week_start" timestamp with time zone NOT NULL,
	"scope" text NOT NULL,
	"rank" integer NOT NULL,
	"user_id" uuid NOT NULL,
	"points" integer NOT NULL,
	CONSTRAINT "weekly_results_week_start_scope_rank_pk" PRIMARY KEY("week_start","scope","rank")
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "showcase" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "badges_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "user_badges" ADD CONSTRAINT "user_badges_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_badges" ADD CONSTRAINT "user_badges_awarded_by_users_id_fk" FOREIGN KEY ("awarded_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "weekly_results" ADD CONSTRAINT "weekly_results_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "user_badges_time_idx" ON "user_badges" USING btree ("earned_at");--> statement-breakpoint
INSERT INTO "club_badges" ("slug", "name", "icon", "description") VALUES
  ('marathon-2k26-finalist', 'MARATHON 2K26 FINALIST', 'M', 'Reached the final of PSUT ACM Marathon 2026'),
  ('pcpc-team', 'PCPC TEAM', 'P', 'Represented PSUT at the PCPC'),
  ('icpc-contestant', 'ICPC CONTESTANT', 'I', 'Competed for PSUT at an ICPC regional'),
  ('trainer', 'TRAINER', 'T', 'Trains PSUT students in problem solving'),
  ('committee', 'COMMITTEE', 'A', 'Member of the PSUT ACM committee')
ON CONFLICT DO NOTHING;
