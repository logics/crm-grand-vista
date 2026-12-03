// Executor contra o Postgres real: lista as empresas (inclusive bloqueadas) e
// dá a cada uma o contexto de tenant, como `crm_app`. Sem timers: `runOnce`.
import { createDatabase, createPool } from '@crm/db';
import { loadApiEnv } from '@crm/shared/env';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createPeriodicExecutor, listTenants, type PeriodicTask } from '../../src/periodic-tasks/executor.js';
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

  const executorFor = (task: PeriodicTask, logger = { info: vi.fn(), error: vi.fn() }) => ({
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
});
