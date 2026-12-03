CREATE TABLE "storage_uploads" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"status" text NOT NULL,
	"variants" jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "storage_uploads_status_check" CHECK ("storage_uploads"."status" in ('pending', 'attached', 'deleting'))
);
--> statement-breakpoint
ALTER TABLE "storage_uploads" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "storage_uploads" ADD CONSTRAINT "storage_uploads_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "storage_uploads_tenant_id_status_next_attempt_at_idx" ON "storage_uploads" USING btree ("tenant_id","status","next_attempt_at");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "storage_uploads" AS PERMISSIVE FOR ALL TO public USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
-- À mão: o Drizzle não gera FORCE nem grants.
ALTER TABLE "storage_uploads" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "storage_uploads" TO crm_app;
