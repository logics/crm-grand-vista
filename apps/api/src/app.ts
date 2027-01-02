import type { Database } from '@crm/db';
import type { ApiEnv } from '@crm/shared/env';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { assertRouteAccess } from './authorization/route-access.js';
import { createHealthRoutes } from './health.js';
import type { LoginRateLimit } from './modules/auth/login-rate-limit.js';
import type { Auth } from './modules/auth/auth.js';
import { createAuthRoutes } from './modules/auth/routes.js';
import { createContactsRoutes } from './modules/contacts/routes.js';
import { FARM_DOCUMENT_PURPOSE } from './modules/farms/documents.js';
import { FARM_PHOTO_PURPOSE } from './modules/farms/photos.js';
import { createFarmsRoutes } from './modules/farms/routes.js';
import { createMunicipalitiesRoutes } from './modules/municipalities/routes.js';
import { createPermissionsRoutes } from './modules/permissions/routes.js';
import { createQuotesRoutes } from './modules/quotes/routes.js';
import { createSettingsRoutes } from './modules/settings/routes.js';
import { createUsersRoutes } from './modules/users/routes.js';
import { createPurposeRegistry, type PurposeRegistry } from './storage/purposes.js';
import { createUploadsRoutes } from './storage/routes.js';
import { createS3Client, type S3Config } from './storage/s3-client.js';
import { createTenantContext, TENANT_PARAM, type TenantEnv } from './tenant-context.js';

interface AppDependencies {
  auth: Auth;
  db: Database;
  env: Pick<ApiEnv, 'WEB_URL' | 'R2_BUCKET'> & S3Config;
  loginRateLimit?: LoginRateLimit;
  /** Finalidades de envio dos módulos consumidores. Por padrão, as de produção (`farm_document` e `farm_photo`). */
  uploadPurposes?: PurposeRegistry;
}

// Router raiz. Fora de `/e/:tenant/` ficam só a saúde e a autenticação; cada
// módulo de negócio (`src/modules/<nome>`) se registra em `tenantRoutes`. Toda
// rota declara o acesso (`src/authorization/route-access.ts`): o
// app não é criado com uma rota que não declare.
export function createApp({ auth, db, env, loginRateLimit, uploadPurposes = createPurposeRegistry([FARM_DOCUMENT_PURPOSE, FARM_PHOTO_PURPOSE]) }: AppDependencies) {
  const storage = { client: createS3Client(env), bucket: env.R2_BUCKET };

  // A resolução da empresa vem antes de qualquer rota e vale para todas: não
  // há como registrar um módulo aqui sem passar por ela.
  const tenantRoutes = new Hono<TenantEnv>()
    .use(createTenantContext({ auth, db }))
    .route('/contacts', createContactsRoutes())
    .route('/farms', createFarmsRoutes({ storage }))
    .route('/municipalities', createMunicipalitiesRoutes())
    .route('/permissions', createPermissionsRoutes())
    .route('/quotes', createQuotesRoutes())
    .route('/settings', createSettingsRoutes())
    .route('/uploads', createUploadsRoutes({ storage, purposes: uploadPurposes }))
    .route('/users', createUsersRoutes());

  const app = new Hono()
    // O front roda em outra origem e manda o cookie de sessão: só ela é aceita.
    .use(cors({ origin: env.WEB_URL, credentials: true }))
    .route('/health', createHealthRoutes({ db }))
    .route('/auth', createAuthRoutes({ auth, db, loginRateLimit }))
    .route(`/e/:${TENANT_PARAM}`, tenantRoutes);

  assertRouteAccess(app);
  return app;
}

export type AppType = ReturnType<typeof createApp>;
