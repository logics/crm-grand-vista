// Confirmação e liberação do envio de ponta a ponta: API (serviço), Postgres e o
// emulador do R2 (Silo). A tabela consumidora é a de `support/upload-consumer.ts`,
// escrita como `crm_app` por SQL cru dentro de `withTenant`, igual a um módulo real.
import net from 'node:net';
import { createDatabase, createPool, storageUploads, type Transaction } from '@crm/db';
import { DeleteObjectsCommand, ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3';
import { loadApiEnv } from '@crm/shared/env';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { attachUpload, UploadRejectedError, verifyUpload, type VerifiedUpload } from '../../src/storage/attach.js';
import type { UploadPurpose } from '../../src/storage/purposes.js';
import { createS3Client } from '../../src/storage/s3-client.js';
import { createPendingUpload, signUploadVariants, storageKey } from '../../src/storage/service.js';
import { createTenant } from '../support/fixtures.js';
import { createUploadConsumerTables, dropUploadConsumerTables } from '../support/upload-consumer.js';
import { TEST_DOCUMENT_PURPOSE, TEST_PURPOSE } from '../support/upload-purposes.js';

const env = loadApiEnv();
const pool = createPool(env.DATABASE_URL);
const db = createDatabase(pool);
const s3 = createS3Client(env);
const storage = { client: s3, bucket: env.R2_BUCKET };

const EXPIRED = { status: 422, code: 'upload_expired', message: 'O envio expirou; envie o arquivo de novo.' };
const MISMATCH = {
  status: 422,
  code: 'upload_mismatch',
  message: 'O arquivo enviado não confere com o que foi informado.',
};
const UNAVAILABLE = {
  status: 503,
  code: 'storage_unavailable',
  message: 'O armazenamento de arquivos não respondeu; tente de novo.',
};

type Tenant = { id: string; slug: string };

const original = { name: 'original', contentType: 'image/jpeg', size: 100 };
const thumb = { name: 'thumb', contentType: 'image/webp', size: 20 };

/** Falha com `UploadRejectedError` de status, código e mensagem exatos. */
const expectRejected = async (promise: Promise<unknown>, expected: typeof EXPIRED) => {
  const error = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(UploadRejectedError);
  expect(error).toMatchObject(expected);
};

describe('confirmação e liberação do envio', () => {
  let a: Tenant;
  let b: Tenant;

  beforeAll(async () => {
    await createUploadConsumerTables();
    a = await createTenant(db, 'attach-a');
    b = await createTenant(db, 'attach-b');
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

  const depsOf = (tenant: Tenant) => ({
    withTenant: <T>(fn: (tx: Transaction) => Promise<T>) => db.withTenant(tenant.id, fn),
    storage,
  });

  /** Envio `pending` de verdade: linha, URLs assinadas e PUT real das variantes em `send`. */
  const pendingUpload = async (
    tenant: Tenant,
    options: { declared?: (typeof original)[]; send?: string[]; purpose?: string } = {},
  ) => {
    const { declared = [original], send = declared.map(({ name }) => name), purpose = TEST_PURPOSE.name } = options;
    const row = await db.withTenant(tenant.id, (tx) =>
      createPendingUpload(tx, { tenantId: tenant.id, purpose, variants: declared }),
    );
    for (const { name, url, headers } of await signUploadVariants(storage, row)) {
      if (!send.includes(name)) continue;
      const size = declared.find((variant) => variant.name === name)!.size;
      const response = await fetch(url, { method: 'PUT', headers, body: Buffer.alloc(size, 'a') });
      expect(response.status).toBe(200);
    }
    return row;
  };

  const rowOf = async (tenant: Tenant, id: string) => {
    const [row] = await db.withTenant(tenant.id, (tx) => tx.select().from(storageUploads).where(eq(storageUploads.id, id)));
    return row!;
  };

  const expire = (tenant: Tenant, id: string) =>
    db.withTenant(tenant.id, (tx) =>
      tx
        .update(storageUploads)
        .set({ expiresAt: sql`now() - interval '1 minute'` })
        .where(eq(storageUploads.id, id)),
    );

  const insertOwner = async (tx: Transaction, tenant: Tenant) => {
    const { rows } = await tx.execute<{ id: string }>(
      sql`insert into test_upload_owners (tenant_id) values (${tenant.id}) returning id`,
    );
    return rows[0]!.id;
  };

  const insertConsumer = async (tx: Transaction, tenant: Tenant, ownerId: string, uploadId: string) => {
    const { rows } = await tx.execute<{ id: string }>(sql`
      insert into test_upload_consumers (tenant_id, owner_id, upload_id, label)
      values (${tenant.id}, ${ownerId}, ${uploadId}, 'foto') returning id`);
    return rows[0]!.id;
  };

  /** O save do módulo consumidor: confere fora da transação; adota e grava na mesma. */
  const save = async (tenant: Tenant, uploadId: string, ownerId?: string, purpose: UploadPurpose = TEST_PURPOSE) => {
    const verified = await verifyUpload(depsOf(tenant), uploadId, purpose);
    return db.withTenant(tenant.id, async (tx) => {
      const attached = await attachUpload(tx, verified);
      const owner = ownerId ?? (await insertOwner(tx, tenant));
      const consumerId = await insertConsumer(tx, tenant, owner, uploadId);
      return { attached, owner, consumerId, verified };
    });
  };

  describe('verifyUpload + attachUpload', () => {
    it('confirma o envio: attached, com o etag de cada variante enviada e a original devolvida', async () => {
      const upload = await pendingUpload(a, { declared: [original, thumb] });

      const { attached } = await save(a, upload.id);

      expect(attached).toEqual({ contentType: 'image/jpeg', size: 100 });
      const row = await rowOf(a, upload.id);
      expect(row.status).toBe('attached');
      expect(row.variants.map(({ name, etag }) => [name, typeof etag])).toEqual([
        ['original', 'string'],
        ['thumb', 'string'],
      ]);
      const { etags } = await verifyUpload(depsOf(a), upload.id, TEST_PURPOSE);
      expect(row.variants.map(({ etag }) => etag)).toEqual([etags.original, etags.thumb]);
    });

    it('opcional declarada e não enviada passa, com etag nulo', async () => {
      const upload = await pendingUpload(a, { declared: [original, thumb], send: ['original'] });

      await save(a, upload.id);

      const row = await rowOf(a, upload.id);
      expect(row.status).toBe('attached');
      expect(row.variants.map(({ name, etag }) => [name, etag === null])).toEqual([
        ['original', false],
        ['thumb', true],
      ]);
    });

    it('retry do mesmo envio já attached passa sem erro e não muda a linha', async () => {
      const upload = await pendingUpload(a);
      const first = await save(a, upload.id);
      const before = await rowOf(a, upload.id);

      const verified = await verifyUpload(depsOf(a), upload.id, TEST_PURPOSE);
      const again = await db.withTenant(a.id, (tx) => attachUpload(tx, verified));

      expect(again).toEqual(first.attached);
      expect(await rowOf(a, upload.id)).toEqual(before);
    });

    it('obrigatória não enviada é 422 de divergência, sem alterar a linha', async () => {
      const upload = await pendingUpload(a, { send: [] });
      const before = await rowOf(a, upload.id);

      await expectRejected(verifyUpload(depsOf(a), upload.id, TEST_PURPOSE), MISMATCH);

      expect(await rowOf(a, upload.id)).toEqual(before);
      expect(before.status).toBe('pending');
    });

    it('variante que a finalidade não declara é 422 de divergência', async () => {
      const upload = await pendingUpload(a, { declared: [original, { name: 'extra', contentType: 'image/jpeg', size: 10 }] });

      await expectRejected(verifyUpload(depsOf(a), upload.id, TEST_PURPOSE), MISMATCH);
      expect((await rowOf(a, upload.id)).status).toBe('pending');
    });

    it.each([
      { scenario: 'tipo', contentType: 'image/webp', size: 100 },
      { scenario: 'tamanho', contentType: 'image/jpeg', size: 101 },
    ])('$scenario divergente é 422 de divergência', async ({ contentType, size }) => {
      const upload = await pendingUpload(a, { send: [] });
      await s3.send(
        new PutObjectCommand({
          Bucket: env.R2_BUCKET,
          Key: storageKey(upload, 'original'),
          ContentType: contentType,
          Body: Buffer.alloc(size, 'a'),
        }),
      );

      await expectRejected(verifyUpload(depsOf(a), upload.id, TEST_PURPOSE), MISMATCH);
      expect((await rowOf(a, upload.id)).status).toBe('pending');
    });

    it('vencido é 422 de expirado e continua pending', async () => {
      const upload = await pendingUpload(a);
      await expire(a, upload.id);

      const verified = await verifyUpload(depsOf(a), upload.id, TEST_PURPOSE);
      await expectRejected(
        db.withTenant(a.id, (tx) => attachUpload(tx, verified)),
        EXPIRED,
      );

      expect((await rowOf(a, upload.id)).status).toBe('pending');
    });

    it('em deleting é 422 de expirado', async () => {
      const upload = await pendingUpload(a);
      const { consumerId } = await save(a, upload.id);
      await db.withTenant(a.id, (tx) => tx.execute(sql`delete from test_upload_consumers where id = ${consumerId}`));
      expect((await rowOf(a, upload.id)).status).toBe('deleting');

      await expectRejected(verifyUpload(depsOf(a), upload.id, TEST_PURPOSE), EXPIRED);
      await expectRejected(
        db.withTenant(a.id, (tx) =>
          attachUpload(tx, { uploadId: upload.id, purpose: 'test_photo', etags: { original: 'x' }, original }),
        ),
        EXPIRED,
      );
    });

    it('finalidade diferente é 422 de expirado, na conferência e sob o lock do attach', async () => {
      const upload = await pendingUpload(a);

      await expectRejected(verifyUpload(depsOf(a), upload.id, TEST_DOCUMENT_PURPOSE), EXPIRED);

      const verified = await verifyUpload(depsOf(a), upload.id, TEST_PURPOSE);
      await expectRejected(
        db.withTenant(a.id, (tx) => attachUpload(tx, { ...verified, purpose: TEST_DOCUMENT_PURPOSE.name })),
        EXPIRED,
      );
      expect((await rowOf(a, upload.id)).status).toBe('pending');
    });

    it('envio de outra empresa é 422 de expirado, sem revelar nada', async () => {
      const upload = await pendingUpload(b);
      const before = await rowOf(b, upload.id);

      await expectRejected(verifyUpload(depsOf(a), upload.id, TEST_PURPOSE), EXPIRED);
      const forged: VerifiedUpload = {
        uploadId: upload.id,
        purpose: TEST_PURPOSE.name,
        etags: { original: 'x' },
        original: { contentType: 'image/jpeg', size: 100 },
      };
      await expectRejected(
        db.withTenant(a.id, (tx) => attachUpload(tx, forged)),
        EXPIRED,
      );

      expect(await rowOf(b, upload.id)).toEqual(before);
    });
  });

  describe('R2 inalcançável', () => {
    /** Porta que acabou de ser liberada: ninguém escuta nela. */
    const closedPort = () =>
      new Promise<number>((resolve, reject) => {
        const server = net.createServer();
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
          const { port } = server.address() as net.AddressInfo;
          server.close(() => resolve(port));
        });
      });

    it('endpoint fechado é 503 no verifyUpload e nenhuma linha muda', async () => {
      const upload = await pendingUpload(a);
      const before = await rowOf(a, upload.id);
      const closed = createS3Client({ ...env, R2_ENDPOINT: `http://127.0.0.1:${await closedPort()}` });

      try {
        await expectRejected(
          verifyUpload({ ...depsOf(a), storage: { client: closed, bucket: env.R2_BUCKET } }, upload.id, TEST_PURPOSE),
          UNAVAILABLE,
        );
      } finally {
        closed.destroy();
      }

      expect(await rowOf(a, upload.id)).toEqual(before);
      // Controle: com o endpoint do Silo o mesmo envio confere; o 503 era do endpoint fechado.
      await expect(verifyUpload(depsOf(a), upload.id, TEST_PURPOSE)).resolves.toMatchObject({ uploadId: upload.id });
    });
  });

  describe('gatilho release_storage_upload', () => {
    /** Envio attached já adotado por uma linha consumidora. */
    const adopted = async (tenant: Tenant = a, ownerId?: string) => {
      const upload = await pendingUpload(tenant);
      const saved = await save(tenant, upload.id, ownerId);
      return { uploadId: upload.id, ...saved };
    };

    /** Lê o envio no mesmo `tx`, antes do commit: prova que a liberação é da transação. */
    const inTx = (tx: Transaction, id: string) =>
      tx
        .select()
        .from(storageUploads)
        .where(eq(storageUploads.id, id))
        .then(([row]) => row!);

    it('DELETE da linha consumidora passa o envio a deleting, com next_attempt_at = now(), na mesma transação', async () => {
      const { uploadId, consumerId } = await adopted();

      await db.withTenant(a.id, async (tx) => {
        await tx.execute(sql`delete from test_upload_consumers where id = ${consumerId}`);
        const row = await inTx(tx, uploadId);
        // Igualdade feita no banco: `now()` é o instante da transação, com microssegundos.
        const { rows } = await tx.execute<{ same: boolean }>(
          sql`select next_attempt_at = now() as same from storage_uploads where id = ${uploadId}`,
        );
        expect(row.status).toBe('deleting');
        expect(rows[0]!.same).toBe(true);
      });
    });

    it('DELETE em CASCADE pela tabela-mãe libera todos os envios das linhas', async () => {
      const first = await adopted();
      const second = await adopted(a, first.owner);

      await db.withTenant(a.id, async (tx) => {
        await tx.execute(sql`delete from test_upload_owners where id = ${first.owner}`);
        expect((await inTx(tx, first.uploadId)).status).toBe('deleting');
        expect((await inTx(tx, second.uploadId)).status).toBe('deleting');
      });
    });

    it('troca do upload_id: antigo deleting, novo attached', async () => {
      const old = await adopted();
      const next = await pendingUpload(a);

      const verified = await verifyUpload(depsOf(a), next.id, TEST_PURPOSE);
      await db.withTenant(a.id, async (tx) => {
        await attachUpload(tx, verified);
        await tx.execute(sql`update test_upload_consumers set upload_id = ${next.id} where id = ${old.consumerId}`);
        expect((await inTx(tx, old.uploadId)).status).toBe('deleting');
        expect((await inTx(tx, next.id)).status).toBe('attached');
      });

      expect((await rowOf(a, old.uploadId)).status).toBe('deleting');
      expect((await rowOf(a, next.id)).status).toBe('attached');
    });

    it.each([
      { scenario: 'UPDATE de outra coluna', set: sql`label = 'outro'` },
      { scenario: 'UPDATE com o mesmo upload_id', set: sql`upload_id = upload_id` },
    ])('$scenario não mexe no envio', async ({ set }) => {
      const { uploadId, consumerId } = await adopted();
      const before = await rowOf(a, uploadId);

      await db.withTenant(a.id, (tx) => tx.execute(sql`update test_upload_consumers set ${set} where id = ${consumerId}`));

      const after = await rowOf(a, uploadId);
      expect(after).toEqual(before);
      expect(after).toMatchObject({ status: 'attached', nextAttemptAt: null });
    });

    it('rollback da transação desfaz a liberação', async () => {
      const { uploadId, consumerId } = await adopted();

      await expect(
        db.withTenant(a.id, async (tx) => {
          await tx.execute(sql`delete from test_upload_consumers where id = ${consumerId}`);
          expect((await inTx(tx, uploadId)).status).toBe('deleting');
          throw new Error('desfaz');
        }),
      ).rejects.toThrow('desfaz');

      expect(await rowOf(a, uploadId)).toMatchObject({ status: 'attached', nextAttemptAt: null });
    });

    it('DELETE do envio referenciado é recusado (RESTRICT)', async () => {
      const { uploadId } = await adopted();

      await expect(
        db.withTenant(a.id, (tx) => tx.delete(storageUploads).where(eq(storageUploads.id, uploadId))),
      ).rejects.toMatchObject({ cause: { code: '23001' } });
    });
  });
});
