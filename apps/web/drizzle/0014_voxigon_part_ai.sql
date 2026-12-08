ALTER TABLE "ai_runs" ADD COLUMN "mode" text DEFAULT 'apply' NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_runs" ADD COLUMN "allowed_paths" jsonb;--> statement-breakpoint
ALTER TABLE "ai_runs" ADD COLUMN "proposal" jsonb;--> statement-breakpoint
ALTER TABLE "ai_runs" ADD COLUMN "decision" text;--> statement-breakpoint
ALTER TABLE "ai_runs" ADD COLUMN "decided_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "ai_runs" ADD COLUMN "decided_by" uuid;--> statement-breakpoint
ALTER TABLE "ai_runs" ADD COLUMN "response_locale" text;--> statement-breakpoint
ALTER TABLE "ai_runs" ADD COLUMN "content_locale" text;--> statement-breakpoint
ALTER TABLE "ai_runs" ADD CONSTRAINT "ai_runs_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_runs" ADD CONSTRAINT "ai_runs_mode_check" CHECK ("mode" IN ('apply', 'propose'));--> statement-breakpoint
ALTER TABLE "ai_runs" ADD CONSTRAINT "ai_runs_decision_check" CHECK ("decision" IS NULL OR "decision" IN ('applied', 'discarded', 'stale'));--> statement-breakpoint
ALTER TABLE "ai_runs" ADD CONSTRAINT "ai_runs_locales_check" CHECK (("response_locale" IS NULL OR "response_locale" IN ('ja', 'en', 'ko')) AND ("content_locale" IS NULL OR "content_locale" IN ('ja', 'en', 'ko')));
