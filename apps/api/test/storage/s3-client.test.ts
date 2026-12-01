import { describe, expect, it } from 'vitest';
import { createS3Client, presignPutUrl } from '../../src/storage/s3-client.js';

const config = {
  R2_ENDPOINT: 'http://localhost:9000',
  R2_ACCESS_KEY_ID: 'chave',
  R2_SECRET_ACCESS_KEY: 'segredo',
  R2_BUCKET: 'crm-test',
  R2_REGION: 'us-east-1',
  R2_FORCE_PATH_STYLE: true,
};

const presign = () =>
  presignPutUrl(createS3Client(config), {
    bucket: config.R2_BUCKET,
    key: 'tenant/farm_photo/upload/original',
    contentType: 'image/webp',
    contentLength: 1024,
    expiresInSeconds: 900,
  });

describe('presignPutUrl', () => {
  it('não carrega checksum na URL (o R2 não aceita o CRC32 que o SDK adiciona por padrão)', async () => {
    const params = new URL(await presign()).searchParams;

    expect([...params.keys()].filter((name) => name.toLowerCase().startsWith('x-amz-checksum'))).toEqual([]);
    expect([...params.keys()].filter((name) => name.toLowerCase().startsWith('x-amz-sdk-checksum'))).toEqual([]);
  });

  it('assina o content-type: o PUT com outro tipo é recusado', async () => {
    const signedHeaders = new URL(await presign()).searchParams.get('X-Amz-SignedHeaders') ?? '';

    expect(signedHeaders.split(';')).toContain('content-type');
  });

  it('assina o content-length: o PUT com outro tamanho é recusado', async () => {
    const signedHeaders = new URL(await presign()).searchParams.get('X-Amz-SignedHeaders') ?? '';

    expect(signedHeaders.split(';')).toContain('content-length');
  });

  it('usa path style no emulador e o bucket no caminho', async () => {
    const url = new URL(await presign());

    expect(url.origin).toBe('http://localhost:9000');
    expect(url.pathname).toBe('/crm-test/tenant/farm_photo/upload/original');
  });

  it('sem path style, o bucket vai no host (R2 real)', async () => {
    const client = createS3Client({
      ...config,
      R2_ENDPOINT: 'https://conta.r2.cloudflarestorage.com',
      R2_REGION: 'auto',
      R2_FORCE_PATH_STYLE: false,
    });
    const url = new URL(
      await presignPutUrl(client, {
        bucket: 'crm',
        key: 'a/b',
        contentType: 'image/png',
        contentLength: 1,
        expiresInSeconds: 60,
      }),
    );

    expect(url.hostname).toBe('crm.conta.r2.cloudflarestorage.com');
  });
});

describe('presignPutUrl: cabeçalhos opcionais', () => {
  const signed = async (extra: object) =>
    (
      new URL(
        await presignPutUrl(createS3Client(config), {
          bucket: 'crm-test',
          key: 'a/b',
          contentType: 'image/png',
          contentLength: 1,
          expiresInSeconds: 60,
          ...extra,
        }),
      ).searchParams.get('X-Amz-SignedHeaders') ?? ''
    ).split(';');

  it('assina cache-control e if-none-match só quando pedidos', async () => {
    expect(await signed({})).not.toContain('cache-control');
    expect(await signed({ cacheControl: 'private', ifNoneMatch: '*' })).toEqual(
      expect.arrayContaining(['cache-control', 'if-none-match']),
    );
  });
});
