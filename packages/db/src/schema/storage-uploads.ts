import { sql } from 'drizzle-orm';
import { check, index, integer, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { id, timestamps } from './columns.js';
import { tenantId, tenantIsolationPolicy } from './tenant-scope.js';

/** Um arquivo físico do envio: o declarado no pedido, e o `etag` a partir da confirmação. */
export interface StorageUploadVariant {
  name: string;
  content_type: string;
  size_bytes: number;
  etag: string | null;
}

/**
 * Envio ao R2, gravado antes do arquivo: todo objeto do bucket tem a sua linha
 * aqui (ADR 0006). A chave no bucket deriva da linha e não é coluna. Não é
 * auditada: o histórico mostra a linha do módulo consumidor.
 */
export const storageUploads = pgTable(
  'storage_uploads',
  {
    id: id(),
    tenantId: tenantId(),
    /** Finalidade registrada em código; sem `CHECK`, para que finalidade nova não peça migration. */
    purpose: text('purpose').notNull(),
    status: text('status', { enum: ['pending', 'attached', 'deleting'] }).notNull(),
    variants: jsonb('variants').$type<StorageUploadVariant[]>().notNull(),
    /** Só tem efeito em `pending`. */
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    /** Tentativas de exclusão que falharam. */
    attempts: integer('attempts').notNull().default(0),
    /** Aluguel e espera entre tentativas da tarefa de limpeza. */
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }),
    lastError: text('last_error'),
    ...timestamps,
  },
  (table) => [
    check('storage_uploads_status_check', sql`${table.status} in ('pending', 'attached', 'deleting')`),
    index('storage_uploads_tenant_id_status_next_attempt_at_idx').on(table.tenantId, table.status, table.nextAttemptAt),
    tenantIsolationPolicy(),
  ],
);
