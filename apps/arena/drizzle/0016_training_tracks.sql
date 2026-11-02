CREATE TYPE "public"."track_item_kind" AS ENUM('lecture', 'resource', 'announcement');--> statement-breakpoint
CREATE TABLE "track_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"track_slug" text NOT NULL,
	"kind" "track_item_kind" NOT NULL,
	"title" text NOT NULL,
	"body" text,
	"links" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"happens_at" timestamp with time zone,
	"pinned" boolean DEFAULT false NOT NULL,
	"author_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "track_students" (
	"track_slug" text NOT NULL,
	"user_id" uuid NOT NULL,
	"added_by" uuid,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "track_students_track_slug_user_id_pk" PRIMARY KEY("track_slug","user_id")
);
--> statement-breakpoint
CREATE TABLE "track_trainers" (
	"track_slug" text NOT NULL,
	"user_id" uuid NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "track_trainers_track_slug_user_id_pk" PRIMARY KEY("track_slug","user_id")
);
--> statement-breakpoint
CREATE TABLE "tracks" (
	"slug" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"description" text,
	"discord_channel_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "track_items" ADD CONSTRAINT "track_items_track_slug_tracks_slug_fk" FOREIGN KEY ("track_slug") REFERENCES "public"."tracks"("slug") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "track_items" ADD CONSTRAINT "track_items_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "track_students" ADD CONSTRAINT "track_students_track_slug_tracks_slug_fk" FOREIGN KEY ("track_slug") REFERENCES "public"."tracks"("slug") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "track_students" ADD CONSTRAINT "track_students_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "track_students" ADD CONSTRAINT "track_students_added_by_users_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "track_trainers" ADD CONSTRAINT "track_trainers_track_slug_tracks_slug_fk" FOREIGN KEY ("track_slug") REFERENCES "public"."tracks"("slug") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "track_trainers" ADD CONSTRAINT "track_trainers_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "track_items_track_idx" ON "track_items" USING btree ("track_slug","kind","created_at");--> statement-breakpoint
CREATE INDEX "track_students_user_idx" ON "track_students" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "track_trainers_user_idx" ON "track_trainers" USING btree ("user_id");--> statement-breakpoint
INSERT INTO "tracks" ("slug", "name", "position", "description") VALUES
  ('beginner', 'Beginner', 1, 'From your first submission to solving Div. 2 A and B with confidence.'),
  ('intermediate', 'Intermediate', 2, 'Div. 2 C and D: the classic techniques, data structures and graphs.'),
  ('skillful', 'Skillful', 3, 'Div. 1 territory: harder ideas, contest strategy and ICPC preparation.')
ON CONFLICT ("slug") DO NOTHING;
