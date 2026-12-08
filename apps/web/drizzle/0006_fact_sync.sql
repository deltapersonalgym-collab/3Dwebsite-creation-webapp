CREATE TYPE "public"."fact_sync_status" AS ENUM('pending', 'applied', 'published', 'dismissed', 'superseded', 'reverted', 'failed');--> statement-breakpoint
ALTER TYPE "public"."revision_source" ADD VALUE 'fact_sync';--> statement-breakpoint
CREATE TABLE "fact_syncs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"status" "fact_sync_status" DEFAULT 'pending' NOT NULL,
	"auto" boolean DEFAULT false NOT NULL,
	"fact_keys" text[] NOT NULL,
	"base_revision_id" uuid NOT NULL,
	"ops" jsonb NOT NULL,
	"changes" jsonb NOT NULL,
	"reviews" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"applied_revision_id" uuid,
	"publication_id" uuid,
	"previous_publication_id" uuid,
	"error" jsonb,
	"created_by" uuid,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sites" ADD COLUMN "fact_sync_settings" jsonb DEFAULT '{"autoKeys":[]}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "fact_syncs" ADD CONSTRAINT "fact_syncs_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fact_syncs" ADD CONSTRAINT "fact_syncs_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fact_syncs" ADD CONSTRAINT "fact_syncs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fact_syncs" ADD CONSTRAINT "fact_syncs_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "fact_syncs_site_idx" ON "fact_syncs" USING btree ("site_id","created_at");--> statement-breakpoint
-- 同期の変更案も組織データとして行レベルセキュリティで分離する（0002 と同じ方針）。
ALTER TABLE "fact_syncs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "fact_syncs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON "fact_syncs"
  USING (app_bypass_rls() OR org_id = app_org_id())
  WITH CHECK (app_bypass_rls() OR org_id = app_org_id());
