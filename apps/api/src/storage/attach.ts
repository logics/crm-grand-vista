// Confirmação do envio: o módulo consumidor adota o arquivo dentro do próprio
// save. `verifyUpload` fala com o R2 e roda FORA da transação; `attachUpload`
// roda DENTRO dela, sob lock, e é quem decide prazo e estado (uma fonte só).
// A liberação (apagar/trocar) é gatilho do banco, não código daqui.
import { HeadObjectCommand, S3ServiceException } from '@aws-sdk/client-s3';
import { storageUploads, type Transaction } from '@crm/db';
import { eq, sql } from 'drizzle-orm';
import type { Context } from 'hono';
import type { UploadPurpose } from './purposes.js';
import { storageKey, type StorageBucket } from './service.js';

export type UploadErrorCode = 'upload_mismatch' | 'upload_expired' | 'storage_unavailable';

/** Falha de confirmação que a rota consumidora devolve como está. */
export class UploadRejectedError extends Error {
  constructor(
    readonly status: 422 | 503,
    readonly code: UploadErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'UploadRejectedError';
  }
}

const uploadMismatch = () =>
  new UploadRejectedError(422, 'upload_mismatch', 'O arquivo enviado não confere com o que foi informado.');
const uploadExpired = () => new UploadRejectedError(422, 'upload_expired', 'O envio expirou; envie o arquivo de novo.');
const storageUnavailable = (cause: unknown) =>
  new UploadRejectedError(503, 'storage_unavailable', 'O armazenamento de arquivos não respondeu; tente de novo.', {
    cause,
  });

/** O que `verifyUpload` conferiu no bucket, para o `attachUpload` gravar. */
export interface VerifiedUpload {
  uploadId: string;
  /** Nome da finalidade conferida. */
  purpose: string;
  /** Por variante declarada; `null` é opcional que não foi enviada. */
  etags: Record<string, string | null>;
  original: { contentType: string; size: number };
}

export interface VerifyDeps {
  withTenant: <T>(fn: (tx: Transaction) => Promise<T>) => Promise<T>;
  storage: StorageBucket;
}

const isNotFound = (error: unknown): boolean =>
  error instanceof S3ServiceException && (error.name === 'NotFound' || error.$metadata.httpStatusCode === 404);

/**
 * Confere o envio no bucket, fora de qualquer transação: o `HeadObject` não
 * segura conexão do banco. Não grava nada. Inexistente, de outra empresa, de
 * outra finalidade ou em `deleting` é "expirou"; o prazo de `pending` fica para
 * o `attachUpload`, que o decide sob lock.
 */
export async function verifyUpload(deps: VerifyDeps, uploadId: string, purpose: UploadPurpose): Promise<VerifiedUpload> {
  const [row] = await deps.withTenant((tx) => tx.select().from(storageUploads).where(eq(storageUploads.id, uploadId)));
  if (!row || row.purpose !== purpose.name || row.status === 'deleting') throw uploadExpired();

  const { client, bucket } = deps.storage;
  const heads = await Promise.allSettled(
    row.variants.map(({ name }) => client.send(new HeadObjectCommand({ Bucket: bucket, Key: storageKey(row, name) }))),
  );

  // Resposta incompleta não pode virar "não confere": o 503 vence o 422.
  for (const head of heads) {
    if (head.status === 'rejected' && !isNotFound(head.reason)) throw storageUnavailable(head.reason);
  }

  const etags: Record<string, string | null> = {};
  row.variants.forEach((declared, index) => {
    const head = heads[index]!;
    const rule = purpose.variants[declared.name];
    // Variante que a finalidade não conhece não passa em silêncio como opcional.
    if (!rule) throw uploadMismatch();
    if (head.status === 'rejected') {
      if (rule.required) throw uploadMismatch();
      etags[declared.name] = null;
      return;
    }
    const { ContentType, ContentLength, ETag } = head.value;
    if (ContentType !== declared.content_type || ContentLength !== declared.size_bytes) throw uploadMismatch();
    etags[declared.name] = ETag ?? null;
  });

  // `purpose.variants.original` é obrigatória (garantido pelo registro): se não veio, já recusou acima.
  const original = row.variants.find(({ name }) => name === 'original');
  if (!original || etags.original == null) throw uploadMismatch();
  return {
    uploadId: row.id,
    purpose: row.purpose,
    etags,
    original: { contentType: original.content_type, size: original.size_bytes },
  };
}

/**
 * Adota o envio na transação do save: trava a linha, exige a mesma finalidade e
 * `pending` dentro do prazo (comparado no banco), e grava `attached` com os
 * `etag`. Já `attached` passa sem regravar (retry do mesmo save). Devolve tipo e
 * tamanho da `original` como o banco os tem.
 */
export async function attachUpload(tx: Transaction, verified: VerifiedUpload): Promise<{ contentType: string; size: number }> {
  const [row] = await tx
    .select({
      purpose: storageUploads.purpose,
      status: storageUploads.status,
      variants: storageUploads.variants,
      live: sql<boolean>`${storageUploads.expiresAt} > now()`,
    })
    .from(storageUploads)
    .where(eq(storageUploads.id, verified.uploadId))
    .for('update');
  if (!row || row.purpose !== verified.purpose) throw uploadExpired();

  const original = row.variants.find(({ name }) => name === 'original');
  if (!original) throw uploadExpired();
  const result = { contentType: original.content_type, size: original.size_bytes };

  if (row.status === 'attached') return result;
  if (row.status !== 'pending' || !row.live) throw uploadExpired();

  await tx
    .update(storageUploads)
    .set({
      status: 'attached',
      variants: row.variants.map((variant) => ({ ...variant, etag: verified.etags[variant.name] ?? null })),
      updatedAt: sql`now()`,
    })
    .where(eq(storageUploads.id, verified.uploadId));
  return result;
}

/** Corpo `{ error: { code, message } }` com o status do erro, como o `validationError` das rotas. */
export const uploadErrorResponse = (c: Context, error: UploadRejectedError): Response =>
  c.json({ error: { code: error.code, message: error.message } }, error.status);
