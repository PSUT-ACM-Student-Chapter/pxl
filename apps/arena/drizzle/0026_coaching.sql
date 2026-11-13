CREATE TYPE "public"."coach_goal_kind" AS ENUM('rating', 'solves', 'custom');--> statement-breakpoint
CREATE TYPE "public"."coach_offer_status" AS ENUM('pending', 'accepted', 'declined', 'withdrawn');--> statement-breakpoint
CREATE TYPE "public"."coaching_answer" AS ENUM('keep', 'end');--> statement-breakpoint
CREATE TYPE "public"."coaching_side" AS ENUM('coach', 'trainee');--> statement-breakpoint
CREATE TABLE "coach_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"coaching_id" uuid NOT NULL,
	"problem_key" text NOT NULL,
	"name" text NOT NULL,
	"rating" integer,
	"tags" text[] DEFAULT '{}' NOT NULL,
	"note" text,
	"due_at" timestamp with time zone,
	"assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "coach_goals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"coaching_id" uuid NOT NULL,
	"kind" "coach_goal_kind" NOT NULL,
	"title" text NOT NULL,
	"target" integer,
	"due_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"done_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "coach_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"coaching_id" uuid NOT NULL,
	"author_id" uuid,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "coach_offers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"coach_id" uuid NOT NULL,
	"trainee_id" uuid NOT NULL,
	"status" "coach_offer_status" DEFAULT 'pending' NOT NULL,
	"message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "coach_pool" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"note" text,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "coach_stars" (
	"trainee_id" uuid NOT NULL,
	"coach_id" uuid NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "coach_stars_trainee_id_coach_id_pk" PRIMARY KEY("trainee_id","coach_id")
);
--> statement-breakpoint
CREATE TABLE "coaches" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"capacity" integer DEFAULT 2 NOT NULL,
	"bio" text,
	"approved_at" timestamp with time zone,
	"approved_by" uuid,
	"left_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "coaching_renewals" (
	"coaching_id" uuid NOT NULL,
	"semester_id" uuid NOT NULL,
	"side" "coaching_side" NOT NULL,
	"answer" "coaching_answer" NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "coaching_renewals_coaching_id_semester_id_side_pk" PRIMARY KEY("coaching_id","semester_id","side")
);
--> statement-breakpoint
CREATE TABLE "coachings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"coach_id" uuid,
	"trainee_id" uuid,
	"started_semester_id" uuid DEFAULT current_semester_id() NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"ended_by" uuid
);
--> statement-breakpoint
ALTER TABLE "coach_assignments" ADD CONSTRAINT "coach_assignments_coaching_id_coachings_id_fk" FOREIGN KEY ("coaching_id") REFERENCES "public"."coachings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coach_goals" ADD CONSTRAINT "coach_goals_coaching_id_coachings_id_fk" FOREIGN KEY ("coaching_id") REFERENCES "public"."coachings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coach_notes" ADD CONSTRAINT "coach_notes_coaching_id_coachings_id_fk" FOREIGN KEY ("coaching_id") REFERENCES "public"."coachings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coach_notes" ADD CONSTRAINT "coach_notes_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coach_offers" ADD CONSTRAINT "coach_offers_coach_id_users_id_fk" FOREIGN KEY ("coach_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coach_offers" ADD CONSTRAINT "coach_offers_trainee_id_users_id_fk" FOREIGN KEY ("trainee_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coach_pool" ADD CONSTRAINT "coach_pool_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coach_stars" ADD CONSTRAINT "coach_stars_trainee_id_users_id_fk" FOREIGN KEY ("trainee_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coach_stars" ADD CONSTRAINT "coach_stars_coach_id_users_id_fk" FOREIGN KEY ("coach_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coaches" ADD CONSTRAINT "coaches_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coaches" ADD CONSTRAINT "coaches_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coaching_renewals" ADD CONSTRAINT "coaching_renewals_coaching_id_coachings_id_fk" FOREIGN KEY ("coaching_id") REFERENCES "public"."coachings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coaching_renewals" ADD CONSTRAINT "coaching_renewals_semester_id_semesters_id_fk" FOREIGN KEY ("semester_id") REFERENCES "public"."semesters"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coachings" ADD CONSTRAINT "coachings_coach_id_users_id_fk" FOREIGN KEY ("coach_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coachings" ADD CONSTRAINT "coachings_trainee_id_users_id_fk" FOREIGN KEY ("trainee_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coachings" ADD CONSTRAINT "coachings_started_semester_id_semesters_id_fk" FOREIGN KEY ("started_semester_id") REFERENCES "public"."semesters"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coachings" ADD CONSTRAINT "coachings_ended_by_users_id_fk" FOREIGN KEY ("ended_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "coach_assignments_coaching_idx" ON "coach_assignments" USING btree ("coaching_id","assigned_at");--> statement-breakpoint
CREATE INDEX "coach_goals_coaching_idx" ON "coach_goals" USING btree ("coaching_id");--> statement-breakpoint
CREATE INDEX "coach_notes_coaching_idx" ON "coach_notes" USING btree ("coaching_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "coach_offers_one_pending_idx" ON "coach_offers" USING btree ("coach_id","trainee_id") WHERE "coach_offers"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "coach_offers_trainee_idx" ON "coach_offers" USING btree ("trainee_id","status");--> statement-breakpoint
CREATE INDEX "coach_stars_coach_idx" ON "coach_stars" USING btree ("coach_id");--> statement-breakpoint
CREATE UNIQUE INDEX "coachings_one_coach_idx" ON "coachings" USING btree ("trainee_id") WHERE "coachings"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "coachings_coach_idx" ON "coachings" USING btree ("coach_id");