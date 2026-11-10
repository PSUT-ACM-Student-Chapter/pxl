-- Training becomes per semester. Tracks stay; trainers, students, posts and
-- heads of training belong to a semester. Existing rows go to Fall 2026, the
-- semester running when this shipped. Hand-ordered: the column default needs
-- current_semester_id(), which needs a current semester.
CREATE TABLE "semesters" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone,
	"is_current" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "semesters_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE UNIQUE INDEX "semesters_one_current_idx" ON "semesters" USING btree ("is_current") WHERE "semesters"."is_current";--> statement-breakpoint
INSERT INTO "semesters" ("slug", "name", "starts_at", "is_current") VALUES ('fall-2026', 'Fall 2026', '2026-09-01T00:00:00+03:00', true);--> statement-breakpoint
CREATE OR REPLACE FUNCTION current_semester_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT "id" FROM "semesters" WHERE "is_current" LIMIT 1 $$;--> statement-breakpoint
ALTER TABLE "track_items" ADD COLUMN "semester_id" uuid DEFAULT current_semester_id() NOT NULL;--> statement-breakpoint
ALTER TABLE "track_students" ADD COLUMN "semester_id" uuid DEFAULT current_semester_id() NOT NULL;--> statement-breakpoint
ALTER TABLE "track_trainers" ADD COLUMN "semester_id" uuid DEFAULT current_semester_id() NOT NULL;--> statement-breakpoint
ALTER TABLE "track_items" ADD CONSTRAINT "track_items_semester_id_semesters_id_fk" FOREIGN KEY ("semester_id") REFERENCES "public"."semesters"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "track_students" ADD CONSTRAINT "track_students_semester_id_semesters_id_fk" FOREIGN KEY ("semester_id") REFERENCES "public"."semesters"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "track_trainers" ADD CONSTRAINT "track_trainers_semester_id_semesters_id_fk" FOREIGN KEY ("semester_id") REFERENCES "public"."semesters"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "track_students" DROP CONSTRAINT "track_students_track_slug_user_id_pk";--> statement-breakpoint
ALTER TABLE "track_trainers" DROP CONSTRAINT "track_trainers_track_slug_user_id_pk";--> statement-breakpoint
ALTER TABLE "track_students" ADD CONSTRAINT "track_students_semester_id_track_slug_user_id_pk" PRIMARY KEY("semester_id","track_slug","user_id");--> statement-breakpoint
ALTER TABLE "track_trainers" ADD CONSTRAINT "track_trainers_semester_id_track_slug_user_id_pk" PRIMARY KEY("semester_id","track_slug","user_id");--> statement-breakpoint
DROP INDEX "track_items_track_idx";--> statement-breakpoint
CREATE INDEX "track_items_track_idx" ON "track_items" USING btree ("semester_id","track_slug","kind","created_at");--> statement-breakpoint
CREATE TABLE "semester_heads" (
	"semester_id" uuid DEFAULT current_semester_id() NOT NULL,
	"user_id" uuid NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "semester_heads_semester_id_user_id_pk" PRIMARY KEY("semester_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "semester_heads" ADD CONSTRAINT "semester_heads_semester_id_semesters_id_fk" FOREIGN KEY ("semester_id") REFERENCES "public"."semesters"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "semester_heads" ADD CONSTRAINT "semester_heads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
INSERT INTO "semester_heads" ("user_id") SELECT "id" FROM "users" WHERE "head_of_training";
