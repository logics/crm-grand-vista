import { sql } from 'drizzle-orm';
import { bigint, check, index, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { id, timestamps } from './columns.js';
import { documentCategories } from './document-categories.js';
import { farms } from './farms.js';
import { storageUploads } from './storage-uploads.js';
import { tenantId, tenantIsolationPolicy } from './tenant-scope.js';

/**
 * Documento da fazenda: o arquivo anexado (matrícula, CAR, laudo…), numa
 * categoria de documento da empresa. O arquivo vive no R2 e é referenciado por
 * `upload_id`; a liberação do envio ao remover a linha é o gatilho
 * `release_storage_upload` (ADR 0006), escrito à mão na migration. O tipo e o
 * tamanho são os da variante `original`, como o envio os confirmou.
 */
export const farmDocuments = pgTable(
  'farm_documents',
  {
    id: id(),
    tenantId: tenantId(),
    farmId: uuid('farm_id')
      .notNull()
      .references(() => farms.id, { onDelete: 'cascade' }),
    documentCategoryId: uuid('document_category_id')
      .notNull()
      .references(() => documentCategories.id, { onDelete: 'restrict' }),
    uploadId: uuid('upload_id')
      .notNull()
      .unique('farm_documents_upload_id_unique')
      .references(() => storageUploads.id, { onDelete: 'restrict' }),
    /** Nome exibido e baixado; nome repetido é permitido. */
    filename: text('filename').notNull(),
    contentType: text('content_type').notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    notes: text('notes'),
    ...timestamps,
  },
  (t) => [
    check('farm_documents_filename_length_check', sql`char_length(${t.filename}) between 1 and 255`),
    check('farm_documents_notes_length_check', sql`${t.notes} is null or char_length(${t.notes}) <= 2000`),
    // a ordem da listagem, sem varrer a tabela
    index('farm_documents_farm_id_filename_idx').on(t.farmId, sql`${t.filename} collate "pt-BR-x-icu"`, t.createdAt, t.id),
    index('farm_documents_document_category_id_idx').on(t.documentCategoryId),
    tenantIsolationPolicy(),
  ],
);
