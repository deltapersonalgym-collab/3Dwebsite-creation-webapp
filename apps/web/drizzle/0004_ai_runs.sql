CREATE TYPE "public"."ai_run_kind" AS ENUM('draft', 'edit');--> statement-breakpoint
CREATE TYPE "public"."ai_run_status" AS ENUM('queued', 'running', 'needs_input', 'refused', 'succeeded', 'failed', 'cancelled');--> statement-breakpoint
CREATE TABLE "ai_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"kind" "ai_run_kind" NOT NULL,
	"status" "ai_run_status" DEFAULT 'queued' NOT NULL,
	"instruction" text NOT NULL,
	"scope" text[],
	"request_id" text NOT NULL,
	"parent_run_id" uuid,
	"requested_revision_id" uuid NOT NULL,
	"input_revision_id" uuid,
	"result_revision_id" uuid,
	"job_id" uuid,
	"questions" jsonb,
	"summary" text,
	"changes" jsonb,
	"notes" jsonb,
	"error" jsonb,
	"driver" text,
	"model" text,
	"model_revision" text,
	"simulated" boolean DEFAULT false NOT NULL,
	"prompt_version" text,
	"catalog_version" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"calls" integer DEFAULT 0 NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"cost_micro_yen" bigint DEFAULT 0 NOT NULL,
	"latency_ms" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "ai_monthly_budget_yen" integer;--> statement-breakpoint
ALTER TABLE "ai_runs" ADD CONSTRAINT "ai_runs_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_runs" ADD CONSTRAINT "ai_runs_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_runs" ADD CONSTRAINT "ai_runs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ai_runs_site_request_uq" ON "ai_runs" USING btree ("site_id","request_id");--> statement-breakpoint
CREATE INDEX "ai_runs_site_idx" ON "ai_runs" USING btree ("site_id","created_at");--> statement-breakpoint
CREATE INDEX "ai_runs_org_month_idx" ON "ai_runs" USING btree ("org_id","created_at");--> statement-breakpoint
-- AI実行記録も組織データとして行レベルセキュリティで分離する（0002 と同じ方針）
ALTER TABLE "ai_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ai_runs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON "ai_runs"
  USING (app_bypass_rls() OR org_id = app_org_id())
  WITH CHECK (app_bypass_rls() OR org_id = app_org_id());
