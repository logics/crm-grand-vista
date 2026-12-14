CREATE TABLE "farm_media" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"farm_id" uuid NOT NULL,
	"gallery_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"upload_id" uuid NOT NULL,
	"filename" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"width" integer,
	"height" integer,
	"duration_seconds" integer,
	"caption" text,
	"is_cover" boolean DEFAULT false NOT NULL,
	"display_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "farm_media_upload_id_unique" UNIQUE("upload_id"),
	CONSTRAINT "farm_media_kind_check" CHECK ("farm_media"."kind" in ('photo', 'video')),
	CONSTRAINT "farm_media_filename_length_check" CHECK (char_length("farm_media"."filename") between 1 and 255),
	CONSTRAINT "farm_media_width_check" CHECK ("farm_media"."width" is null or "farm_media"."width" between 1 and 100000),
	CONSTRAINT "farm_media_height_check" CHECK ("farm_media"."height" is null or "farm_media"."height" between 1 and 100000),
	CONSTRAINT "farm_media_caption_length_check" CHECK ("farm_media"."caption" is null or char_length("farm_media"."caption") <= 200),
	CONSTRAINT "farm_media_cover_is_photo_check" CHECK (not "farm_media"."is_cover" or "farm_media"."kind" = 'photo')
);
--> statement-breakpoint
ALTER TABLE "farm_media" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "farm_media" ADD CONSTRAINT "farm_media_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "farm_media" ADD CONSTRAINT "farm_media_farm_id_farms_id_fk" FOREIGN KEY ("farm_id") REFERENCES "public"."farms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "farm_media" ADD CONSTRAINT "farm_media_upload_id_storage_uploads_id_fk" FOREIGN KEY ("upload_id") REFERENCES "public"."storage_uploads"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "farm_media" ADD CONSTRAINT "farm_media_farm_id_gallery_id_farm_galleries_fk" FOREIGN KEY ("farm_id","gallery_id") REFERENCES "public"."farm_galleries"("farm_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "farm_media_farm_id_cover_unique" ON "farm_media" USING btree ("farm_id") WHERE "farm_media"."is_cover";--> statement-breakpoint
CREATE INDEX "farm_media_gallery_id_order_idx" ON "farm_media" USING btree ("gallery_id","display_order","id");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "farm_media" AS PERMISSIVE FOR ALL TO public USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
-- Acrescentado à mão: o Drizzle não gera FORCE, grants nem gatilho.
ALTER TABLE "farm_media" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "farm_media" TO crm_app;--> statement-breakpoint
-- Liberação do envio nos dois eventos (ADR 0006): apagar a linha, ou trocar o `upload_id`.
CREATE TRIGGER "farm_media_release_storage_upload"
  AFTER DELETE OR UPDATE OF "upload_id" ON "farm_media"
  FOR EACH ROW EXECUTE FUNCTION "release_storage_upload"();
