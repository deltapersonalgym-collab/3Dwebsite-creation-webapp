DROP INDEX "site_reviews_one_pending_uq";--> statement-breakpoint
ALTER TABLE "site_reviews" ADD COLUMN "kind" text DEFAULT 'publish' NOT NULL;--> statement-breakpoint
ALTER TABLE "site_reviews" ADD COLUMN "target_publication_id" uuid;--> statement-breakpoint
ALTER TABLE "site_reviews" ADD COLUMN "target_publication_number" integer;--> statement-breakpoint
ALTER TABLE "site_reviews" ADD COLUMN "live_publication_id" uuid;--> statement-breakpoint
ALTER TABLE "site_reviews" ADD COLUMN "live_publication_number" integer;--> statement-breakpoint
ALTER TABLE "site_reviews" ADD COLUMN "acknowledged_unknown_provenance" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "site_reviews_one_pending_uq" ON "site_reviews" USING btree ("site_id","kind") WHERE status = 'pending';