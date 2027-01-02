ALTER TABLE "ai_run_calls" ADD COLUMN "provider_request_id" text;--> statement-breakpoint
ALTER TABLE "ai_run_calls" ADD COLUMN "reconciled_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "ai_run_calls_provider_request_idx" ON "ai_run_calls" USING btree ("provider_request_id");