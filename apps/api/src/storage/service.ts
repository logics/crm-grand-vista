// Pedido de envio: confere o declarado com a finalidade, grava a linha e assina
// uma URL PUT por variante. O arquivo vai do navegador direto ao bucket.
import { storageUploads, type Transaction } from '@crm/db';
import type { S3Client } from '@aws-sdk/client-s3';
import { sql } from 'drizzle-orm';
import { contentDisposition, type DispositionType } from '@crm/shared';
import type { DeclaredVariant } from './purposes.js';
import { presignGetUrl, presignPutUrl, signedPutHeaders, UPLOAD_CACHE_CONTROL } from './s3-client.js';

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

/** A data de assinatura sai arredondada a esta janela: dentro dela, a URL é a mesma. */
export const READ_URL_WINDOW_MS = 6 * 60 * 60 * 1000;
/** Vale a partir da data de assinatura: quem a recebe tem ao menos `VALIDITY - WINDOW` (6 h). */
export const READ_URL_VALIDITY_MS = 12 * 60 * 60 * 1000;

/** Tipos que o navegador abre sem baixar. Qualquer outro sai como `attachment`. */
const VIEWABLE_CONTENT_TYPES: ReadonlySet<string> = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'application/pdf',
]);

/** Sem parâmetros nem caixa: `Image/JPEG; q=1` é `image/jpeg`. */
const mediaTypeOf = (contentType: string) => contentType.split(';', 1)[0]!.trim().toLowerCase();

export const isViewable = (contentType: string): boolean => VIEWABLE_CONTENT_TYPES.has(mediaTypeOf(contentType));

export interface ReadUrl {
  url: string;
  expiresAt: string;
}

export interface ReadUrlOptions {
  variant: string;
  disposition: DispositionType;
  /** O nome atual do arquivo, como o registro consumidor o tem. */
  filename: string;
  /** Instante de referência; o padrão é agora. Existe para os testes fixarem a janela. */
  now?: Date;
}

/**
 * URL de leitura de uma variante: a que o módulo consumidor põe nas próprias
 * listagens (miniatura, `display`) e a que a rota entrega. **Não decide acesso**:
 * quem chama já checou que o usuário pode ver o registro. Nulo se o envio não
 * está `attached` ou a variante não existe (ou opcional nunca enviada) — o
 * chamador responde 404, sem dizer qual. Assinar é conta local.
 */
export async function readUrl(
  { client, bucket }: StorageBucket,
  upload: Pick<typeof storageUploads.$inferSelect, 'id' | 'tenantId' | 'purpose' | 'status' | 'variants'>,
  { variant, disposition, filename, now = new Date() }: ReadUrlOptions,
): Promise<ReadUrl | null> {
  const declared = upload.variants.find(({ name }) => name === variant);
  if (upload.status !== 'attached' || !declared?.etag) return null;

  const signingDate = new Date(Math.floor(now.getTime() / READ_URL_WINDOW_MS) * READ_URL_WINDOW_MS);
  const url = await presignGetUrl(client, {
    bucket,
    key: storageKey(upload, variant),
    contentType: declared.content_type,
    contentDisposition: contentDisposition(isViewable(declared.content_type) ? disposition : 'attachment', filename),
    signingDate,
    expiresInSeconds: READ_URL_VALIDITY_MS / 1000,
  });
  return { url, expiresAt: new Date(signingDate.getTime() + READ_URL_VALIDITY_MS).toISOString() };
}
