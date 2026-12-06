CREATE TABLE "todo_blocks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"priority" text DEFAULT 'medium' NOT NULL,
	"exam_at" timestamp with time zone,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "todo_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"block_id" uuid,
	"title" text NOT NULL,
	"status" text DEFAULT 'todo' NOT NULL,
	"notes" text,
	"links" text[] DEFAULT '{}' NOT NULL,
	"estimate_min" integer,
	"archived_at" timestamp with time zone,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "todo_blocks" ADD CONSTRAINT "todo_blocks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "todo_tasks" ADD CONSTRAINT "todo_tasks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "todo_tasks" ADD CONSTRAINT "todo_tasks_block_id_todo_blocks_id_fk" FOREIGN KEY ("block_id") REFERENCES "public"."todo_blocks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "todo_blocks_user_idx" ON "todo_blocks" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "todo_blocks_exam_idx" ON "todo_blocks" USING btree ("exam_at") WHERE "todo_blocks"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "todo_tasks_user_block_idx" ON "todo_tasks" USING btree ("user_id","block_id","position");
