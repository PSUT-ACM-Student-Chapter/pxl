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
CREATE TABLE "admin_roles" (
	"admin_id" uuid NOT NULL,
	"role_slug" text NOT NULL,
	"assigned_by" uuid,
	"assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "admin_roles_admin_id_role_slug_pk" PRIMARY KEY("admin_id","role_slug")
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
CREATE TABLE "feature_actor_overrides" (
	"actor_type" "actor_type" NOT NULL,
	"actor_id" uuid NOT NULL,
	"feature_key" text NOT NULL,
	"effect" text NOT NULL,
	"note" text,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "feature_actor_overrides_actor_type_actor_id_feature_key_pk" PRIMARY KEY("actor_type","actor_id","feature_key")
);
--> statement-breakpoint
ALTER TABLE "admin_roles" ADD CONSTRAINT "admin_roles_admin_id_admins_id_fk" FOREIGN KEY ("admin_id") REFERENCES "public"."admins"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_roles" ADD CONSTRAINT "admin_roles_role_slug_roles_slug_fk" FOREIGN KEY ("role_slug") REFERENCES "public"."roles"("slug") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "admin_roles" ADD CONSTRAINT "admin_roles_assigned_by_admins_id_fk" FOREIGN KEY ("assigned_by") REFERENCES "public"."admins"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feature_policies" ADD CONSTRAINT "feature_policies_updated_by_admins_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."admins"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feature_actor_overrides" ADD CONSTRAINT "feature_actor_overrides_updated_by_admins_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."admins"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "admin_roles_role_idx" ON "admin_roles" USING btree ("role_slug");--> statement-breakpoint
CREATE INDEX "feature_actor_overrides_feature_idx" ON "feature_actor_overrides" USING btree ("feature_key");--> statement-breakpoint
INSERT INTO "roles" ("slug", "name", "description", "color", "is_system", "is_super", "capabilities", "priority") VALUES
	('super_admin', 'Super Admin', 'Full access across all committee tools, moderation, and policy settings.', 'bg-navy text-paper', true, true, ARRAY['*'], 100),
	('moderator', 'Moderator', 'Reviews and resolves held student comments.', 'bg-signal text-white', true, false, ARRAY['moderation.manage'], 60),
	('training_coordinator', 'Training Coordinator', 'Manages trainers, lectures, semesters, and anonymized exports.', 'bg-acm text-white', true, false, ARRAY['trainers.manage','lectures.manage','semesters.manage','exports.download'], 50),
	('developer', 'Developer', 'Activity log and ephemeral test account sandbox.', 'bg-phosphor text-ink', true, false, ARRAY['audit.view','test_accounts.manage'], 40),
	('auditor', 'Auditor', 'Read-only access to the activity log and anonymized exports.', 'bg-sky text-ink', true, false, ARRAY['audit.view','exports.download'], 30)
ON CONFLICT ("slug") DO NOTHING;--> statement-breakpoint
INSERT INTO "admin_roles" ("admin_id", "role_slug")
SELECT "id", 'super_admin' FROM "admins"
ON CONFLICT DO NOTHING;
