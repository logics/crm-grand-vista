CREATE TABLE "crop_quotes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"crop_id" uuid NOT NULL,
	"trading_post_id" uuid NOT NULL,
	"quote_date" date NOT NULL,
	"price_per_bag" numeric(16, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crop_quotes_tenant_id_crop_post_date_unique" UNIQUE("tenant_id","crop_id","trading_post_id","quote_date"),
	CONSTRAINT "crop_quotes_price_per_bag_check" CHECK ("crop_quotes"."price_per_bag" > 0)
);
--> statement-breakpoint
ALTER TABLE "crop_quotes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "crop_quotes" ADD CONSTRAINT "crop_quotes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crop_quotes" ADD CONSTRAINT "crop_quotes_crop_id_crops_id_fk" FOREIGN KEY ("crop_id") REFERENCES "public"."crops"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crop_quotes" ADD CONSTRAINT "crop_quotes_trading_post_id_trading_posts_id_fk" FOREIGN KEY ("trading_post_id") REFERENCES "public"."trading_posts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "crop_quotes_tenant_id_crop_post_date_idx" ON "crop_quotes" USING btree ("tenant_id","crop_id","trading_post_id","quote_date" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "crop_quotes_tenant_id_quote_date_idx" ON "crop_quotes" USING btree ("tenant_id","quote_date" DESC NULLS FIRST,"id");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "crop_quotes" AS PERMISSIVE FOR ALL TO public USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
-- Acrescentado à mão: o Drizzle não gera FORCE nem grants.
ALTER TABLE "crop_quotes" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "crop_quotes" TO crm_app;
