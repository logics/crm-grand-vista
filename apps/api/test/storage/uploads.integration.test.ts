// Pedido de envio de ponta a ponta: API, Postgres e o emulador do R2 (Silo).
// O PUT é feito de verdade, com a URL e os headers que a API devolveu.
import { createDatabase, createPool, storageUploads } from '@crm/db';
import { DeleteObjectsCommand, HeadObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { loadApiEnv } from '@crm/shared/env';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { createAuth } from '../../src/modules/auth/auth.js';
import { createPurposeRegistry } from '../../src/storage/purposes.js';
import { createS3Client } from '../../src/storage/s3-client.js';
import { createLinkedAccessProfile, createMembership, createTenant, createUserWithPassword } from '../support/fixtures.js';
import { jsonRequest, loginAs } from '../support/http.js';
import { TEST_PURPOSE } from '../support/upload-purposes.js';

const env = loadApiEnv();
const HOUR_MS = 60 * 60 * 1000;

interface UploadResponse {
  uploadId: string;
  expiresAt: string;
  variants: { name: string; url: string; headers: Record<string, string> }[];
}

describe('POST /e/:tenant/uploads', () => {
  const pool = createPool(env.DATABASE_URL);
  const db = createDatabase(pool);
  const uploadPurposes = createPurposeRegistry([TEST_PURPOSE]);
  const app = createApp({ auth: createAuth({ db, env }), db, env, uploadPurposes });
  const s3 = createS3Client(env);

  let tenant: { id: string; slug: string };
  let editor: string;
  let reader: string;

  beforeAll(async () => {
    tenant = await createTenant(db, 'envios');
    const login = async (name: string, permissions: ['fazendas.editar'] | []) => {
      const user = await createUserWithPassword(db, name);
      await createMembership(db, user.id, tenant.id, { isDefault: true });
      await createLinkedAccessProfile(db, tenant.id, user.id, `Perfil de ${name}`, { permissions });
      return loginAs(app, user);
    };
    editor = await login('Edite', ['fazendas.editar']);
    reader = await login('Leo', []);
  });

  afterAll(async () => {
    const { Contents = [] } = await s3.send(new ListObjectsV2Command({ Bucket: env.R2_BUCKET, Prefix: `${tenant.id}/` }));
    if (Contents.length > 0) {
      const Objects = Contents.map(({ Key }) => ({ Key }));
      await s3.send(new DeleteObjectsCommand({ Bucket: env.R2_BUCKET, Delete: { Objects } }));
    }
    s3.destroy();
    await pool.end();
  });

  const original = { name: 'original', contentType: 'image/jpeg', size: 100 };
  const thumb = { name: 'thumb', contentType: 'image/webp', size: 20 };

  const request = (body: unknown, cookie = editor) => app.request(`/e/${tenant.slug}/uploads`, jsonRequest('POST', body, cookie));

  const requestUpload = async (variants: unknown[] = [original]): Promise<UploadResponse> => {
    const response = await request({ purpose: 'test_photo', variants });
    expect(response.status).toBe(201);
    return (await response.json()) as UploadResponse;
  };

  const put = ({ url, headers }: UploadResponse['variants'][number], size: number, extra: Record<string, string> = {}) =>
    fetch(url, { method: 'PUT', headers: { ...headers, ...extra }, body: Buffer.alloc(size, 'a') });

  const uploadsOfTenant = () => db.withTenant(tenant.id, (tx) => tx.select().from(storageUploads));

  it('grava o envio pendente por 24 h, com o declarado, e devolve uma URL de 15 min por variante', async () => {
    const before = Date.now();
    const upload = await requestUpload([original, thumb]);

    const [row] = await db.withTenant(tenant.id, (tx) =>
      tx.select().from(storageUploads).where(eq(storageUploads.id, upload.uploadId)),
    );
    expect(row).toMatchObject({
      tenantId: tenant.id,
      purpose: 'test_photo',
      status: 'pending',
      attempts: 0,
      nextAttemptAt: null,
      lastError: null,
      variants: [
        { name: 'original', content_type: 'image/jpeg', size_bytes: 100, etag: null },
        { name: 'thumb', content_type: 'image/webp', size_bytes: 20, etag: null },
      ],
    });
    expect(upload.expiresAt).toBe(row!.expiresAt.toISOString());
    expect(Math.abs(row!.expiresAt.getTime() - before - 24 * HOUR_MS)).toBeLessThan(60_000);

    expect(upload.variants.map(({ name }) => name)).toEqual(['original', 'thumb']);
    for (const { url } of upload.variants) {
      const params = new URL(url).searchParams;
      expect(params.get('X-Amz-Expires')).toBe('900');
      expect(params.get('X-Amz-SignedHeaders')!.split(';')).toEqual(
        expect.arrayContaining(['cache-control', 'content-length', 'content-type', 'if-none-match']),
      );
    }
    expect(upload.variants[0]!.headers).toEqual({
      'Content-Type': 'image/jpeg',
      'Cache-Control': 'private, max-age=21600, immutable',
      'If-None-Match': '*',
    });
  });

  it('o PUT com os headers devolvidos é aceito em cada variante; um segundo não sobrescreve', async () => {
    const upload = await requestUpload([original, thumb]);
    const [first, second] = upload.variants;

    expect((await put(first!, original.size)).status).toBe(200);
    expect((await put(second!, thumb.size)).status).toBe(200);
    expect((await put(first!, original.size)).status).toBe(412);
  });

  it('o storage recusa Content-Type ou Content-Length diferentes do declarado', async () => {
    const [variant] = (await requestUpload()).variants;

    expect((await put(variant!, original.size, { 'Content-Type': 'text/html' })).status).toBe(403);
    expect((await put(variant!, original.size + 1)).status).toBe(403);
    // Controle: a mesma URL aceita o PUT correto, então as recusas são pela divergência.
    expect((await put(variant!, original.size)).status).toBe(200);
  });

  it('a chave é <tenant>/<purpose>/<id>/<variante> com a empresa da sessão, e nada do cliente entra nela', async () => {
    const intruder = { tenantId: 'outra', tenant_id: 'outra', key: '../fuga', filename: 'matricula.pdf', id: 'meu-id' };
    const response = await request({ purpose: 'test_photo', variants: [{ ...original, ...intruder }], ...intruder });
    const upload = (await response.json()) as UploadResponse;
    const key = `${tenant.id}/test_photo/${upload.uploadId}/original`;

    expect(new URL(upload.variants[0]!.url).pathname).toBe(`/${env.R2_BUCKET}/${key}`);
    expect((await put(upload.variants[0]!, original.size)).status).toBe(200);
    const head = await s3.send(new HeadObjectCommand({ Bucket: env.R2_BUCKET, Key: key }));
    expect(head).toMatchObject({
      ContentLength: original.size,
      ContentType: 'image/jpeg',
      CacheControl: 'private, max-age=21600, immutable',
    });
  });

  it('finalidade desconhecida é 400, mesmo para quem não tem a permissão de nenhuma', async () => {
    for (const cookie of [editor, reader]) {
      const response = await request({ purpose: 'constructor', variants: [original] }, cookie);

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        error: { code: 'validation_error', message: 'Finalidade de envio desconhecida.' },
      });
    }
  });

  it('sem a permissão da finalidade é 403, antes de olhar as variantes, e nada é gravado', async () => {
    const before = await uploadsOfTenant();

    expect((await request({ purpose: 'test_photo', variants: [original] }, reader)).status).toBe(403);
    expect((await request({ purpose: 'test_photo', variants: [] }, reader)).status).toBe(403);
    expect(await uploadsOfTenant()).toHaveLength(before.length);
  });

  it.each([
    ['não declarada', [original, { ...thumb, name: 'poster' }], 'poster', 'não existe nesta finalidade'],
    ['com nome herdado de objeto', [original, { ...thumb, name: 'constructor' }], 'constructor', 'não existe nesta finalidade'],
    ['repetida', [original, original], 'original', 'repetida'],
    ['obrigatória ausente', [thumb], 'original', 'obrigatória, mas não informada'],
    ['tipo fora da lista', [{ ...original, contentType: 'image/png' }], 'original', 'tipo "image/png" não aceito'],
    ['tamanho zero', [{ ...original, size: 0 }], 'original', 'tamanho deve ser maior que zero'],
    ['tamanho negativo', [{ ...original, size: -1 }], 'original', 'tamanho deve ser maior que zero'],
  ])('variante %s é 400 com a variante e o motivo, e nada é gravado', async (_case, variants, variant, reason) => {
    const before = await uploadsOfTenant();
    const response = await request({ purpose: 'test_photo', variants });

    expect(response.status).toBe(400);
    const { error } = (await response.json()) as { error: { code: string; message: string; variant: string } };
    expect(error).toMatchObject({ code: 'validation_error', variant });
    expect(error.message).toBe(`Variante "${variant}": ${reason}.`);
    expect(await uploadsOfTenant()).toHaveLength(before.length);
  });

  it('arquivo acima do máximo é 400 com mensagem humana, sem o nome da variante, e nada é gravado', async () => {
    const before = await uploadsOfTenant();
    const response = await request({ purpose: 'test_photo', variants: [{ ...original, size: 1025 }] });

    expect(response.status).toBe(400);
    const { error } = (await response.json()) as { error: { code: string; message: string; variant: string } };
    expect(error).toMatchObject({ code: 'validation_error', variant: 'original' });
    expect(error.message).toBe(
      'O arquivo tem 1,1 KB e passa do limite de 1 KB por arquivo. Comprima ou divida em partes menores.',
    );
    expect(await uploadsOfTenant()).toHaveLength(before.length);
  });

  it('o tamanho máximo exato é aceito', async () => {
    await requestUpload([{ ...original, size: 1024 }]);
  });
});
