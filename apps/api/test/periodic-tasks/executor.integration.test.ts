// Executor contra o Postgres real: lista as empresas (inclusive bloqueadas) e
// dá a cada uma o contexto de tenant, como `crm_app`. Sem timers: `runOnce`.
import { createDatabase, createPool, storageUploads } from '@crm/db';
import { loadApiEnv } from '@crm/shared/env';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createPeriodicExecutor, listTenants, type PeriodicTask } from '../../src/periodic-tasks/executor.js';
import { createStorageCleanupTask } from '../../src/storage/cleanup.js';
import { createS3Client } from '../../src/storage/s3-client.js';
import { createPendingUpload } from '../../src/storage/service.js';
import { createTenant } from '../support/fixtures.js';

const pool = createPool(loadApiEnv().DATABASE_URL);
const db = createDatabase(pool);

describe('executor de tarefas periódicas (banco real)', () => {
  let a: { id: string; slug: string };
  let b: { id: string; slug: string };
  let blocked: { id: string; slug: string };

  beforeAll(async () => {
    a = await createTenant(db, 'exec-a');
    b = await createTenant(db, 'exec-b');
    blocked = await createTenant(db, 'exec-blocked', { blocked: true });
  });
  afterAll(() => pool.end());

  const mine = new Set<string>();
  const seen: Record<string, { tenantSetting: string; role: string }> = {};

  const recorder = (failFor?: string): PeriodicTask => ({
    name: 'registra',
    intervalMs: 60_000,
    runForTenant: async ({ tenant, withTenant }) => {
      if (!mine.has(tenant.id)) return; // o banco de teste tem empresas de outros arquivos
      const { rows } = await withTenant((tx) =>
        tx.execute<{ tenant_setting: string; role: string }>(
          sql`select current_setting('app.tenant_id') as tenant_setting, current_user as role`,
        ),
      );
      seen[tenant.id] = { tenantSetting: rows[0]!.tenant_setting, role: rows[0]!.role };
      if (tenant.id === failFor) throw new Error('falha forçada');
    },
  });

  const executorFor = (task: PeriodicTask, logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }) => ({
    logger,
    executor: createPeriodicExecutor({
      tasks: [task],
      listTenants: () => listTenants(db),
      withTenant: (tenantId, fn) => db.withTenant(tenantId, fn),
      logger,
    }),
  });

  it('visita todas as empresas, inclusive a bloqueada, cada uma no seu contexto e como crm_app', async () => {
    [a, b, blocked].forEach(({ id }) => mine.add(id));
    await executorFor(recorder()).executor.runOnce('registra');
    for (const tenant of [a, b, blocked]) {
      expect(seen[tenant.id]).toEqual({ tenantSetting: tenant.id, role: 'crm_app' });
    }
  });

  it('falha forçada numa empresa é logada e não impede a outra', async () => {
    for (const key of Object.keys(seen)) delete seen[key];
    const { executor, logger } = executorFor(recorder(a.id));
    await executor.runOnce('registra');
    expect(Object.keys(seen).sort()).toEqual([a.id, b.id, blocked.id].sort());
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error.mock.calls[0]![0]).toContain(a.slug);
  });

  it('runOnce com a tarefa storage-cleanup real limpa as empresas, inclusive a bloqueada', async () => {
    const storage = { client: createS3Client(loadApiEnv()), bucket: loadApiEnv().R2_BUCKET };
    const task = createStorageCleanupTask({ storage, logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } });
    const expired = async (tenant: { id: string }) =>
      db.withTenant(tenant.id, async (tx) => {
        const row = await createPendingUpload(tx, {
          tenantId: tenant.id,
          purpose: 'test_photo',
          variants: [{ name: 'original', contentType: 'image/jpeg', size: 10 }],
        });
        await tx
          .update(storageUploads)
          .set({ expiresAt: sql`now() - interval '1 minute'` })
          .where(eq(storageUploads.id, row.id));
        return row.id;
      });
    const ids = [await expired(a), await expired(blocked)];

    const executor = createPeriodicExecutor({
      tasks: [task],
      listTenants: () => listTenants(db),
      withTenant: (tenantId, fn) => db.withTenant(tenantId, fn),
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });
    await executor.runOnce('storage-cleanup');
    storage.client.destroy();

    for (const [tenant, id] of [
      [a, ids[0]!],
      [blocked, ids[1]!],
    ] as const) {
      const rows = await db.withTenant(tenant.id, (tx) => tx.select().from(storageUploads).where(eq(storageUploads.id, id)));
      expect(rows).toEqual([]);
    }
  });
});
