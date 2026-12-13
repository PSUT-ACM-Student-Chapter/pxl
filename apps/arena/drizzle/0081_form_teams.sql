CREATE TABLE "form_team_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team_id" uuid NOT NULL,
	"form_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "form_teams" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"form_id" uuid NOT NULL,
	"name" text NOT NULL,
	"note" text,
	"source" text DEFAULT 'manual' NOT NULL,
	"members_snapshot" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"share_email" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "form_team_members" ADD CONSTRAINT "form_team_members_team_id_form_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."form_teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_team_members" ADD CONSTRAINT "form_team_members_form_id_forms_id_fk" FOREIGN KEY ("form_id") REFERENCES "public"."forms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_team_members" ADD CONSTRAINT "form_team_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_teams" ADD CONSTRAINT "form_teams_form_id_forms_id_fk" FOREIGN KEY ("form_id") REFERENCES "public"."forms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_teams" ADD CONSTRAINT "form_teams_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "form_team_members_form_user_idx" ON "form_team_members" USING btree ("form_id","user_id");--> statement-breakpoint
CREATE INDEX "form_team_members_team_idx" ON "form_team_members" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX "form_teams_form_time_idx" ON "form_teams" USING btree ("form_id","created_at");