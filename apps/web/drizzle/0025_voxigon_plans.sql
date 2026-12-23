-- Plans Free / Personal / Team / Enterprise (T-97), monthly and yearly prices, and sales inquiries (T-104).
--
-- 1. Rename the plan keys starter → personal and business → team in every column that stores one
--    (billing_accounts.plan and billing_accounts.checkout_plan). The CHECK constraints at the end refuse the old keys
--    from then on. audit_events.data is the append-only history of what happened and stays as it was written.
-- 2. New columns of billing_accounts for the interval, the card, a scheduled change, the end of a contract and agreed
--    limits.
-- 3. sales_inquiries: no tenant, readable by system-level code only.
CREATE TYPE "public"."sales_inquiry_status" AS ENUM('new', 'contacted', 'closed');--> statement-breakpoint
CREATE TABLE "sales_inquiries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_id" text NOT NULL,
	"company" text NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"message" text NOT NULL,
	"locale" text NOT NULL,
	"status" "sales_inquiry_status" DEFAULT 'new' NOT NULL,
	"handled_by" uuid,
	"purge_after" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "billing_accounts" ADD COLUMN "billing_interval" text;--> statement-breakpoint
ALTER TABLE "billing_accounts" ADD COLUMN "stripe_payment_method" text;--> statement-breakpoint
ALTER TABLE "billing_accounts" ADD COLUMN "checkout_interval" text;--> statement-breakpoint
ALTER TABLE "billing_accounts" ADD COLUMN "scheduled_plan" text;--> statement-breakpoint
ALTER TABLE "billing_accounts" ADD COLUMN "scheduled_interval" text;--> statement-breakpoint
ALTER TABLE "billing_accounts" ADD COLUMN "scheduled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "billing_accounts" ADD COLUMN "stripe_schedule_id" text;--> statement-breakpoint
ALTER TABLE "billing_accounts" ADD COLUMN "free_after_end" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "billing_accounts" ADD COLUMN "audit_log_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "billing_accounts" ADD COLUMN "limit_overrides" jsonb;--> statement-breakpoint
-- billing_accounts forces row-level security, so an update over all organizations has to say so (same pattern as 0005;
-- the migration is one transaction and the setting ends with it).
SELECT set_config('app.bypass_rls', 'on', true);--> statement-breakpoint
UPDATE "billing_accounts" SET "plan" = CASE "plan" WHEN 'starter' THEN 'personal' ELSE 'team' END WHERE "plan" IN ('starter', 'business');--> statement-breakpoint
UPDATE "billing_accounts" SET "checkout_plan" = CASE "checkout_plan" WHEN 'starter' THEN 'personal' ELSE 'team' END WHERE "checkout_plan" IN ('starter', 'business');--> statement-breakpoint
-- Every subscription so far was monthly
UPDATE "billing_accounts" SET "billing_interval" = 'month' WHERE "source" = 'stripe' AND "stripe_price_id" IS NOT NULL;--> statement-breakpoint
UPDATE "billing_accounts" SET "checkout_interval" = 'month' WHERE "checkout_plan" IS NOT NULL;--> statement-breakpoint
SELECT set_config('app.bypass_rls', 'off', true);--> statement-breakpoint
ALTER TABLE "sales_inquiries" ADD CONSTRAINT "sales_inquiries_handled_by_users_id_fk" FOREIGN KEY ("handled_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "sales_inquiries_request_uq" ON "sales_inquiries" USING btree ("request_id");--> statement-breakpoint
CREATE INDEX "sales_inquiries_status_idx" ON "sales_inquiries" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "sales_inquiries_purge_idx" ON "sales_inquiries" USING btree ("purge_after");--> statement-breakpoint
ALTER TABLE "billing_accounts" ADD CONSTRAINT "billing_accounts_plan_ck" CHECK ("billing_accounts"."plan" in ('free', 'personal', 'team', 'enterprise'));--> statement-breakpoint
ALTER TABLE "billing_accounts" ADD CONSTRAINT "billing_accounts_interval_ck" CHECK ("billing_accounts"."billing_interval" in ('month', 'year'));--> statement-breakpoint
ALTER TABLE "billing_accounts" ADD CONSTRAINT "billing_accounts_checkout_ck" CHECK ("billing_accounts"."checkout_plan" in ('personal', 'team') and "billing_accounts"."checkout_interval" in ('month', 'year'));--> statement-breakpoint
ALTER TABLE "billing_accounts" ADD CONSTRAINT "billing_accounts_scheduled_ck" CHECK ("billing_accounts"."scheduled_plan" in ('personal', 'team') and "billing_accounts"."scheduled_interval" in ('month', 'year'));--> statement-breakpoint
-- Without a tenant there is no org_id to compare with: only system-level transactions (app_bypass_rls) pass.
ALTER TABLE "sales_inquiries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sales_inquiries" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY system_only ON "sales_inquiries"
  USING (app_bypass_rls())
  WITH CHECK (app_bypass_rls());
