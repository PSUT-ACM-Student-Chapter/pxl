CREATE TABLE "allowlist_invites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"label" text NOT NULL,
	"kind" text DEFAULT 'alumni' NOT NULL,
	"note" text,
	"max_uses" integer,
	"uses_count" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone,
	"access_expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "allowlist_invites_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "allowlist_invite_redemptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"invite_id" uuid NOT NULL,
	"email" text NOT NULL,
	"user_id" uuid,
	"redeemed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "allowlist_invites" ADD CONSTRAINT "allowlist_invites_kind_member_kinds_slug_fk" FOREIGN KEY ("kind") REFERENCES "public"."member_kinds"("slug") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "allowlist_invites" ADD CONSTRAINT "allowlist_invites_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "allowlist_invite_redemptions" ADD CONSTRAINT "allowlist_invite_redemptions_invite_id_allowlist_invites_id_fk" FOREIGN KEY ("invite_id") REFERENCES "public"."allowlist_invites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "allowlist_invite_redemptions" ADD CONSTRAINT "allowlist_invite_redemptions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "allowlist_invites_created_idx" ON "allowlist_invites" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "allowlist_invite_redemptions_invite_email_idx" ON "allowlist_invite_redemptions" USING btree ("invite_id","email");--> statement-breakpoint
CREATE INDEX "allowlist_invite_redemptions_invite_idx" ON "allowlist_invite_redemptions" USING btree ("invite_id","redeemed_at");
