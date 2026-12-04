// Limpeza do storage (#208) de ponta a ponta: Postgres real, Silo real e o
// executor chamado por `runForTenant`/`runOnce`, sem timers. O único dublê é o
// do `DeleteObjects` com falha parcial (middleware do cliente real).
import { createDatabase, createPool, storageUploads, type Transaction } from '@crm/db';
import {
  DeleteObjectsCommand,
  type DeleteObjectsCommandOutput,
  ListObjectsV2Command,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { loadApiEnv } from '@crm/shared/env';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { TenantTaskContext } from '../../src/periodic-tasks/executor.js';
import { attachUpload, UploadRejectedError, verifyUpload } from '../../src/storage/attach.js';
import { createStorageCleanupTask } from '../../src/storage/cleanup.js';
import { createS3Client } from '../../src/storage/s3-client.js';
import { createPendingUpload, storageKey } from '../../src/storage/service.js';
import { createTenant } from '../support/fixtures.js';
import { TEST_PURPOSE } from '../support/upload-purposes.js';

const env = loadApiEnv();
const pool = createPool(env.DATABASE_URL);
const db = createDatabase(pool);
const s3 = createS3Client(env);
const storage = { client: s3, bucket: env.R2_BUCKET };

/** Dublê do R2 só onde pedido: conta `DeleteObjects` por chamada e, se mandado, responde 200 com `Errors`. */
const deletes = { calls: 0, failNext: 0, ignoreNext: 0 };
s3.middlewareStack.add(
  (next, context) =>
    async (args): Promise<Awaited<ReturnType<typeof next>>> => {
      if (context.commandName !== 'DeleteObjectsCommand') return next(args);
      deletes.calls += 1;
      if (deletes.ignoreNext > 0) {
        // 200 sem `Errors` e sem apagar nada: só a nova listagem denuncia.
        deletes.ignoreNext -= 1;
        const output: DeleteObjectsCommandOutput = { $metadata: {}, Deleted: [] };
        return { output, response: undefined };
      }
      if (deletes.failNext > 0) {
        deletes.failNext -= 1;
        const output: DeleteObjectsCommandOutput = {
          $metadata: {},
          Deleted: [],
          Errors: [{ Key: 'qualquer', Code: 'InternalError', Message: 'falha parcial simulada' }],
        };
        return { output, response: undefined };
      }
      return next(args);
    },
  { step: 'initialize' as const, name: 'deleteObjectsDouble' },
);

type Tenant = { id: string; slug: string };

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const task = createStorageCleanupTask({ storage, logger });
const ctxOf = (tenant: Tenant): TenantTaskContext => ({
  tenant,
  withTenant: <T>(fn: (tx: Transaction) => Promise<T>) => db.withTenant(tenant.id, fn),
});
const run = (tenant: Tenant) => task.runForTenant(ctxOf(tenant));

const variant = (name: string) => ({ name, contentType: 'image/jpeg', size: 10 });

describe('limpeza do storage', () => {
  let a: Tenant;
  let b: Tenant;
  let blocked: Tenant;

  beforeAll(async () => {
    a = await createTenant(db, 'cleanup-a');
    b = await createTenant(db, 'cleanup-b');
    blocked = await createTenant(db, 'cleanup-blocked', { blocked: true });
  });

  afterAll(async () => {
    for (const tenant of [a, b, blocked]) {
      const { Contents = [] } = await s3.send(new ListObjectsV2Command({ Bucket: env.R2_BUCKET, Prefix: `${tenant.id}/` }));
      if (Contents.length > 0) {
        await s3.send(
          new DeleteObjectsCommand({ Bucket: env.R2_BUCKET, Delete: { Objects: Contents.map(({ Key }) => ({ Key })) } }),
        );
      }
    }
    s3.destroy();
    await pool.end();
  });

  interface MakeOptions {
    status?: 'pending' | 'attached' | 'deleting';
    declared?: string[];
    /** Objetos que existem no bucket (pode ter menos que o declarado, ou o que ninguém declarou). */
    objects?: string[];
    /** `pending` com prazo vencido. */
    expired?: boolean;
    attempts?: number;
    /** SQL do `next_attempt_at`; sem isso, nulo. */
    nextAttemptAt?: ReturnType<typeof sql>;
  }

  /** Linha em qualquer estado, com os objetos no Silo de verdade. */
  const make = async (tenant: Tenant, options: MakeOptions = {}) => {
    const { status = 'deleting', declared = ['original', 'thumb'], objects = declared, expired = false, attempts = 0 } = options;
    const row = await db.withTenant(tenant.id, async (tx) => {
      const created = await createPendingUpload(tx, {
        tenantId: tenant.id,
        purpose: TEST_PURPOSE.name,
        variants: declared.map(variant),
      });
      await tx
        .update(storageUploads)
        .set({
          status,
          attempts,
          nextAttemptAt: options.nextAttemptAt ?? null,
          ...(expired ? { expiresAt: sql`now() - interval '1 minute'` } : {}),
        })
        .where(eq(storageUploads.id, created.id));
      return created;
    });
    for (const name of objects) {
      await s3.send(
        new PutObjectCommand({
          Bucket: env.R2_BUCKET,
          Key: storageKey(row, name),
          Body: Buffer.alloc(10, 'a'),
          ContentType: 'image/jpeg',
        }),
      );
    }
    return row;
  };

  const rowOf = async (tenant: Tenant, id: string) => {
    const [row] = await db.withTenant(tenant.id, (tx) => tx.select().from(storageUploads).where(eq(storageUploads.id, id)));
    return row;
  };

  const keysOf = async (row: { tenantId: string; purpose: string; id: string }) => {
    const { Contents = [] } = await s3.send(new ListObjectsV2Command({ Bucket: env.R2_BUCKET, Prefix: storageKey(row, '') }));
    return Contents.map(({ Key }) => Key!.slice(storageKey(row, '').length)).sort();
  };

  describe('o que apaga e o que fica', () => {
    it('deleting apaga todas as variantes e a linha', async () => {
      const row = await make(a, { declared: ['original', 'thumb'] });
      await run(a);
      expect(await keysOf(row)).toEqual([]);
      expect(await rowOf(a, row.id)).toBeUndefined();
    });

    it('envio pela metade (só original de três) apaga o que existe', async () => {
      const row = await make(a, { declared: ['original', 'thumb', 'extra'], objects: ['original'] });
      await run(a);
      expect(await keysOf(row)).toEqual([]);
      expect(await rowOf(a, row.id)).toBeUndefined();
    });

    it('objeto que ninguém declarou sob o prefixo também some', async () => {
      const row = await make(a, { declared: ['original'], objects: ['original', 'surpresa'] });
      await run(a);
      expect(await keysOf(row)).toEqual([]);
      expect(await rowOf(a, row.id)).toBeUndefined();
    });

    it('deleting sem nenhum objeto (nunca chegou ao bucket) só apaga a linha', async () => {
      const row = await make(a, { objects: [] });
      await run(a);
      expect(await rowOf(a, row.id)).toBeUndefined();
    });

    it('pending vencido é reivindicado e apagado; pending no prazo e attached ficam intocados', async () => {
      const abandoned = await make(a, { status: 'pending', expired: true });
      const fresh = await make(a, { status: 'pending' });
      const attached = await make(a, { status: 'attached' });

      await run(a);

      expect(await rowOf(a, abandoned.id)).toBeUndefined();
      expect(await keysOf(abandoned)).toEqual([]);
      for (const kept of [fresh, attached]) {
        expect((await rowOf(a, kept.id))?.status).toBe(kept === fresh ? 'pending' : 'attached');
        expect(await keysOf(kept)).toEqual(['original', 'thumb']);
      }
    });

    it('deleting com aluguel no futuro espera; vencido, é apagado', async () => {
      const leased = await make(a, { nextAttemptAt: sql`now() + interval '1 hour'` });
      const due = await make(a, { nextAttemptAt: sql`now() - interval '1 second'` });
      await run(a);
      expect(await rowOf(a, leased.id)).toBeDefined();
      expect(await keysOf(leased)).toEqual(['original', 'thumb']);
      expect(await rowOf(a, due.id)).toBeUndefined();
    });
  });

  describe('falha e nova tentativa', () => {
    it('DeleteObjects com falha parcial mantém a linha em backoff; a rodada seguinte conclui', async () => {
      const row = await make(a);
      deletes.failNext = 1;

      await run(a);

      const failed = (await rowOf(a, row.id))!;
      expect(failed.status).toBe('deleting');
      expect(failed.attempts).toBe(1);
      expect(failed.lastError).toContain('InternalError');
      const [{ minutes }] = (
        await db.withTenant(a.id, (tx) =>
          tx.execute<{ minutes: number }>(
            sql`select extract(epoch from (next_attempt_at - now())) / 60 as minutes from storage_uploads where id = ${row.id}`,
          ),
        )
      ).rows as [{ minutes: number }];
      expect(Number(minutes)).toBeGreaterThan(0.5);
      expect(Number(minutes)).toBeLessThanOrEqual(1.01);
      // Em backoff, a rodada imediata não a pega.
      const before = deletes.calls;
      await run(a);
      expect(deletes.calls).toBe(before);

      await db.withTenant(a.id, (tx) =>
        tx
          .update(storageUploads)
          .set({ nextAttemptAt: sql`now() - interval '1 second'` })
          .where(eq(storageUploads.id, row.id)),
      );
      await run(a);
      expect(deletes.calls).toBe(before + 1);
      expect(await keysOf(row)).toEqual([]);
      expect(await rowOf(a, row.id)).toBeUndefined();
    });

    it('DeleteObjects que responde 200 sem apagar não limpa a linha: a nova listagem decide', async () => {
      const row = await make(a);
      deletes.ignoreNext = 1;
      await run(a);
      const kept = (await rowOf(a, row.id))!;
      expect(kept.attempts).toBe(1);
      expect(kept.lastError).toContain('Restaram objetos');
      expect(await keysOf(row)).toEqual(['original', 'thumb']);
      await db.withTenant(a.id, (tx) =>
        tx
          .update(storageUploads)
          .set({ nextAttemptAt: sql`now() - interval '1 second'` })
          .where(eq(storageUploads.id, row.id)),
      );
      await run(a);
      expect(await rowOf(a, row.id)).toBeUndefined();
    });

    it('o backoff tem teto de 6 h e não estoura com tentativas demais', async () => {
      const row = await make(a, { attempts: 100 });
      deletes.failNext = 1;
      await run(a);
      const rows = (
        await db.withTenant(a.id, (tx) =>
          tx.execute<{ hours: number; attempts: number }>(
            sql`select extract(epoch from (next_attempt_at - now())) / 3600 as hours, attempts from storage_uploads where id = ${row.id}`,
          ),
        )
      ).rows;
      expect(Number(rows[0]!.hours)).toBeGreaterThan(5.9);
      expect(Number(rows[0]!.hours)).toBeLessThanOrEqual(6.01);
      expect(rows[0]!.attempts).toBe(101);
      await db.withTenant(a.id, (tx) => tx.delete(storageUploads).where(eq(storageUploads.id, row.id)));
    });

    it('falha com attempts ≥ 10 loga em nível de erro; abaixo disso, só aviso', async () => {
      const low = await make(a, { attempts: 2 });
      deletes.failNext = 1;
      logger.error.mockClear();
      logger.warn.mockClear();
      await run(a);
      expect(logger.error).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledTimes(1);

      const high = await make(a, { attempts: 9 });
      deletes.failNext = 1;
      await run(a);
      expect(logger.error).toHaveBeenCalledTimes(1);
      for (const row of [low, high]) {
        await db.withTenant(a.id, (tx) => tx.delete(storageUploads).where(eq(storageUploads.id, row.id)));
      }
    });
  });

  describe('concorrência', () => {
    it('linha travada por outra transação é pulada (SKIP LOCKED); as demais são apagadas', async () => {
      const locked = await make(a);
      const free = await make(a);
      let release!: () => void;
      const hold = new Promise<void>((resolve) => (release = resolve));
      let held!: () => void;
      const ready = new Promise<void>((resolve) => (held = resolve));

      const holder = db.withTenant(a.id, async (tx) => {
        await tx.select().from(storageUploads).where(eq(storageUploads.id, locked.id)).for('update');
        held();
        await hold;
      });
      await ready;
      try {
        await run(a);
      } finally {
        release();
        await holder;
      }

      expect(await rowOf(a, free.id)).toBeUndefined();
      expect((await rowOf(a, locked.id))?.attempts).toBe(0);
      expect(await keysOf(locked)).toEqual(['original', 'thumb']);

      await run(a);
      expect(await rowOf(a, locked.id)).toBeUndefined();
    });

    it('duas rodadas ao mesmo tempo apagam cada linha uma vez só', async () => {
      const rows = await Promise.all([make(a), make(a), make(a), make(a)]);
      const before = deletes.calls;
      await Promise.all([run(a), run(a)]);
      for (const row of rows) {
        expect(await rowOf(a, row.id)).toBeUndefined();
        expect(await keysOf(row)).toEqual([]);
      }
      expect(deletes.calls - before).toBe(rows.length);
    });

    it('attach que travou a linha primeiro vence a limpeza no limite do prazo', async () => {
      const row = await make(a, { status: 'pending', declared: ['original'] });
      const verified = await verifyUpload({ withTenant: (fn) => db.withTenant(a.id, fn), storage }, row.id, {
        ...TEST_PURPOSE,
      });

      await db.withTenant(a.id, async (tx) => {
        // `now()` da transação do attach já está fixado (set_config): o prazo vence
        // logo depois, por outra conexão, e a limpeza o enxerga vencido.
        await db.withTenant(a.id, (other) =>
          other
            .update(storageUploads)
            .set({ expiresAt: sql`clock_timestamp()` })
            .where(eq(storageUploads.id, row.id)),
        );
        await attachUpload(tx, verified);
        await run(a); // a linha está travada pelo attach: é pulada
      });

      expect((await rowOf(a, row.id))?.status).toBe('attached');
      expect(await keysOf(row)).toEqual(['original']);
      await run(a);
      expect((await rowOf(a, row.id))?.status).toBe('attached');
      expect(await keysOf(row)).toEqual(['original']);
    });

    it('limpeza que reivindicou primeiro (ainda sem commit) faz o attach esperar e responder upload_expired', async () => {
      const row = await make(a, { status: 'pending', declared: ['original'] });
      const verified = await verifyUpload({ withTenant: (fn) => db.withTenant(a.id, fn), storage }, row.id, TEST_PURPOSE);

      // A transação 1 da limpeza só devolve depois do portão: a reivindicação fica travada, sem commit.
      let claimed!: () => void;
      const claimedSignal = new Promise<void>((resolve) => (claimed = resolve));
      let open!: () => void;
      const gate = new Promise<void>((resolve) => (open = resolve));
      let first = true;
      const gated: TenantTaskContext = {
        tenant: a,
        withTenant: <T>(fn: (tx: Transaction) => Promise<T>) => {
          if (!first) return db.withTenant(a.id, fn);
          first = false;
          return db.withTenant(a.id, async (tx) => {
            const result = await fn(tx);
            claimed();
            await gate;
            return result;
          });
        },
      };
      const blockedLocks = () =>
        db.withTenant(a.id, async (tx) => {
          const { rows } = await tx.execute<{ n: number }>(sql`select count(*)::int as n from pg_locks where not granted`);
          return rows[0]!.n;
        });

      deletes.failNext = 1; // a linha termina `deleting`, para provar o estado
      let running!: Promise<void>;
      const error = await db.withTenant(a.id, async (tx) => {
        // O `now()` desta transação já está fixado: o prazo vence logo depois, por outra conexão.
        await db.withTenant(a.id, (other) =>
          other
            .update(storageUploads)
            .set({ expiresAt: sql`clock_timestamp()` })
            .where(eq(storageUploads.id, row.id)),
        );
        running = task.runForTenant(gated);
        await claimedSignal;
        const attaching = attachUpload(tx, verified).then(
          () => undefined,
          (reason: unknown) => reason,
        );
        // Sem o attach de fato esperando o lock, o teste seria sequencial sem aviso.
        for (let tries = 0; (await blockedLocks()) === 0; tries += 1) {
          if (tries > 250) throw new Error('O attach não ficou esperando o lock da reivindicação.');
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        open();
        // O attach segura o lock da linha até o fim desta transação: a limpeza só termina depois.
        return attaching;
      });

      await running;
      expect(error).toBeInstanceOf(UploadRejectedError);
      expect(error).toMatchObject({ status: 422, code: 'upload_expired' });
      expect((await rowOf(a, row.id))?.status).toBe('deleting');
      await db.withTenant(a.id, (tx) =>
        tx
          .update(storageUploads)
          .set({ nextAttemptAt: sql`now() - interval '1 second'` })
          .where(eq(storageUploads.id, row.id)),
      );
      await run(a);
      expect(await rowOf(a, row.id)).toBeUndefined();
      expect(await keysOf(row)).toEqual([]);
    });
  });

  describe('empresas', () => {
    it('empresa bloqueada também é limpa', async () => {
      const row = await make(blocked);
      await run(blocked);
      expect(await rowOf(blocked, row.id)).toBeUndefined();
      expect(await keysOf(row)).toEqual([]);
    });

    it('uma empresa não enxerga nem apaga as linhas da outra', async () => {
      const mine = await make(a);
      const theirs = await make(b);
      await run(a);
      expect(await rowOf(a, mine.id)).toBeUndefined();
      expect(await rowOf(b, theirs.id)).toBeDefined();
      expect(await keysOf(theirs)).toEqual(['original', 'thumb']);
      await run(b);
      expect(await rowOf(b, theirs.id)).toBeUndefined();
    });
  });
});
