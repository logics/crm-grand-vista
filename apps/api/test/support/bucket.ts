// Apoio do E2E de envio (`e2e/storage-upload.spec.ts`): assina URLs PUT e
// consulta o bucket de teste com o código real da API, sem passar por rota. Fica
// aqui, e não em `e2e/`, porque é daqui que o `@aws-sdk` se resolve.
import { DeleteObjectsCommand, HeadObjectCommand, ListObjectsV2Command, NotFound } from '@aws-sdk/client-s3';
import { fileURLToPath } from 'node:url';
import { loadEnvFileIfPresent, loadR2SmokeEnv } from '../../../../packages/shared/src/env.js';
import { createS3Client, presignPutUrl, signedPutHeaders, UPLOAD_CACHE_CONTROL } from '../../src/storage/s3-client.js';

// O processo do Playwright não recebe o `.env.test`: o ambiente que o shell já tem prevalece.
loadEnvFileIfPresent(fileURLToPath(new URL('../../../../.env.test', import.meta.url)));
const r2 = loadR2SmokeEnv();
const client = createS3Client(r2);

/** Prefixo das chaves do E2E: não colide com o de empresa dos testes de integração. */
export const e2eKey = (runId: string, name: string) => `e2e/${runId}/${name}`;

/** URL PUT e headers como a API os entrega: só cria, com o `Cache-Control` da regra. */
export async function signTestPut(key: string, contentType: string, size: number) {
  const signed = { contentType, cacheControl: UPLOAD_CACHE_CONTROL, ifNoneMatch: '*' };
  const url = await presignPutUrl(client, {
    ...signed,
    bucket: r2.R2_BUCKET,
    key,
    contentLength: size,
    expiresInSeconds: 15 * 60,
  });
  return { url, headers: signedPutHeaders(signed) };
}

/** Tamanho do objeto, ou `null` se não existe. */
export async function headTestObject(key: string): Promise<number | null> {
  try {
    const { ContentLength } = await client.send(new HeadObjectCommand({ Bucket: r2.R2_BUCKET, Key: key }));
    return ContentLength ?? null;
  } catch (error) {
    if (error instanceof NotFound) return null;
    throw error;
  }
}

export async function deleteTestObjects(prefix: string): Promise<void> {
  const { Contents = [] } = await client.send(new ListObjectsV2Command({ Bucket: r2.R2_BUCKET, Prefix: prefix }));
  if (Contents.length === 0) return;
  await client.send(
    new DeleteObjectsCommand({ Bucket: r2.R2_BUCKET, Delete: { Objects: Contents.map(({ Key }) => ({ Key })) } }),
  );
}
