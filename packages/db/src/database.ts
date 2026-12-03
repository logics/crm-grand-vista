// Único caminho pelo qual a aplicação fala com o banco. O Drizzle não é
// exportado: toda consulta acontece dentro de `withTenant()` ou, nos quatro casos
// nominais, de `semTenant()`.
import { sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import type pg from 'pg';
import * as schema from './schema/index.js';
import { TENANT_SETTING } from './schema/tenant-scope.js';

type Orm = NodePgDatabase<typeof schema>;

/** Transação aberta pelo wrapper, já com o contexto da empresa aplicado. */
export type Transaction = Parameters<Parameters<Orm['transaction']>[0]>[0];

/**
 * Os quatro casos legítimos de falar com o banco fora de `withTenant()`. No
 * caminho do super admin a empresa inspecionada é obrigatória — nunca um
 * curinga —, para que ele veja uma empresa por vez como qualquer usuário. No do
 * CLI ela é opcional: o provisionamento escreve os dados de uma empresa na mesma
 * transação que a cria, antes de haver vínculo que a valide. O `task` é a tarefa
 * periódica do processo (sem usuário): como o `login`, não aplica empresa
 * nenhuma — a tarefa lê o que está fora do RLS e entra em cada empresa por
 * `withTenant()`.
 */
export type SemTenantContext =
  | { reason: 'login' }
  | { reason: 'cli'; tenantId?: string }
  | { reason: 'task' }
  | { reason: 'super_admin'; tenantId: string };

export interface Database {
  /** Executa `fn` numa transação com a empresa ativa aplicada. Estoura erro sem empresa. */
  withTenant<T>(tenantId: string, fn: (tx: Transaction) => Promise<T>): Promise<T>;
  /**
   * Escape hatch nominal: transação sem empresa validada por vínculo. Não crie
   * alias nem wrapper em volta — o nome é o que a torna auditável por busca.
   */
  semTenant<T>(context: SemTenantContext, fn: (tx: Transaction) => Promise<T>): Promise<T>;
  /** Confirma que o banco atende, sem tocar em tabela nenhuma. Para o endpoint de saúde. */
  ping(): Promise<void>;
}

/** Consulta de negócio sem empresa definida é bug de isolamento, não caso de uso. */
export class MissingTenantError extends Error {
  constructor() {
    super('Empresa ativa ausente ou inválida: a transação exige o id (uuid) de uma empresa.');
    this.name = 'MissingTenantError';
  }
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertTenantId(tenantId: unknown): asserts tenantId is string {
  if (typeof tenantId !== 'string' || !UUID_PATTERN.test(tenantId)) throw new MissingTenantError();
}

export function createDatabase(pool: pg.Pool): Database {
  const orm = drizzle(pool, { schema });

  const transaction = <T>(tenantId: string | null, fn: (tx: Transaction) => Promise<T>): Promise<T> =>
    orm.transaction(async (tx) => {
      if (tenantId !== null) {
        // Equivale a `SET LOCAL` (o `true` é o `is_local`), que não aceita
        // parâmetro. Nunca `SET`: a empresa persistiria na conexão depois do
        // COMMIT e a próxima requisição que a pegasse do pool a herdaria.
        await tx.execute(sql`select set_config(${TENANT_SETTING}, ${tenantId}, true)`);
      }
      return fn(tx);
    });

  return {
    async withTenant(tenantId, fn) {
      assertTenantId(tenantId);
      return transaction(tenantId, fn);
    },

    async semTenant(context, fn) {
      if (
        context.reason === 'login' ||
        context.reason === 'task' ||
        (context.reason === 'cli' && context.tenantId === undefined)
      ) {
        return transaction(null, fn);
      }

      assertTenantId(context.tenantId);
      return transaction(context.tenantId, fn);
    },

    async ping() {
      await pool.query('select 1');
    },
  };
}
