// Rotas do storage, montadas sob `/e/:tenant/uploads`.
import { storageUploads } from '@crm/db';
import { createUploadSchema, readUploadQuerySchema, UPLOAD_NOT_FOUND_MESSAGE } from '@crm/shared';
import { zValidator } from '@hono/zod-validator';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { z } from 'zod';
import { noPermissionRequired, requireResolvedPermission } from '../authorization/route-access.js';
import type { TenantEnv } from '../tenant-context.js';
import { findVariantProblem, type PurposeRegistry, type UploadPurpose } from './purposes.js';
import { createPendingUpload, readUrl, signUploadVariants, type StorageBucket } from './service.js';

interface UploadsEnv extends TenantEnv {
  Variables: TenantEnv['Variables'] & { purpose: UploadPurpose };
}

const idSchema = z.uuid();
const notFound = { error: { code: 'not_found', message: UPLOAD_NOT_FOUND_MESSAGE } } as const;

const validationError = (message: string) => ({ code: 'validation_error', message }) as const;

export function createUploadsRoutes({ storage, purposes }: { storage: StorageBucket; purposes: PurposeRegistry }) {
  /** Finalidade fora do registro é 400 antes da permissão: é ela que diz qual é. */
  const resolvePurpose = createMiddleware<UploadsEnv, string, { out: { json: { purpose: string } } }>(async (c, next) => {
    const purpose = purposes.find(c.req.valid('json').purpose);
    if (!purpose) return c.json({ error: validationError('Finalidade de envio desconhecida.') }, 400);
    c.set('purpose', purpose);
    return next();
  });

  return new Hono<UploadsEnv>()
    .post(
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

        const upload = await withTenant((tx) =>
          createPendingUpload(tx, { tenantId: tenant.id, purpose: purpose.name, variants }),
        );
        return c.json(
          {
            uploadId: upload.id,
            expiresAt: upload.expiresAt.toISOString(),
            variants: await signUploadVariants(storage, upload),
          },
          201,
        );
      },
    )
    .get(
      '/:id/url',
      // A permissão é a da finalidade, que só se conhece depois de ler o envio: quem
      // decide é o `authorizeRead` dela (registro consumidor + escopo de dados).
      noPermissionRequired,
      zValidator('query', readUploadQuerySchema),
      async (c) => {
        const { withTenant, access } = c.var;
        const { variant, disposition } = c.req.valid('query');
        const id = c.req.param('id');
        // Todo "não posso ler" é o mesmo 404, com o mesmo corpo: a resposta não confirma que o arquivo existe.
        if (!idSchema.safeParse(id).success) return c.json(notFound, 404);

        const result = await withTenant(async (tx) => {
          const [upload] = await tx.select().from(storageUploads).where(eq(storageUploads.id, id));
          const purpose = upload && purposes.find(upload.purpose);
          if (!upload || !purpose || upload.status !== 'attached') return null;
          if (!upload.variants.some(({ name, etag }) => name === variant && etag)) return null;
          const filename = await purpose.authorizeRead(tx, upload.id, access);
          return filename === null ? null : { upload, filename };
        });
        const read = result && (await readUrl(storage, result.upload, { variant, disposition, filename: result.filename }));
        return read ? c.json(read) : c.json(notFound, 404);
      },
    );
}
