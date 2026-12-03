// Rotas do storage, montadas sob `/e/:tenant/uploads`.
import { createUploadSchema } from '@crm/shared';
import { zValidator } from '@hono/zod-validator';
import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { requireResolvedPermission } from '../authorization/route-access.js';
import type { TenantEnv } from '../tenant-context.js';
import { findVariantProblem, type PurposeRegistry, type UploadPurpose } from './purposes.js';
import { createPendingUpload, signUploadVariants, type StorageBucket } from './service.js';

interface UploadsEnv extends TenantEnv {
  Variables: TenantEnv['Variables'] & { purpose: UploadPurpose };
}

const validationError = (message: string) => ({ code: 'validation_error', message }) as const;

export function createUploadsRoutes({ storage, purposes }: { storage: StorageBucket; purposes: PurposeRegistry }) {
  /** Finalidade fora do registro é 400 antes da permissão: é ela que diz qual é. */
  const resolvePurpose = createMiddleware<UploadsEnv, string, { out: { json: { purpose: string } } }>(async (c, next) => {
    const purpose = purposes.find(c.req.valid('json').purpose);
    if (!purpose) return c.json({ error: validationError('Finalidade de envio desconhecida.') }, 400);
    c.set('purpose', purpose);
    return next();
  });

  return new Hono<UploadsEnv>().post(
    '/',
    zValidator('json', createUploadSchema),
    resolvePurpose,
    requireResolvedPermission<UploadsEnv>((c) => c.var.purpose.permission),
    async (c) => {
      const { tenant, purpose, withTenant } = c.var;
      const { variants } = c.req.valid('json');

      const problem = findVariantProblem(purpose, variants);
      if (problem) {
        const { variant, reason } = problem;
        return c.json({ error: { ...validationError(`Variante "${variant}": ${reason}.`), variant } }, 400);
      }

      const upload = await withTenant((tx) => createPendingUpload(tx, { tenantId: tenant.id, purpose: purpose.name, variants }));
      return c.json(
        {
          uploadId: upload.id,
          expiresAt: upload.expiresAt.toISOString(),
          variants: await signUploadVariants(storage, upload),
        },
        201,
      );
    },
  );
}
