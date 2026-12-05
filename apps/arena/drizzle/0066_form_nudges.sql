CREATE TABLE "form_nudges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"form_id" uuid NOT NULL,
	"recipient_user_id" uuid NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"mode" text DEFAULT 'one_way' NOT NULL,
	"group_id" uuid,
	"recommended_user_ids" uuid[] DEFAULT '{}' NOT NULL,
	"recommended_snapshot" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"message" text NOT NULL,
	"share_email" boolean DEFAULT true NOT NULL,
	"channels" text[] DEFAULT '{}' NOT NULL,
	"sent_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "form_nudges" ADD CONSTRAINT "form_nudges_form_id_forms_id_fk" FOREIGN KEY ("form_id") REFERENCES "public"."forms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_nudges" ADD CONSTRAINT "form_nudges_recipient_user_id_users_id_fk" FOREIGN KEY ("recipient_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_nudges" ADD CONSTRAINT "form_nudges_sent_by_users_id_fk" FOREIGN KEY ("sent_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "form_nudges_form_time_idx" ON "form_nudges" USING btree ("form_id","created_at");--> statement-breakpoint
CREATE INDEX "form_nudges_form_recipient_idx" ON "form_nudges" USING btree ("form_id","recipient_user_id");
