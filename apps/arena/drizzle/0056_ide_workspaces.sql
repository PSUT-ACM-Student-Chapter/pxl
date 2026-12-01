CREATE TABLE "ide_workspaces" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"files" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"folders" text[] DEFAULT '{}'::text[] NOT NULL,
	"templates" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ide_workspaces" ADD CONSTRAINT "ide_workspaces_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
