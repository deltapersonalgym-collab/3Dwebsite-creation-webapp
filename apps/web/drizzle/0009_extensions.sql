CREATE TYPE "public"."extension_delivery_status" AS ENUM('pending', 'sent', 'retrying', 'failed', 'skipped');--> statement-breakpoint
CREATE TYPE "public"."extension_status" AS ENUM('listed', 'delisted');--> statement-breakpoint
CREATE TYPE "public"."extension_version_status" AS ENUM('submitted', 'approved', 'rejected', 'suspended');--> statement-breakpoint
CREATE TYPE "public"."extension_installation_status" AS ENUM('active', 'disabled');--> statement-breakpoint
CREATE TYPE "public"."platform_role" AS ENUM('operator');--> statement-breakpoint
ALTER TYPE "public"."fact_source" ADD VALUE 'extension';--> statement-breakpoint
CREATE TABLE "extension_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"installation_id" uuid,
	"extension_id" uuid NOT NULL,
	"version_id" uuid,
	"event_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"event_type" text NOT NULL,
	"subject_id" text,
	"data" jsonb,
	"status" "extension_delivery_status" DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" jsonb,
	"job_id" uuid,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "extension_installations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"extension_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"previous_version_id" uuid,
	"status" "extension_installation_status" DEFAULT 'active' NOT NULL,
	"permissions" text[] DEFAULT '{}'::text[] NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"secret_settings_enc" text,
	"installed_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "extension_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"extension_id" uuid NOT NULL,
	"org_id" uuid,
	"version" text NOT NULL,
	"manifest" jsonb NOT NULL,
	"status" "extension_version_status" DEFAULT 'submitted' NOT NULL,
	"review_note" text,
	"submitted_by" uuid,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"suspended_reason" text,
	"suspended_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "extensions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"org_id" uuid,
	"name" text NOT NULL,
	"builtin" text,
	"secret_enc" text,
	"status" "extension_status" DEFAULT 'listed' NOT NULL,
	"delisted_reason" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "extensions_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "platform_role" "platform_role";--> statement-breakpoint
ALTER TABLE "extension_deliveries" ADD CONSTRAINT "extension_deliveries_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extension_deliveries" ADD CONSTRAINT "extension_deliveries_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extension_deliveries" ADD CONSTRAINT "extension_deliveries_installation_id_extension_installations_id_fk" FOREIGN KEY ("installation_id") REFERENCES "public"."extension_installations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extension_deliveries" ADD CONSTRAINT "extension_deliveries_extension_id_extensions_id_fk" FOREIGN KEY ("extension_id") REFERENCES "public"."extensions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extension_deliveries" ADD CONSTRAINT "extension_deliveries_version_id_extension_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."extension_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extension_installations" ADD CONSTRAINT "extension_installations_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extension_installations" ADD CONSTRAINT "extension_installations_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extension_installations" ADD CONSTRAINT "extension_installations_extension_id_extensions_id_fk" FOREIGN KEY ("extension_id") REFERENCES "public"."extensions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extension_installations" ADD CONSTRAINT "extension_installations_version_id_extension_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."extension_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extension_installations" ADD CONSTRAINT "extension_installations_previous_version_id_extension_versions_id_fk" FOREIGN KEY ("previous_version_id") REFERENCES "public"."extension_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extension_installations" ADD CONSTRAINT "extension_installations_installed_by_users_id_fk" FOREIGN KEY ("installed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extension_installations" ADD CONSTRAINT "extension_installations_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extension_versions" ADD CONSTRAINT "extension_versions_extension_id_extensions_id_fk" FOREIGN KEY ("extension_id") REFERENCES "public"."extensions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extension_versions" ADD CONSTRAINT "extension_versions_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extension_versions" ADD CONSTRAINT "extension_versions_submitted_by_users_id_fk" FOREIGN KEY ("submitted_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extension_versions" ADD CONSTRAINT "extension_versions_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extensions" ADD CONSTRAINT "extensions_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extensions" ADD CONSTRAINT "extensions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "extension_deliveries_site_idx" ON "extension_deliveries" USING btree ("site_id","created_at");--> statement-breakpoint
CREATE INDEX "extension_deliveries_ext_idx" ON "extension_deliveries" USING btree ("extension_id","status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "extension_installations_site_uq" ON "extension_installations" USING btree ("site_id","extension_id");--> statement-breakpoint
CREATE INDEX "extension_installations_ext_idx" ON "extension_installations" USING btree ("extension_id","version_id");--> statement-breakpoint
CREATE UNIQUE INDEX "extension_versions_uq" ON "extension_versions" USING btree ("extension_id","version");--> statement-breakpoint
CREATE INDEX "extension_versions_status_idx" ON "extension_versions" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "extensions_org_idx" ON "extensions" USING btree ("org_id");--> statement-breakpoint
-- 拡張の登録・版は開発した組織のデータ（公式の拡張は org_id が null で、運営の処理だけが読む）。
-- カタログの表示・審査・配信は組織をまたぐため、運営の処理（app_bypass_rls）で読む。
-- 導入と配送は導入した組織（顧客）のデータとして分離する（0002 と同じ方針）。
ALTER TABLE "extensions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "extensions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON "extensions"
  USING (app_bypass_rls() OR org_id = app_org_id())
  WITH CHECK (app_bypass_rls() OR org_id = app_org_id());--> statement-breakpoint
ALTER TABLE "extension_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "extension_versions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON "extension_versions"
  USING (app_bypass_rls() OR org_id = app_org_id())
  WITH CHECK (app_bypass_rls() OR org_id = app_org_id());--> statement-breakpoint
ALTER TABLE "extension_installations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "extension_installations" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON "extension_installations"
  USING (app_bypass_rls() OR org_id = app_org_id())
  WITH CHECK (app_bypass_rls() OR org_id = app_org_id());--> statement-breakpoint
ALTER TABLE "extension_deliveries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "extension_deliveries" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON "extension_deliveries"
  USING (app_bypass_rls() OR org_id = app_org_id())
  WITH CHECK (app_bypass_rls() OR org_id = app_org_id());
