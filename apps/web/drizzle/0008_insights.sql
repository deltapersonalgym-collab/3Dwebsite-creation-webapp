CREATE TYPE "public"."search_connection_status" AS ENUM('pending_property', 'connected', 'error');--> statement-breakpoint
ALTER TYPE "public"."revision_source" ADD VALUE 'insight';--> statement-breakpoint
CREATE TABLE "site_analytics_daily" (
	"org_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"day" date NOT NULL,
	"path" text NOT NULL,
	"source" text NOT NULL,
	"ref_host" text DEFAULT '' NOT NULL,
	"device" text NOT NULL,
	"pageviews" integer DEFAULT 0 NOT NULL,
	"entrances" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "site_analytics_daily_site_id_day_path_source_ref_host_device_pk" PRIMARY KEY("site_id","day","path","source","ref_host","device")
);
--> statement-breakpoint
CREATE TABLE "site_search_connections" (
	"site_id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"status" "search_connection_status" NOT NULL,
	"refresh_token_enc" text,
	"property" text,
	"last_error" jsonb,
	"last_synced_at" timestamp with time zone,
	"data_from" date,
	"data_to" date,
	"connected_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "site_search_daily" (
	"org_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"day" date NOT NULL,
	"kind" text NOT NULL,
	"key" text NOT NULL,
	"clicks" integer DEFAULT 0 NOT NULL,
	"impressions" integer DEFAULT 0 NOT NULL,
	"position_sum" double precision DEFAULT 0 NOT NULL,
	"simulated" boolean DEFAULT false NOT NULL,
	CONSTRAINT "site_search_daily_site_id_day_kind_key_pk" PRIMARY KEY("site_id","day","kind","key")
);
--> statement-breakpoint
ALTER TABLE "sites" ADD COLUMN "analytics_settings" jsonb DEFAULT '{"mode":"off"}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "site_analytics_daily" ADD CONSTRAINT "site_analytics_daily_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_analytics_daily" ADD CONSTRAINT "site_analytics_daily_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_search_connections" ADD CONSTRAINT "site_search_connections_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_search_connections" ADD CONSTRAINT "site_search_connections_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_search_connections" ADD CONSTRAINT "site_search_connections_connected_by_users_id_fk" FOREIGN KEY ("connected_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_search_daily" ADD CONSTRAINT "site_search_daily_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_search_daily" ADD CONSTRAINT "site_search_daily_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "site_analytics_daily_org_idx" ON "site_analytics_daily" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "site_search_daily_org_idx" ON "site_search_daily" USING btree ("org_id");--> statement-breakpoint
-- 計測・検索データも組織データとして行レベルセキュリティで分離する（0002 と同じ方針）。
-- 公開ページからの閲覧の集計は、ホスト名で引いたサイトの組織に切り替えて書き込む。
ALTER TABLE "site_analytics_daily" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "site_analytics_daily" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON "site_analytics_daily"
  USING (app_bypass_rls() OR org_id = app_org_id())
  WITH CHECK (app_bypass_rls() OR org_id = app_org_id());--> statement-breakpoint
ALTER TABLE "site_search_connections" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "site_search_connections" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON "site_search_connections"
  USING (app_bypass_rls() OR org_id = app_org_id())
  WITH CHECK (app_bypass_rls() OR org_id = app_org_id());--> statement-breakpoint
ALTER TABLE "site_search_daily" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "site_search_daily" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON "site_search_daily"
  USING (app_bypass_rls() OR org_id = app_org_id())
  WITH CHECK (app_bypass_rls() OR org_id = app_org_id());
