CREATE TABLE "roles" (
	"slug" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"color" text DEFAULT 'bg-panel text-ink' NOT NULL,
	"is_system" boolean DEFAULT false NOT NULL,
	"is_super" boolean DEFAULT false NOT NULL,
	"capabilities" text[] DEFAULT '{}'::text[] NOT NULL,
	"priority" integer DEFAULT 10 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_roles" (
	"user_id" uuid NOT NULL,
	"role_slug" text NOT NULL,
	"assigned_by" uuid,
	"assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_roles_user_id_role_slug_pk" PRIMARY KEY("user_id","role_slug")
);
--> statement-breakpoint
CREATE TABLE "feature_policies" (
	"key" text PRIMARY KEY NOT NULL,
	"mode" text DEFAULT 'enabled' NOT NULL,
	"audience" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"starts_at" timestamp with time zone,
	"ends_at" timestamp with time zone,
	"message" text,
	"nav_visible" boolean DEFAULT true NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "feature_user_overrides" (
	"user_id" uuid NOT NULL,
	"feature_key" text NOT NULL,
	"effect" text NOT NULL,
	"note" text,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "feature_user_overrides_user_id_feature_key_pk" PRIMARY KEY("user_id","feature_key")
);
--> statement-breakpoint
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_role_slug_roles_slug_fk" FOREIGN KEY ("role_slug") REFERENCES "public"."roles"("slug") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_assigned_by_users_id_fk" FOREIGN KEY ("assigned_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feature_policies" ADD CONSTRAINT "feature_policies_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feature_user_overrides" ADD CONSTRAINT "feature_user_overrides_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feature_user_overrides" ADD CONSTRAINT "feature_user_overrides_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "user_roles_role_idx" ON "user_roles" USING btree ("role_slug");--> statement-breakpoint
CREATE INDEX "feature_user_overrides_feature_idx" ON "feature_user_overrides" USING btree ("feature_key");--> statement-breakpoint
INSERT INTO "roles" ("slug", "name", "description", "color", "is_system", "is_super", "capabilities", "priority") VALUES
	('admin', 'Admin', 'Full chapter committee access across every tool and policy.', 'bg-console text-paper', true, true, ARRAY['*'], 100),
	('committee', 'Committee', 'Organizes chapter events, forms, and announcements.', 'bg-grape text-white', true, false, ARRAY['forms.manage'], 50),
	('developer', 'Developer', 'System tools, test accounts, IDE runner, sync, log, and feedback.', 'bg-crt text-phosphor', true, false, ARRAY['admin.overview','admin.test_accounts','admin.data','admin.ide','admin.log','admin.feedback'], 40)
ON CONFLICT ("slug") DO NOTHING;--> statement-breakpoint
INSERT INTO "user_roles" ("user_id", "role_slug")
SELECT "id", 'admin' FROM "users" WHERE "is_admin" = true
ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "user_roles" ("user_id", "role_slug")
SELECT "id", 'committee' FROM "users" WHERE "is_committee" = true
ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "user_roles" ("user_id", "role_slug")
SELECT "id", 'developer' FROM "users" WHERE "is_developer" = true
ON CONFLICT DO NOTHING;
