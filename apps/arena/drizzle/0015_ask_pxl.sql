CREATE TABLE "pxl_usage" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"mode" text NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"leak_blocked" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "pxl_hearts" integer DEFAULT 10 NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "pxl_hearts_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "pxl_usage" ADD CONSTRAINT "pxl_usage_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pxl_usage_user_at_idx" ON "pxl_usage" USING btree ("user_id","at");--> statement-breakpoint
CREATE INDEX "pxl_usage_at_idx" ON "pxl_usage" USING btree ("at");