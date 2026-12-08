CREATE TABLE "farm_documents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"farm_id" uuid NOT NULL,
	"document_category_id" uuid NOT NULL,
	"upload_id" uuid NOT NULL,
	"filename" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "farm_documents_upload_id_unique" UNIQUE("upload_id"),
	CONSTRAINT "farm_documents_filename_length_check" CHECK (char_length("farm_documents"."filename") between 1 and 255),
	CONSTRAINT "farm_documents_notes_length_check" CHECK ("farm_documents"."notes" is null or char_length("farm_documents"."notes") <= 2000)
);
--> statement-breakpoint
ALTER TABLE "farm_documents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "farm_documents" ADD CONSTRAINT "farm_documents_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "farm_documents" ADD CONSTRAINT "farm_documents_farm_id_farms_id_fk" FOREIGN KEY ("farm_id") REFERENCES "public"."farms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "farm_documents" ADD CONSTRAINT "farm_documents_document_category_id_document_categories_id_fk" FOREIGN KEY ("document_category_id") REFERENCES "public"."document_categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "farm_documents" ADD CONSTRAINT "farm_documents_upload_id_storage_uploads_id_fk" FOREIGN KEY ("upload_id") REFERENCES "public"."storage_uploads"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "farm_documents_farm_id_filename_idx" ON "farm_documents" USING btree ("farm_id","filename" collate "pt-BR-x-icu","created_at","id");--> statement-breakpoint
CREATE INDEX "farm_documents_document_category_id_idx" ON "farm_documents" USING btree ("document_category_id");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "farm_documents" AS PERMISSIVE FOR ALL TO public USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
-- Acrescentado à mão: o Drizzle não gera FORCE, grants nem gatilho.
ALTER TABLE "farm_documents" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "farm_documents" TO crm_app;--> statement-breakpoint
-- Liberação do envio nos dois eventos (ADR 0006): apagar a linha, ou trocar o `upload_id`.
CREATE TRIGGER "farm_documents_release_storage_upload"
  AFTER DELETE OR UPDATE OF "upload_id" ON "farm_documents"
  FOR EACH ROW EXECUTE FUNCTION "release_storage_upload"();
