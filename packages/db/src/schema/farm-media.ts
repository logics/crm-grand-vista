import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { id, timestamps } from './columns.js';
import { farmGalleries } from './farm-galleries.js';
import { farms } from './farms.js';
import { storageUploads } from './storage-uploads.js';
import { tenantId, tenantIsolationPolicy } from './tenant-scope.js';

/**
 * Mídia da fazenda: hoje a foto de uma galeria (o vídeo chega depois, `kind` já o aceita). O
 * arquivo vive no R2 e é referenciado por `upload_id`; a liberação do envio ao remover a linha é
 * o gatilho `release_storage_upload` (ADR 0006), escrito à mão na migration. A chave estrangeira
 * composta `(farm_id, gallery_id)` garante no banco que a galeria é da mesma fazenda. `content_type`
 * e `size_bytes` são os da variante `original`, como o envio os confirmou.
 */
export const farmMedia = pgTable(
  'farm_media',
  {
    id: id(),
    tenantId: tenantId(),
    farmId: uuid('farm_id')
      .notNull()
      .references(() => farms.id, { onDelete: 'cascade' }),
    galleryId: uuid('gallery_id').notNull(),
    kind: text('kind').notNull(),
    uploadId: uuid('upload_id')
      .notNull()
      .unique('farm_media_upload_id_unique')
      .references(() => storageUploads.id, { onDelete: 'restrict' }),
    /** Nome do original, para "Baixar". */
    filename: text('filename').notNull(),
    contentType: text('content_type').notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    width: integer('width'),
    height: integer('height'),
    durationSeconds: integer('duration_seconds'),
    caption: text('caption'),
    isCover: boolean('is_cover').notNull().default(false),
    displayOrder: integer('display_order').notNull().default(0),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: 'farm_media_farm_id_gallery_id_farm_galleries_fk',
      columns: [t.farmId, t.galleryId],
      foreignColumns: [farmGalleries.farmId, farmGalleries.id],
    }).onDelete('cascade'),
    check('farm_media_kind_check', sql`${t.kind} in ('photo', 'video')`),
    check('farm_media_filename_length_check', sql`char_length(${t.filename}) between 1 and 255`),
    check('farm_media_width_check', sql`${t.width} is null or ${t.width} between 1 and 100000`),
    check('farm_media_height_check', sql`${t.height} is null or ${t.height} between 1 and 100000`),
    check('farm_media_caption_length_check', sql`${t.caption} is null or char_length(${t.caption}) <= 200`),
    check('farm_media_cover_is_photo_check', sql`not ${t.isCover} or ${t.kind} = 'photo'`),
    // no máximo uma capa por fazenda
    uniqueIndex('farm_media_farm_id_cover_unique').on(t.farmId).where(sql`${t.isCover}`),
    // a ordem da grade, a `preview` e a capa derivada
    index('farm_media_gallery_id_order_idx').on(t.galleryId, t.displayOrder, t.id),
    tenantIsolationPolicy(),
  ],
);
