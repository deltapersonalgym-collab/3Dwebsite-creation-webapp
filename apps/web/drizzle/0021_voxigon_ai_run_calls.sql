CREATE TABLE "ai_run_calls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"attempt" integer NOT NULL,
	"seq" integer NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"hold_micro_yen" bigint NOT NULL,
	"cost_micro_yen" bigint,
	"input_tokens" integer,
	"output_tokens" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"settled_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "ai_run_calls" ADD CONSTRAINT "ai_run_calls_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_run_calls" ADD CONSTRAINT "ai_run_calls_run_id_ai_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."ai_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ai_run_calls_attempt_uq" ON "ai_run_calls" USING btree ("run_id","attempt","seq");--> statement-breakpoint
CREATE INDEX "ai_run_calls_run_idx" ON "ai_run_calls" USING btree ("run_id");--> statement-breakpoint
-- 推論1回ごとの原価の記録も組織データとして行レベルセキュリティで分離する（ai_runs と同じ方針）
ALTER TABLE "ai_run_calls" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ai_run_calls" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON "ai_run_calls"
  USING (app_bypass_rls() OR org_id = app_org_id())
  WITH CHECK (app_bypass_rls() OR org_id = app_org_id());
