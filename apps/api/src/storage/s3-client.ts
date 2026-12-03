// Único cliente S3 da API. O R2 fala o protocolo S3; o mesmo cliente serve ao
// emulador (Silo) em dev e no CI, e o que muda é só o ambiente (`R2_*`).
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { ApiEnv } from '@crm/shared/env';

export type S3Config = Pick<
  ApiEnv,
  'R2_ENDPOINT' | 'R2_ACCESS_KEY_ID' | 'R2_SECRET_ACCESS_KEY' | 'R2_REGION' | 'R2_FORCE_PATH_STYLE'
>;

export function createS3Client(config: S3Config): S3Client {
  return new S3Client({
    endpoint: config.R2_ENDPOINT,
    region: config.R2_REGION,
    forcePathStyle: config.R2_FORCE_PATH_STYLE,
    credentials: { accessKeyId: config.R2_ACCESS_KEY_ID, secretAccessKey: config.R2_SECRET_ACCESS_KEY },
    // Por padrão o SDK adiciona um checksum CRC32 a todo PUT, e a URL assinada
    // o carrega como `x-amz-checksum-*`: o navegador não o conhece e o R2 o recusa.
    requestChecksumCalculation: 'WHEN_REQUIRED',
  });
}

export interface PresignPutOptions {
  bucket: string;
  key: string;
  contentType: string;
  contentLength: number;
  expiresInSeconds: number;
  /** Assinado: o cliente precisa mandar exatamente este `Cache-Control`. */
  cacheControl?: string;
  /** `*` faz a URL só criar: um segundo PUT na mesma chave é recusado com 412. */
  ifNoneMatch?: string;
}

/** `Cache-Control` de todo arquivo: o objeto nunca muda, e o cache é só o do navegador (6 h). */
export const UPLOAD_CACHE_CONTROL = 'private, max-age=21600, immutable';

/**
 * Os headers que o cliente manda com a URL de `presignPutUrl`. O
 * `Content-Length`, também assinado, fica de fora: sai do tamanho do corpo, e o
 * navegador proíbe defini-lo à mão.
 */
export function signedPutHeaders({
  contentType,
  cacheControl,
  ifNoneMatch,
}: Pick<PresignPutOptions, 'contentType' | 'cacheControl' | 'ifNoneMatch'>): Record<string, string> {
  return {
    'Content-Type': contentType,
    ...(cacheControl ? { 'Cache-Control': cacheControl } : {}),
    ...(ifNoneMatch ? { 'If-None-Match': ifNoneMatch } : {}),
  };
}

/**
 * URL PUT assinada. O presigner deixa `content-type` fora da assinatura por
 * padrão, e sem ele o cliente poderia mandar outro tipo que o do pedido; por
 * isso entra na lista de headers assinados, junto do `content-length`.
 */
export function presignPutUrl(client: S3Client, options: PresignPutOptions): Promise<string> {
  const command = new PutObjectCommand({
    Bucket: options.bucket,
    Key: options.key,
    ContentType: options.contentType,
    ContentLength: options.contentLength,
    CacheControl: options.cacheControl,
    IfNoneMatch: options.ifNoneMatch,
  });
  const signableHeaders = new Set(['content-type', 'content-length']);
  if (options.cacheControl) signableHeaders.add('cache-control');
  if (options.ifNoneMatch) signableHeaders.add('if-none-match');
  return getSignedUrl(client, command, { expiresIn: options.expiresInSeconds, signableHeaders });
}
