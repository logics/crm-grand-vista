CREATE TABLE "farm_galleries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"farm_id" uuid NOT NULL,
	"name" text NOT NULL,
	"display_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "farm_galleries_farm_id_id_unique" UNIQUE("farm_id","id"),
	CONSTRAINT "farm_galleries_name_length_check" CHECK (char_length("farm_galleries"."name") between 1 and 80)
);
--> statement-breakpoint
ALTER TABLE "farm_galleries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "farm_galleries" ADD CONSTRAINT "farm_galleries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "farm_galleries" ADD CONSTRAINT "farm_galleries_farm_id_farms_id_fk" FOREIGN KEY ("farm_id") REFERENCES "public"."farms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "farm_galleries_farm_id_name_unique" ON "farm_galleries" USING btree ("farm_id",normalize_text("name"));--> statement-breakpoint
CREATE INDEX "farm_galleries_farm_id_order_idx" ON "farm_galleries" USING btree ("farm_id","display_order","id");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "farm_galleries" AS PERMISSIVE FOR ALL TO public USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
-- Acrescentado à mão: o Drizzle não gera FORCE nem grants.
ALTER TABLE "farm_galleries" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "farm_galleries" TO crm_app;
