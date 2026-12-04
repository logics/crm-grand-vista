// Executor genérico de tarefas periódicas (spec fase-1-r2, ADR 0006). A tarefa
// declara `runForTenant`; o executor percorre as empresas e dá a cada uma o seu
// contexto. Só o ponto de entrada do processo o inicia (`index.ts`), nunca o
// `createApp`: os testes de integração chamam `runOnce` e não têm timers.
// Sem advisory lock: a segurança entre instâncias é da tarefa (SKIP LOCKED e aluguel).
import { tenants, type Database, type Transaction } from '@crm/db';

export interface TenantRef {
  id: string;
  slug: string;
}

export interface TenantTaskContext {
  tenant: TenantRef;
  /** `withTenant()` já preso à empresa da rodada: a tarefa não escolhe a empresa. */
  withTenant: <T>(fn: (tx: Transaction) => Promise<T>) => Promise<T>;
}

export interface PeriodicTask {
  name: string;
  intervalMs: number;
  runForTenant(context: TenantTaskContext): Promise<void>;
}

export interface TaskLogger {
  info(message: string, extra?: object): void;
  warn(message: string, extra?: object): void;
  error(message: string, extra?: object): void;
}

/**
 * Todas as empresas, **inclusive bloqueadas**: a exclusão de arquivo é
 * obrigação, e bloqueio não a suspende. `tenants` fica fora do RLS.
 * Motivo `task` (tarefa periódica do processo: sem usuário e sem empresa aplicada).
 */
export const listTenants = (db: Database): Promise<TenantRef[]> =>
  db.semTenant({ reason: 'task' }, (tx) => tx.select({ id: tenants.id, slug: tenants.slug }).from(tenants));

export interface PeriodicExecutorDeps {
  tasks: readonly PeriodicTask[];
  listTenants: () => Promise<TenantRef[]>;
  withTenant: <T>(tenantId: string, fn: (tx: Transaction) => Promise<T>) => Promise<T>;
  logger?: TaskLogger;
}

export interface PeriodicExecutor {
  /** Agenda cada tarefa: a primeira rodada vem após `intervalMs`, e a seguinte só depois do fim da anterior. */
  start(): void;
  /** Cancela o agendamento e espera a rodada em curso. */
  stop(): Promise<void>;
  /** Uma rodada da tarefa, sem timers. Com rodada em curso, devolve a dela. */
  runOnce(name: string): Promise<void>;
}

export function createPeriodicExecutor(deps: PeriodicExecutorDeps): PeriodicExecutor {
  const logger = deps.logger ?? console;
  const byName = new Map<string, PeriodicTask>();
  for (const task of deps.tasks) {
    if (byName.has(task.name)) throw new Error(`Tarefa periódica repetida: "${task.name}".`);
    byName.set(task.name, task);
  }
  const inFlight = new Map<string, Promise<void>>();
  const timers = new Map<string, NodeJS.Timeout>();
  let stopped = false;

  async function round(task: PeriodicTask): Promise<void> {
    let companies: TenantRef[];
    try {
      companies = await deps.listTenants();
    } catch (error) {
      logger.error(`Tarefa "${task.name}": não foi possível listar as empresas.`, { error });
      return;
    }
    for (const tenant of companies) {
      try {
        await task.runForTenant({ tenant, withTenant: (fn) => deps.withTenant(tenant.id, fn) });
      } catch (error) {
        logger.error(`Tarefa "${task.name}" falhou na empresa ${tenant.slug}.`, { tenantId: tenant.id, error });
      }
    }
  }

  function runOnce(name: string): Promise<void> {
    const task = byName.get(name);
    if (!task) return Promise.reject(new Error(`Tarefa periódica desconhecida: "${name}".`));
    const running = inFlight.get(name);
    if (running) return running;
    const current = round(task).finally(() => inFlight.delete(name));
    inFlight.set(name, current);
    return current;
  }

  function schedule(task: PeriodicTask): void {
    timers.set(
      task.name,
      setTimeout(() => {
        void runOnce(task.name).finally(() => {
          if (!stopped) schedule(task);
        });
      }, task.intervalMs),
    );
  }

  return {
    start() {
      stopped = false;
      for (const task of byName.values()) schedule(task);
      logger.info(`Executor de tarefas iniciado: ${[...byName.keys()].join(', ') || 'nenhuma tarefa'}.`);
    },
    async stop() {
      stopped = true;
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
      await Promise.all(inFlight.values());
      logger.info('Executor de tarefas encerrado.');
    },
    runOnce,
  };
}
