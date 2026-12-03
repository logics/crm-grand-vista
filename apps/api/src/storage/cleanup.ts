// Tarefa `storage-cleanup` (spec fase-1-r2, "Exclusão e limpeza"): apaga do
// bucket os envios `deleting` e os `pending` abandonados, com nova tentativa até
// conseguir. O banco é a fonte da verdade: a linha só some quando uma nova
// listagem do prefixo volta vazia. A segurança entre rodadas e instâncias é
// `FOR UPDATE SKIP LOCKED` mais o aluguel em `next_attempt_at`, sem advisory lock.
import { DeleteObjectsCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { storageUploads, type Transaction } from '@crm/db';
import { and, eq, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import type { PeriodicTask, TaskLogger, TenantTaskContext } from '../periodic-tasks/executor.js';
import { storageKey, type StorageBucket } from './service.js';

export const STORAGE_CLEANUP_TASK = 'storage-cleanup';
const INTERVAL_MS = 60_000;
/** Linhas reivindicadas por empresa e rodada. */
const CLAIM_LIMIT = 50;
/** Teto do `DeleteObjects` do S3. */
const DELETE_BATCH = 1000;
/** Aluguel: se o processo morrer no meio, a linha volta sozinha depois disto. */
const LEASE = sql`interval '5 minutes'`;
/** A partir desta tentativa a falha vira log de erro (a exclusão nunca é desistida). */
const ERROR_LOG_ATTEMPTS = 10;
const LAST_ERROR_MAX = 1000;

interface Claimed {
  id: string;
  tenantId: string;
  purpose: string;
  attempts: number;
}

/** Transação 1: reivindica e põe o aluguel. `pending` vencido passa a `deleting` antes de qualquer chamada ao R2. */
async function claim(tx: Transaction): Promise<Claimed[]> {
  const candidates = await tx
    .select({ id: storageUploads.id })
    .from(storageUploads)
    .where(
      and(
        or(
          eq(storageUploads.status, 'deleting'),
          and(eq(storageUploads.status, 'pending'), lte(storageUploads.expiresAt, sql`now()`)),
        ),
        or(isNull(storageUploads.nextAttemptAt), lte(storageUploads.nextAttemptAt, sql`now()`)),
      ),
    )
    .orderBy(sql`${storageUploads.nextAttemptAt} nulls first`, storageUploads.createdAt)
    .limit(CLAIM_LIMIT)
    .for('update', { skipLocked: true });
  if (candidates.length === 0) return [];

  return tx
    .update(storageUploads)
    .set({ status: 'deleting', nextAttemptAt: sql`now() + ${LEASE}`, updatedAt: sql`now()` })
    .where(
      inArray(
        storageUploads.id,
        candidates.map(({ id }) => id),
      ),
    )
    .returning({
      id: storageUploads.id,
      tenantId: storageUploads.tenantId,
      purpose: storageUploads.purpose,
      attempts: storageUploads.attempts,
    });
}

/**
 * Apaga tudo sob o prefixo do envio (o declarado e o que ninguém declarou) e só
 * então confirma com uma nova listagem. Lança se o R2 recusar algum objeto: o
 * `DeleteObjects` responde 200 mesmo com falha parcial, e `Errors` é conferido.
 */
async function purgePrefix({ client, bucket }: StorageBucket, prefix: string): Promise<void> {
  let continuationToken: string | undefined;
  do {
    const page = await client.send(
      new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: continuationToken }),
    );
    const keys = (page.Contents ?? []).flatMap(({ Key }) => (Key ? [Key] : []));
    for (let start = 0; start < keys.length; start += DELETE_BATCH) {
      const batch = keys.slice(start, start + DELETE_BATCH);
      const result = await client.send(
        new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true } }),
      );
      const errors = result.Errors ?? [];
      if (errors.length > 0) {
        const detail = errors
          .slice(0, 3)
          .map(({ Key, Code, Message }) => `${Code ?? 'erro'} em ${Key ?? '?'}: ${Message ?? ''}`)
          .join('; ');
        throw new Error(`O R2 recusou ${errors.length} de ${batch.length} objetos (${detail}).`);
      }
    }
    continuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (continuationToken);

  const left = await client.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, MaxKeys: 1 }));
  if ((left.KeyCount ?? left.Contents?.length ?? 0) > 0) throw new Error('Restaram objetos sob o prefixo depois da exclusão.');
}

const describeError = (error: unknown): string =>
  (error instanceof Error ? error.message : String(error)).slice(0, LAST_ERROR_MAX);

export function createStorageCleanupTask({
  storage,
  logger = console,
}: {
  storage: StorageBucket;
  logger?: TaskLogger;
}): PeriodicTask {
  async function cleanOne({ withTenant, tenant }: TenantTaskContext, row: Claimed): Promise<void> {
    try {
      await purgePrefix(storage, storageKey(row, ''));
      // Transação 2, limpo: a linha só sai se ainda for da limpeza.
      await withTenant((tx) =>
        tx.delete(storageUploads).where(and(eq(storageUploads.id, row.id), eq(storageUploads.status, 'deleting'))),
      );
    } catch (error) {
      const attempts = row.attempts + 1;
      // O expoente é limitado antes: `interval` estoura com 2^38 minutos, e a exclusão não tem limite de tentativas.
      await withTenant((tx) =>
        tx
          .update(storageUploads)
          .set({
            attempts: sql`${storageUploads.attempts} + 1`,
            lastError: describeError(error),
            nextAttemptAt: sql`now() + least(power(2, least(${storageUploads.attempts}, 9)) * interval '1 minute', interval '6 hours')`,
            updatedAt: sql`now()`,
          })
          .where(eq(storageUploads.id, row.id)),
      );
      const log = attempts >= ERROR_LOG_ATTEMPTS ? logger.error : logger.warn;
      log.call(logger, `storage-cleanup: envio ${row.id} da empresa ${tenant.slug} falhou na tentativa ${attempts}.`, {
        uploadId: row.id,
        tenantId: tenant.id,
        attempts,
        error,
      });
    }
  }

  return {
    name: STORAGE_CLEANUP_TASK,
    intervalMs: INTERVAL_MS,
    async runForTenant(context) {
      const claimed = await context.withTenant(claim);
      for (const row of claimed) {
        // Falha numa linha não impede as outras; cada uma tem o seu backoff.
        try {
          await cleanOne(context, row);
        } catch (error) {
          // Falhou até a transação 2: o aluguel de 5 min devolve a linha.
          logger.error(`storage-cleanup: não foi possível registrar o resultado do envio ${row.id}.`, { error });
        }
      }
    },
  };
}
