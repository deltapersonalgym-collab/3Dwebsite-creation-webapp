-- Owners of the addresses that form messages are sent to have to agree first (T-124).
CREATE TYPE "public"."address_answer" AS ENUM('waiting', 'accepted', 'declined');--> statement-breakpoint
CREATE TABLE "notification_addresses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"email" text NOT NULL,
	"answer" "address_answer" DEFAULT 'waiting' NOT NULL,
	"locale" text DEFAULT 'ja' NOT NULL,
	"asked_by" uuid,
	"asked_at" timestamp with time zone,
	"answered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "email_outbox" ADD COLUMN "reply_to" text;--> statement-breakpoint
ALTER TABLE "email_outbox" ADD COLUMN "refused" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "form_submissions" ADD COLUMN "lang" text;--> statement-breakpoint
ALTER TABLE "notification_addresses" ADD CONSTRAINT "notification_addresses_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_addresses" ADD CONSTRAINT "notification_addresses_asked_by_users_id_fk" FOREIGN KEY ("asked_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "notification_addresses_org_uq" ON "notification_addresses" USING btree ("org_id","email");--> statement-breakpoint
ALTER TABLE "notification_addresses" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "notification_addresses" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON "notification_addresses"
  USING (app_bypass_rls() OR org_id = app_org_id())
  WITH CHECK (app_bypass_rls() OR org_id = app_org_id());--> statement-breakpoint
-- Addresses in use today stay in use: a site that is online keeps telling its staff about messages. The setting ends
-- with this transaction.
SELECT set_config('app.bypass_rls', 'on', true);--> statement-breakpoint
INSERT INTO "notification_addresses" ("org_id", "email", "answer", "answered_at")
SELECT DISTINCT "org_id", lower("address"), 'accepted'::"address_answer", now()
FROM "site_form_settings", unnest("notify_emails") AS "address";--> statement-breakpoint
SELECT set_config('app.bypass_rls', 'off', true);
