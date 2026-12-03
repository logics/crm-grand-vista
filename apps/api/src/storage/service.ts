// Pedido de envio: confere o declarado com a finalidade, grava a linha e assina
// uma URL PUT por variante. O arquivo vai do navegador direto ao bucket.
import { storageUploads, type Transaction } from '@crm/db';
import type { S3Client } from '@aws-sdk/client-s3';
import { sql } from 'drizzle-orm';
import type { DeclaredVariant } from './purposes.js';
import { presignPutUrl, signedPutHeaders, UPLOAD_CACHE_CONTROL } from './s3-client.js';

export interface StorageBucket {
  client: S3Client;
  bucket: string;
}

/** Vale no início do PUT: envio já começado termina depois do vencimento. */
const PUT_URL_TTL_SECONDS = 15 * 60;

/** A chave no bucket. Só o servidor a monta, e nada vindo do cliente entra nela. */
export const storageKey = (upload: { tenantId: string; purpose: string; id: string }, variant: string): string =>
  `${upload.tenantId}/${upload.purpose}/${upload.id}/${variant}`;

/** Grava o envio `pending`. As variantes já passaram por `findVariantProblem`. */
export async function createPendingUpload(
  tx: Transaction,
  upload: { tenantId: string; purpose: string; variants: readonly DeclaredVariant[] },
) {
  const [row] = await tx
    .insert(storageUploads)
    .values({
      tenantId: upload.tenantId,
      purpose: upload.purpose,
      status: 'pending',
      variants: upload.variants.map(({ name, contentType, size }) => ({
        name,
        content_type: contentType,
        size_bytes: size,
        etag: null,
      })),
      expiresAt: sql`now() + interval '24 hours'`,
    })
    .returning();
  return row!;
}

/** Uma URL PUT por variante do envio. Assinar é conta local: não fala com o bucket. */
export function signUploadVariants({ client, bucket }: StorageBucket, upload: typeof storageUploads.$inferSelect) {
  return Promise.all(
    upload.variants.map(async ({ name, content_type: contentType, size_bytes: contentLength }) => {
      // `If-None-Match: *`: a URL só cria, nunca sobrescreve.
      const signed = { contentType, cacheControl: UPLOAD_CACHE_CONTROL, ifNoneMatch: '*' };
      const url = await presignPutUrl(client, {
        ...signed,
        bucket,
        key: storageKey(upload, name),
        contentLength,
        expiresInSeconds: PUT_URL_TTL_SECONDS,
      });
      return { name, url, headers: signedPutHeaders(signed) };
    }),
  );
}
