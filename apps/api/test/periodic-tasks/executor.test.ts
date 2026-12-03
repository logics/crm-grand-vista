import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPeriodicExecutor, type PeriodicTask } from '../../src/periodic-tasks/executor.js';

const TENANTS = [
  { id: 'a', slug: 'a' },
  { id: 'b', slug: 'b' },
];

/** O executor só lê a lista de empresas e abre a transação da empresa; estas tarefas não tocam no banco. */
const deps = (tenants = TENANTS) => ({
  listTenants: () => Promise.resolve(tenants),
  withTenant: () => Promise.reject(new Error('sem banco neste teste')),
});

const logger = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });

const task = (overrides: Partial<PeriodicTask> = {}): PeriodicTask => ({
  name: 't',
  intervalMs: 1000,
  runForTenant: vi.fn(() => Promise.resolve()),
  ...overrides,
});

describe('executor de tarefas periódicas', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('runOnce chama runForTenant de cada empresa, em série', async () => {
    const order: string[] = [];
    const t = task({
      runForTenant: async ({ tenant }) => {
        order.push(`${tenant.id}:ini`);
        await Promise.resolve();
        order.push(`${tenant.id}:fim`);
      },
    });
    await createPeriodicExecutor({ ...deps(), tasks: [t], logger: logger() }).runOnce('t');
    expect(order).toEqual(['a:ini', 'a:fim', 'b:ini', 'b:fim']);
  });

  it('falha numa empresa é logada e não interrompe as outras', async () => {
    const log = logger();
    const seen: string[] = [];
    const t = task({
      runForTenant: async ({ tenant }) => {
        seen.push(tenant.id);
        if (tenant.id === 'a') throw new Error('estourou');
      },
    });
    await createPeriodicExecutor({ ...deps(), tasks: [t], logger: log }).runOnce('t');
    expect(seen).toEqual(['a', 'b']);
    expect(log.error).toHaveBeenCalledTimes(1);
  });

  it('uma rodada por vez por tarefa: runOnce durante a rodada devolve a mesma', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const runForTenant = vi.fn(() => gate);
    const executor = createPeriodicExecutor({ ...deps([TENANTS[0]!]), tasks: [task({ runForTenant })], logger: logger() });
    const first = executor.runOnce('t');
    const second = executor.runOnce('t');
    release();
    await Promise.all([first, second]);
    expect(runForTenant).toHaveBeenCalledTimes(1);
  });

  it('recusa tarefa desconhecida', async () => {
    await expect(createPeriodicExecutor({ ...deps(), tasks: [], logger: logger() }).runOnce('x')).rejects.toThrow(/x/);
  });

  it('recusa dois registros com o mesmo nome', () => {
    expect(() => createPeriodicExecutor({ ...deps(), tasks: [task(), task()], logger: logger() })).toThrow(/t/);
  });

  it('start não roda na hora: a primeira rodada vem após intervalMs, e as seguintes não se sobrepõem', async () => {
    const runForTenant = vi.fn(() => Promise.resolve());
    const executor = createPeriodicExecutor({ ...deps([TENANTS[0]!]), tasks: [task({ runForTenant })], logger: logger() });
    executor.start();
    expect(runForTenant).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(runForTenant).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(runForTenant).toHaveBeenCalledTimes(2);
    await executor.stop();
  });

  it('stop espera a rodada em curso e não agenda outra', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const runForTenant = vi.fn(() => gate);
    const executor = createPeriodicExecutor({ ...deps([TENANTS[0]!]), tasks: [task({ runForTenant })], logger: logger() });
    executor.start();
    await vi.advanceTimersByTimeAsync(1000);
    let stopped = false;
    const stopping = executor.stop().then(() => (stopped = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(stopped).toBe(false);
    release();
    await stopping;
    await vi.advanceTimersByTimeAsync(5000);
    expect(runForTenant).toHaveBeenCalledTimes(1);
  });
});
