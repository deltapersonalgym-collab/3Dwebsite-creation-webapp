CREATE TYPE "public"."cert_status" AS ENUM('none', 'pending', 'issued', 'failed');--> statement-breakpoint
CREATE TYPE "public"."domain_status" AS ENUM('pending', 'verified', 'active', 'released');--> statement-breakpoint
CREATE TYPE "public"."publication_kind" AS ENUM('publish', 'restore');--> statement-breakpoint
CREATE TYPE "public"."publication_status" AS ENUM('queued', 'building', 'succeeded', 'failed', 'cancelled');--> statement-breakpoint
CREATE TABLE "preview_share_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"share_id" uuid NOT NULL,
	"org_id" uuid NOT NULL,
	"email" text NOT NULL,
	"code_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "preview_shares" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"revision_id" uuid,
	"label" text NOT NULL,
	"allowed_emails" text[] NOT NULL,
	"token" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"last_viewed_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "site_domains" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"hostname" text NOT NULL,
	"status" "domain_status" DEFAULT 'pending' NOT NULL,
	"verification_token" text NOT NULL,
	"is_primary" boolean DEFAULT false NOT NULL,
	"verified_at" timestamp with time zone,
	"last_checked_at" timestamp with time zone,
	"last_error" jsonb,
	"cert_status" "cert_status" DEFAULT 'none' NOT NULL,
	"cert_driver" text,
	"cert_simulated" boolean DEFAULT false NOT NULL,
	"cert_checked_at" timestamp with time zone,
	"cert_issued_at" timestamp with time zone,
	"cert_detail" jsonb,
	"released_at" timestamp with time zone,
	"released_reason" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "site_publications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"kind" "publication_kind" NOT NULL,
	"status" "publication_status" DEFAULT 'queued' NOT NULL,
	"revision_id" uuid NOT NULL,
	"revision_number" integer NOT NULL,
	"source_publication_id" uuid,
	"request_id" text NOT NULL,
	"job_id" uuid,
	"checks" jsonb,
	"manifest" jsonb,
	"error" jsonb,
	"attempts" integer DEFAULT 0 NOT NULL,
	"page_count" integer,
	"byte_size" bigint,
	"created_by" uuid,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sites" ADD COLUMN "subdomain" text;--> statement-breakpoint
-- 既存サイトのサブドメイン：サイトID（組織内で一意）＋サイトの内部IDの先頭6文字（全体で一意）。
-- sites は RLS を強制しているため、アプリの非特権ロールで移行するときは組織をまたぐ更新を明示する
-- （移行は1つのトランザクションで実行され、is_local の設定はその中に限られる）
SELECT set_config('app.bypass_rls', 'on', true);--> statement-breakpoint
UPDATE "sites" SET "subdomain" = "slug" || '-' || substr(replace("id"::text, '-', ''), 1, 6) WHERE "subdomain" IS NULL;--> statement-breakpoint
SELECT set_config('app.bypass_rls', 'off', true);--> statement-breakpoint
ALTER TABLE "sites" ALTER COLUMN "subdomain" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "sites" ADD COLUMN "published_publication_id" uuid;--> statement-breakpoint
ALTER TABLE "sites" ADD COLUMN "published_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sites" ADD COLUMN "publication_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "preview_share_codes" ADD CONSTRAINT "preview_share_codes_share_id_preview_shares_id_fk" FOREIGN KEY ("share_id") REFERENCES "public"."preview_shares"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "preview_share_codes" ADD CONSTRAINT "preview_share_codes_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "preview_shares" ADD CONSTRAINT "preview_shares_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "preview_shares" ADD CONSTRAINT "preview_shares_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "preview_shares" ADD CONSTRAINT "preview_shares_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_domains" ADD CONSTRAINT "site_domains_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_domains" ADD CONSTRAINT "site_domains_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_domains" ADD CONSTRAINT "site_domains_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_publications" ADD CONSTRAINT "site_publications_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_publications" ADD CONSTRAINT "site_publications_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_publications" ADD CONSTRAINT "site_publications_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "preview_share_codes_share_idx" ON "preview_share_codes" USING btree ("share_id","email","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "preview_shares_token_uq" ON "preview_shares" USING btree ("token");--> statement-breakpoint
CREATE INDEX "preview_shares_site_idx" ON "preview_shares" USING btree ("site_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "site_domains_live_host_uq" ON "site_domains" USING btree ("hostname") WHERE "site_domains"."status" in ('verified', 'active');--> statement-breakpoint
CREATE UNIQUE INDEX "site_domains_site_host_uq" ON "site_domains" USING btree ("site_id","hostname") WHERE "site_domains"."status" <> 'released';--> statement-breakpoint
CREATE INDEX "site_domains_host_idx" ON "site_domains" USING btree ("hostname");--> statement-breakpoint
CREATE INDEX "site_domains_site_idx" ON "site_domains" USING btree ("site_id");--> statement-breakpoint
CREATE UNIQUE INDEX "site_publications_site_request_uq" ON "site_publications" USING btree ("site_id","request_id");--> statement-breakpoint
CREATE UNIQUE INDEX "site_publications_site_number_uq" ON "site_publications" USING btree ("site_id","number");--> statement-breakpoint
CREATE INDEX "site_publications_site_idx" ON "site_publications" USING btree ("site_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "sites_subdomain_uq" ON "sites" USING btree ("subdomain");--> statement-breakpoint
-- 公開版・ドメイン・限定共有も組織データとして行レベルセキュリティで分離する（0002 と同じ方針）。
-- 公開ページの配信（ホスト名からサイトを引く）は system の処理として明示的に解除して読む。
ALTER TABLE "site_publications" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "site_publications" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON "site_publications"
  USING (app_bypass_rls() OR org_id = app_org_id())
  WITH CHECK (app_bypass_rls() OR org_id = app_org_id());--> statement-breakpoint
ALTER TABLE "site_domains" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "site_domains" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON "site_domains"
  USING (app_bypass_rls() OR org_id = app_org_id())
  WITH CHECK (app_bypass_rls() OR org_id = app_org_id());--> statement-breakpoint
ALTER TABLE "preview_shares" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "preview_shares" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON "preview_shares"
  USING (app_bypass_rls() OR org_id = app_org_id())
  WITH CHECK (app_bypass_rls() OR org_id = app_org_id());--> statement-breakpoint
ALTER TABLE "preview_share_codes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "preview_share_codes" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON "preview_share_codes"
  USING (app_bypass_rls() OR org_id = app_org_id())
  WITH CHECK (app_bypass_rls() OR org_id = app_org_id());
