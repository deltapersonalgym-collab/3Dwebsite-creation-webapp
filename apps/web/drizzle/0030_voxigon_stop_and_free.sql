-- What a customer deletes frees its storage. A version of a file gets a date when its file has gone, and only versions
-- without one count. Those of files that were deleted before count no longer either.
DROP INDEX "asset_versions_org_idx";--> statement-breakpoint
ALTER TABLE "asset_versions" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
SELECT set_config('app.bypass_rls', 'on', true);--> statement-breakpoint
UPDATE "asset_versions" v SET "deleted_at" = a."deleted_at"
  FROM "assets" a WHERE a."id" = v."asset_id" AND a."deleted_at" IS NOT NULL;--> statement-breakpoint
SELECT set_config('app.bypass_rls', 'off', true);--> statement-breakpoint
-- The operator can stop a site or an account, as the terms say
ALTER TABLE "sites" ADD COLUMN "suspended_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sites" ADD COLUMN "suspended_reason" text;--> statement-breakpoint
-- A request to make a site that is sent again after a lost answer gets the site that is there
ALTER TABLE "sites" ADD COLUMN "request_id" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "disabled_reason" text;--> statement-breakpoint
CREATE INDEX "asset_versions_kept_idx" ON "asset_versions" USING btree ("org_id","size") WHERE "asset_versions"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "sites_org_request_uq" ON "sites" USING btree ("org_id","request_id");