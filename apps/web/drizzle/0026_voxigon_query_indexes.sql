DROP INDEX "audit_events_org_action_idx";--> statement-breakpoint
DROP INDEX "jobs_claim_idx";--> statement-breakpoint
CREATE INDEX "asset_versions_org_idx" ON "asset_versions" USING btree ("org_id","size");--> statement-breakpoint
CREATE INDEX "audit_events_org_actor_idx" ON "audit_events" USING btree ("org_id","actor_user_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_events_target_idx" ON "audit_events" USING btree ("target_id");--> statement-breakpoint
CREATE INDEX "extension_deliveries_installation_idx" ON "extension_deliveries" USING btree ("installation_id","created_at");--> statement-breakpoint
CREATE INDEX "site_reviews_revision_idx" ON "site_reviews" USING btree ("revision_id");--> statement-breakpoint
CREATE INDEX "jobs_claim_idx" ON "jobs" USING btree ("priority","run_at") WHERE "jobs"."status" in ('queued', 'running');