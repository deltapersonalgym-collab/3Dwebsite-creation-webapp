CREATE TYPE "public"."export_status" AS ENUM('queued', 'running', 'succeeded', 'failed', 'expired');--> statement-breakpoint
CREATE TYPE "public"."review_status" AS ENUM('pending', 'approved', 'rejected', 'withdrawn', 'superseded');--> statement-breakpoint
CREATE TABLE "org_exports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"status" "export_status" DEFAULT 'queued' NOT NULL,
	"requested_by" uuid,
	"requested_by_name" text NOT NULL,
	"job_id" uuid,
	"parts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"total_bytes" bigint DEFAULT 0 NOT NULL,
	"error" jsonb,
	"expires_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "site_reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"revision_id" uuid NOT NULL,
	"revision_number" integer NOT NULL,
	"status" "review_status" DEFAULT 'pending' NOT NULL,
	"request_note" text DEFAULT '' NOT NULL,
	"requested_by" uuid,
	"requested_by_name" text NOT NULL,
	"decided_by" uuid,
	"decided_by_name" text,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"publication_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "audit_events" ADD COLUMN "actor_name" text;--> statement-breakpoint
ALTER TABLE "audit_events" ADD COLUMN "actor_email" text;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "require_publish_approval" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "deletion_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "deletion_scheduled_for" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "deletion_requested_by" uuid;--> statement-breakpoint
ALTER TABLE "site_publications" ADD COLUMN "review_id" uuid;--> statement-breakpoint
ALTER TABLE "sites" ADD COLUMN "brand_locked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sites" ADD COLUMN "brand_locked_by" uuid;--> statement-breakpoint
ALTER TABLE "org_exports" ADD CONSTRAINT "org_exports_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org_exports" ADD CONSTRAINT "org_exports_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_reviews" ADD CONSTRAINT "site_reviews_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_reviews" ADD CONSTRAINT "site_reviews_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_reviews" ADD CONSTRAINT "site_reviews_revision_id_site_revisions_id_fk" FOREIGN KEY ("revision_id") REFERENCES "public"."site_revisions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_reviews" ADD CONSTRAINT "site_reviews_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_reviews" ADD CONSTRAINT "site_reviews_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "org_exports_org_idx" ON "org_exports" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "site_reviews_one_pending_uq" ON "site_reviews" USING btree ("site_id") WHERE status = 'pending';--> statement-breakpoint
CREATE INDEX "site_reviews_site_idx" ON "site_reviews" USING btree ("site_id","created_at");--> statement-breakpoint
CREATE INDEX "site_reviews_org_status_idx" ON "site_reviews" USING btree ("org_id","status");--> statement-breakpoint
ALTER TABLE "sites" ADD CONSTRAINT "sites_brand_locked_by_users_id_fk" FOREIGN KEY ("brand_locked_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_events_org_action_idx" ON "audit_events" USING btree ("org_id","action","created_at");--> statement-breakpoint
-- 企業運用（M09）。公開の承認と書き出しは組織のデータ（RLS で分離する）。
ALTER TABLE "site_reviews" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "site_reviews" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON "site_reviews"
  USING (app_bypass_rls() OR org_id = app_org_id())
  WITH CHECK (app_bypass_rls() OR org_id = app_org_id());--> statement-breakpoint
ALTER TABLE "org_exports" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "org_exports" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON "org_exports"
  USING (app_bypass_rls() OR org_id = app_org_id())
  WITH CHECK (app_bypass_rls() OR org_id = app_org_id());--> statement-breakpoint
-- 既存の監査履歴に担当者の名前・メールアドレスを補う（記録した時点の値は残っていないため、今の値で補う）。
-- 組織をまたぐ補完のため、この間だけトランザクション内で RLS の迂回を有効にする（0005 と同じ）。
SELECT set_config('app.bypass_rls', 'on', true);--> statement-breakpoint
UPDATE "audit_events" a SET "actor_name" = u."display_name", "actor_email" = u."email"
  FROM "users" u WHERE a."actor_user_id" = u."id" AND a."actor_name" IS NULL;--> statement-breakpoint
SELECT set_config('app.bypass_rls', 'off', true);--> statement-breakpoint
-- 監査履歴は追記だけにする。変更・削除できるのは次の場合だけ：
--  ・利用者の削除（退会）で担当者の参照（actor_user_id）だけが外れる（記録した名前・メールアドレスは残る）
--  ・組織の削除・データの削除の処理が、トランザクション内で app.audit_purge = 'on' を明示したとき
CREATE FUNCTION audit_events_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF coalesce(current_setting('app.audit_purge', true), '') = 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE'
     AND OLD.actor_user_id IS NOT NULL AND NEW.actor_user_id IS NULL
     AND NEW.id = OLD.id
     AND NEW.org_id IS NOT DISTINCT FROM OLD.org_id
     AND NEW.actor_name IS NOT DISTINCT FROM OLD.actor_name
     AND NEW.actor_email IS NOT DISTINCT FROM OLD.actor_email
     AND NEW.action = OLD.action
     AND NEW.target_type = OLD.target_type
     AND NEW.target_id IS NOT DISTINCT FROM OLD.target_id
     AND NEW.data = OLD.data
     AND NEW.created_at = OLD.created_at THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'audit_events is append-only (%)', TG_OP USING ERRCODE = 'insufficient_privilege';
END
$$;--> statement-breakpoint
CREATE TRIGGER audit_events_append_only BEFORE UPDATE OR DELETE ON "audit_events"
  FOR EACH ROW EXECUTE FUNCTION audit_events_guard();
