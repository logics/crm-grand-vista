// Leitura assinada de ponta a ponta: API, Postgres e o emulador do R2 (Silo).
// A URL devolvida é aberta de verdade, sem header nenhum, como um `<img>` faria.
import { DeleteObjectsCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { createDatabase, createPool, storageUploads, type Transaction } from '@crm/db';
import { UPLOAD_NOT_FOUND_MESSAGE } from '@crm/shared';
import { loadApiEnv } from '@crm/shared/env';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { attachUpload, verifyUpload } from '../../src/storage/attach.js';
import { createAuth } from '../../src/modules/auth/auth.js';
import { createPurposeRegistry } from '../../src/storage/purposes.js';
import { createS3Client } from '../../src/storage/s3-client.js';
import { createPendingUpload, signUploadVariants } from '../../src/storage/service.js';
import { createLinkedAccessProfile, createMembership, createTenant, createUserWithPassword } from '../support/fixtures.js';
import { loginAs } from '../support/http.js';
import { createUploadConsumerTables, dropUploadConsumerTables } from '../support/upload-consumer.js';
import { TEST_ARCHIVE_PURPOSE, TEST_DOCUMENT_PURPOSE, TEST_PURPOSE } from '../support/upload-purposes.js';

const env = loadApiEnv();
const pool = createPool(env.DATABASE_URL);
const db = createDatabase(pool);
const s3 = createS3Client(env);
const storage = { client: s3, bucket: env.R2_BUCKET };
const app = createApp({
  auth: createAuth({ db, env }),
  db,
  env,
  uploadPurposes: createPurposeRegistry([TEST_PURPOSE, TEST_DOCUMENT_PURPOSE, TEST_ARCHIVE_PURPOSE]),
});

type Tenant = { id: string; slug: string };

const NOT_FOUND = { error: { code: 'not_found', message: UPLOAD_NOT_FOUND_MESSAGE } };
const HOUR_MS = 60 * 60 * 1000;

describe('GET /e/:tenant/uploads/:id/url', () => {
  let a: Tenant;
  let b: Tenant;
  let cookieA: string;
  let cookieB: string;

  beforeAll(async () => {
    await createUploadConsumerTables();
    a = await createTenant(db, 'leitura-a');
    b = await createTenant(db, 'leitura-b');
    const login = async (tenant: Tenant, name: string) => {
      const user = await createUserWithPassword(db, name);
      await createMembership(db, user.id, tenant.id, { isDefault: true });
      await createLinkedAccessProfile(db, tenant.id, user.id, `Perfil de ${name}`, { permissions: [] });
      return loginAs(app, user);
    };
    cookieA = await login(a, 'Ana');
    cookieB = await login(b, 'Beto');
  });

  afterAll(async () => {
    for (const tenant of [a, b]) {
      const { Contents = [] } = await s3.send(new ListObjectsV2Command({ Bucket: env.R2_BUCKET, Prefix: `${tenant.id}/` }));
      if (Contents.length > 0) {
        const Objects = Contents.map(({ Key }) => ({ Key }));
        await s3.send(new DeleteObjectsCommand({ Bucket: env.R2_BUCKET, Delete: { Objects } }));
      }
    }
    s3.destroy();
    await dropUploadConsumerTables();
    await pool.end();
  });

  /** Envio `attached` de verdade: objeto no bucket, linha confirmada e linha consumidora com o nome. */
  const attached = async (
    tenant: Tenant,
    { purpose = TEST_PURPOSE, contentType = 'image/jpeg', label = 'Foto da sede.jpg', variants = ['original'] } = {},
  ) => {
    const declared = variants.map((name) => ({ name, contentType: name === 'thumb' ? 'image/webp' : contentType, size: 10 }));
    const row = await db.withTenant(tenant.id, (tx) =>
      createPendingUpload(tx, { tenantId: tenant.id, purpose: purpose.name, variants: declared }),
    );
    for (const { url, headers } of await signUploadVariants(storage, row)) {
      const response = await fetch(url, { method: 'PUT', headers, body: Buffer.alloc(10, 'a') });
      expect(response.status).toBe(200);
    }
    const verified = await verifyUpload(
      { withTenant: <T>(fn: (tx: Transaction) => Promise<T>) => db.withTenant(tenant.id, fn), storage },
      row.id,
      purpose,
    );
    await db.withTenant(tenant.id, async (tx) => {
      await attachUpload(tx, verified);
      const { rows } = await tx.execute<{ id: string }>(
        sql`insert into test_upload_owners (tenant_id) values (${tenant.id}) returning id`,
      );
      await tx.execute(sql`
        insert into test_upload_consumers (tenant_id, owner_id, upload_id, label)
        values (${tenant.id}, ${rows[0]!.id}, ${row.id}, ${label})`);
    });
    return row.id;
  };

  const get = (tenant: Tenant, id: string, query = '', cookie = cookieA) =>
    app.request(`/e/${tenant.slug}/uploads/${id}/url${query}`, { headers: { cookie } });

  const readOk = async (tenant: Tenant, id: string, query = '') => {
    const response = await get(tenant, id, query);
    expect(response.status).toBe(200);
    return (await response.json()) as { url: string; expiresAt: string };
  };

  const expectNotFound = async (response: Response) => {
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual(NOT_FOUND);
  };

  it('devolve a URL e o vencimento; o GET sem header nenhum traz o objeto, com tipo e nome atuais', async () => {
    const id = await attached(a);
    const { url, expiresAt } = await readOk(a, id);

    const response = await fetch(url);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/jpeg');
    expect(response.headers.get('content-disposition')).toBe(
      `inline; filename="Foto da sede.jpg"; filename*=UTF-8''Foto%20da%20sede.jpg`,
    );
    expect(Buffer.from(await response.arrayBuffer()).toString()).toBe('a'.repeat(10));

    // Vence 12 h depois da data de assinatura, que é o início de uma janela de 6 h.
    const expires = new Date(expiresAt).getTime();
    expect((expires - 12 * HOUR_MS) % (6 * HOUR_MS)).toBe(0);
    expect(expires - Date.now()).toBeGreaterThan(6 * HOUR_MS);
    expect(expires - Date.now()).toBeLessThanOrEqual(12 * HOUR_MS);
  });

  it('o nome é o atual: renomear o registro muda o disposition da próxima URL', async () => {
    const id = await attached(a, { label: 'Antes.jpg' });
    await db.withTenant(a.id, (tx) =>
      tx.execute(sql`update test_upload_consumers set label = 'Depois ção.jpg' where upload_id = ${id}`),
    );

    const { url } = await readOk(a, id);

    expect((await fetch(url)).headers.get('content-disposition')).toBe(
      `inline; filename="Depois cao.jpg"; filename*=UTF-8''Depois%20%C3%A7%C3%A3o.jpg`,
    );
  });

  it('duas chamadas na mesma janela devolvem a mesma URL', async () => {
    const id = await attached(a);
    const first = await readOk(a, id);
    const second = await readOk(a, id);
    expect(second).toEqual(first);
  });

  it('variante e disposition escolhem o objeto e o header; attachment vale para imagem', async () => {
    const id = await attached(a, { variants: ['original', 'thumb'] });
    const { url } = await readOk(a, id, '?variant=thumb&disposition=attachment');

    const response = await fetch(url);
    expect(response.headers.get('content-type')).toBe('image/webp');
    expect(response.headers.get('content-disposition')).toMatch(/^attachment; filename="Foto da sede\.jpg"/);
  });

  it('inline de tipo que o navegador não abre sai attachment', async () => {
    const id = await attached(a, { purpose: TEST_ARCHIVE_PURPOSE, contentType: 'application/zip', label: 'Pacote.zip' });
    const { url } = await readOk(a, id, '?disposition=inline');

    expect((await fetch(url)).headers.get('content-disposition')).toMatch(/^attachment; filename="Pacote\.zip"/);
  });

  it('PDF abre inline', async () => {
    const id = await attached(a, { purpose: TEST_DOCUMENT_PURPOSE, contentType: 'application/pdf', label: 'Matrícula.pdf' });
    const { url } = await readOk(a, id, '?disposition=inline');

    expect((await fetch(url)).headers.get('content-disposition')).toMatch(/^inline; filename="Matricula\.pdf"/);
  });

  describe('404, nunca 403, com o mesmo corpo — cada caso a uma condição do 200', () => {
    it('envio de outra empresa: o usuário da empresa B pede, pela rota da B, o envio da A', async () => {
      const id = await attached(a);
      expect((await get(a, id)).status).toBe(200);

      await expectNotFound(await get(b, id, '', cookieB));
    });

    it('envio pending', async () => {
      const row = await db.withTenant(a.id, (tx) =>
        createPendingUpload(tx, {
          tenantId: a.id,
          purpose: TEST_PURPOSE.name,
          variants: [{ name: 'original', contentType: 'image/jpeg', size: 10 }],
        }),
      );
      await expectNotFound(await get(a, row.id));
    });

    it('envio deleting com o registro consumidor ainda de pé: só o estado o recusa', async () => {
      const id = await attached(a);
      expect((await get(a, id)).status).toBe(200);

      await db.withTenant(a.id, (tx) => tx.update(storageUploads).set({ status: 'deleting' }).where(eq(storageUploads.id, id)));

      await expectNotFound(await get(a, id));
    });

    it('envio deleting, liberado pelo gatilho ao apagar a linha consumidora', async () => {
      const id = await attached(a);
      expect((await get(a, id)).status).toBe(200);

      await db.withTenant(a.id, (tx) => tx.execute(sql`delete from test_upload_consumers where upload_id = ${id}`));
      const [row] = await db.withTenant(a.id, (tx) => tx.select().from(storageUploads).where(eq(storageUploads.id, id)));
      expect(row!.status).toBe('deleting');

      await expectNotFound(await get(a, id));
    });

    it('variante inexistente, e opcional que nunca foi enviada', async () => {
      const id = await attached(a);
      expect((await get(a, id, '?variant=original')).status).toBe(200);

      await expectNotFound(await get(a, id, '?variant=inexistente'));
      await expectNotFound(await get(a, id, '?variant=thumb'));
    });

    it('authorizeRead nulo (sem registro consumidor)', async () => {
      const id = await attached(a);
      expect((await get(a, id)).status).toBe(200);

      // O gatilho libera o envio ao apagar o consumidor; devolvê-lo a `attached` isola o `authorizeRead` nulo
      // (envio confirmado, mas sem registro que o reivindique) da checagem de estado.
      await db.withTenant(a.id, async (tx) => {
        await tx.execute(sql`delete from test_upload_consumers where upload_id = ${id}`);
        await tx.update(storageUploads).set({ status: 'attached' }).where(eq(storageUploads.id, id));
      });
      const [row] = await db.withTenant(a.id, (tx) => tx.select().from(storageUploads).where(eq(storageUploads.id, id)));
      expect(row!.status).toBe('attached');

      await expectNotFound(await get(a, id));
    });

    it('finalidade fora do registro, id inexistente e id malformado', async () => {
      const id = await attached(a);
      await db.withTenant(a.id, (tx) => tx.execute(sql`update storage_uploads set purpose = 'desconhecida' where id = ${id}`));
      await expectNotFound(await get(a, id));
      await expectNotFound(await get(a, '00000000-0000-7000-8000-000000000000'));
      await expectNotFound(await get(a, 'nao-e-uuid'));
    });
  });

  it('disposition inválido é 400, não 404', async () => {
    const id = await attached(a);
    expect((await get(a, id, '?disposition=outro')).status).toBe(400);
  });

  it('sem sessão é 401', async () => {
    const id = await attached(a);
    const response = await app.request(`/e/${a.slug}/uploads/${id}/url`);
    expect(response.status).toBe(401);
  });
});
