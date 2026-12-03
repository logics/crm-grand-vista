import { serve } from '@hono/node-server';
import { assertApplicationRole, createDatabase, createPool, UnsafeApplicationRoleError } from '@crm/db';
import { fileURLToPath } from 'node:url';
import { InvalidEnvError, loadApiEnv, loadEnvFileIfPresent, type ApiEnv } from '@crm/shared/env';
import { createApp } from './app.js';
import { createAuth } from './modules/auth/auth.js';
import { createPeriodicExecutor, listTenants } from './periodic-tasks/executor.js';
import { createStorageCleanupTask } from './storage/cleanup.js';
import { createS3Client } from './storage/s3-client.js';

// Boot que falha é o comportamento desejado: o painel mantém o processo
// anterior, e o erro aparece no log em vez de em produção.
function refuseBoot(reason: string): never {
  console.error(`A API não subiu. ${reason}`);
  process.exit(1);
}

// Ambiente validado antes de qualquer outra coisa: variável faltando derruba o
// boot com o nome dela, em vez de virar `undefined` numa query em produção.
function loadEnvOrExit(): ApiEnv {
  try {
    return loadApiEnv();
  } catch (error) {
    if (!(error instanceof InvalidEnvError)) throw error;
    refuseBoot(error.message);
  }
}

// Em produção, `<release>/.env` é o link para o `shared/.env` do servidor, que
// só o usuário da API lê. Fora de um release o arquivo não existe, e o
// ambiente vem de quem sobe o processo (`pnpm dev`, testes).
loadEnvFileIfPresent(fileURLToPath(new URL('../.env', import.meta.url)));
const env = loadEnvOrExit();
const pool = createPool(env.DATABASE_URL);

// Mesma verificação da suíte (`packages/db/test/roles.integration.test.ts`),
// agora contra o processo que está rodando: pega a string de conexão editada à
// mão no servidor, que nenhum teste vê.
try {
  await assertApplicationRole(pool);
} catch (error) {
  if (!(error instanceof UnsafeApplicationRoleError)) throw error;
  refuseBoot(error.message);
}

const db = createDatabase(pool);
const app = createApp({ auth: createAuth({ db, env }), db, env });

// O executor de tarefas periódicas inicia aqui, no ponto de entrada do processo,
// e nunca no `createApp`: os testes de integração montam a aplicação sem timers.
const s3 = createS3Client(env);
const executor = createPeriodicExecutor({
  tasks: [createStorageCleanupTask({ storage: { client: s3, bucket: env.R2_BUCKET } })],
  listTenants: () => listTenants(db),
  withTenant: (tenantId, fn) => db.withTenant(tenantId, fn),
});

const server = serve({ fetch: app.fetch, port: env.PORT }, ({ port }) => {
  console.log(`API ouvindo na porta ${port} (${env.API_URL})`);
});
executor.start();

// Desligamento: para de aceitar conexões, espera a rodada em curso do executor
// e só então fecha o banco (a rodada ainda o usa).
let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} recebido: encerrando a API.`);
  server.close();
  await executor.stop();
  s3.destroy();
  await pool.end();
  process.exit(0);
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void shutdown(signal));
}
