ALTER TABLE "trainers" ADD COLUMN "email" text;--> statement-breakpoint
ALTER TABLE "trainers" ADD COLUMN "password_hash" text;--> statement-breakpoint
ALTER TABLE "trainers" ADD COLUMN "invite_token_hash" text;--> statement-breakpoint
ALTER TABLE "trainers" ADD COLUMN "invite_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "trainers" ADD COLUMN "session_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "trainers" ADD CONSTRAINT "trainers_email_unique" UNIQUE("email");