-- Pictures of 3D scenes: shown until the 3D runs, on the dashboard and when a page is shared (T-115).
-- Nothing is filled in: members' browsers draw them the next time a site is opened or published.
CREATE TABLE "scene_stills" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"scene_id" text NOT NULL,
	"kind" text NOT NULL,
	"hash" text NOT NULL,
	"storage_key" text NOT NULL,
	"sha256" text NOT NULL,
	"size" integer NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"trusted" boolean DEFAULT false NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "scene_stills_kind_ck" CHECK ("scene_stills"."kind" in ('wide', 'phone'))
);
--> statement-breakpoint
ALTER TABLE "scene_stills" ADD CONSTRAINT "scene_stills_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scene_stills" ADD CONSTRAINT "scene_stills_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scene_stills" ADD CONSTRAINT "scene_stills_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "scene_stills_site_uq" ON "scene_stills" USING btree ("site_id","hash","kind");--> statement-breakpoint
CREATE INDEX "scene_stills_scene_idx" ON "scene_stills" USING btree ("site_id","scene_id","created_at");--> statement-breakpoint
CREATE INDEX "scene_stills_org_idx" ON "scene_stills" USING btree ("org_id");--> statement-breakpoint
ALTER TABLE "scene_stills" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "scene_stills" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON "scene_stills"
  USING (app_bypass_rls() OR org_id = app_org_id())
  WITH CHECK (app_bypass_rls() OR org_id = app_org_id());
