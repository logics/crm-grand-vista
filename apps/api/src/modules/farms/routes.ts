// Rotas de fazendas, montadas sob `/e/:tenant/farms`. O escopo de dados (`own`
// vê só as fazendas de que é corretor responsável) vale em toda rota que lê ou
// grava uma fazenda: fora dele, 404.
import {
  FARM_DOCUMENT_ALREADY_ATTACHED_MESSAGE,
  FARM_GALLERY_NAME_TAKEN_MESSAGE,
  FARM_NOT_FOUND_MESSAGE,
  FARM_PHOTO_ALREADY_ATTACHED_MESSAGE,
  FARM_OWNER_CONFLICT_MESSAGE,
  createFarmSchema,
  farmDuplicatesQuerySchema,
  farmGalleryInputSchema,
  farmListQuerySchema,
  farmOptionsQuerySchema,
  attachFarmDocumentSchema,
  attachFarmPhotoSchema,
  moveFarmPhotosSchema,
  removeFarmPhotosSchema,
  reorderFarmPhotosSchema,
  reorderFarmGalleriesSchema,
  setFarmCoverSchema,
  updateFarmDocumentSchema,
  updateFarmPhotoSchema,
  updateFarmSchema,
} from '@crm/shared';
import { zValidator } from '@hono/zod-validator';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { databaseError, SQLSTATE } from '../../database-error.js';
import { requirePermission } from '../../authorization/route-access.js';
import { listFarmOptions } from './options.js';
import {
  attachFarmDocument,
  checkAttachable,
  FARM_DOCUMENT_PURPOSE,
  listFarmDocuments,
  removeFarmDocument,
  typeMismatch,
  updateFarmDocument,
} from './documents.js';
import {
  FARM_GALLERY_NAME_INDEX,
  createFarmGallery,
  listFarmGalleries,
  removeFarmGallery,
  renameFarmGallery,
  reorderFarmGalleries,
} from './galleries.js';
import {
  attachFarmPhoto,
  movePhotos,
  removePhotos,
  reorderFarmPhotos,
  FARM_PHOTO_PURPOSE,
  listGalleryPhotos,
  photoAttachable,
  photoTypeMismatch,
  setFarmCover,
  updateFarmPhoto,
} from './photos.js';
import { UploadRejectedError, uploadErrorResponse, verifyUpload, type VerifiedUpload } from '../../storage/attach.js';
import type { UploadPurpose } from '../../storage/purposes.js';
import type { StorageBucket } from '../../storage/service.js';
import { farmReferralHistoryChild, referralRefusal } from '../referrals/routes.js';
import { createHistoryRoutes } from '../../history/routes.js';
import type { TenantEnv } from '../../tenant-context.js';
import { declareRoleUsage } from '../../contact-roles/usage.js';
import { visibleFarmsOwnedBy } from './owner-usage.js';
import {
  createFarm,
  deleteFarm,
  farmVisible,
  findFarmDuplicates,
  getFarm,
  isDeleteRefused,
  isForbidden,
  isRejection,
  type FarmRejection,
  listFarms,
  listFarmsOfOwner,
  updateFarm,
} from './service.js';

// Uso declarado do papel proprietário: bloqueia retirar o papel e excluir o contato.
declareRoleUsage('owner', {
  table: 'farm_owners',
  column: 'contact_id',
  label: { singular: 'fazenda', plural: 'fazendas', gender: 'f' },
  inUsePhrase: 'é proprietário de fazenda',
  visibleCount: visibleFarmsOwnedBy,
});

const notFound = { error: { code: 'not_found', message: FARM_NOT_FOUND_MESSAGE } } as const;
const idSchema = z.uuid();

/** Id malformado é fazenda que não existe (404), não requisição inválida. */
const isId = (c: Context<TenantEnv>) => idSchema.safeParse(c.req.param('id')).success;

const rejection = (message: string, field?: string) =>
  ({ error: { code: 'validation_error', message, ...(field ? { field } : {}) } }) as const;
const forbidden = (message: string) => ({ error: { code: 'forbidden', message } }) as const;

const conflict = (message: string) => ({ error: { code: 'conflict', message } }) as const;

/** Violação de unicidade em `farm_owners` (dois saves trocando o principal): 409, nunca 500. Outro erro sobe. */
function ownersConflict(error: unknown) {
  const { code, table } = databaseError(error);
  if (code === SQLSTATE.uniqueViolation && table === 'farm_owners') return conflict(FARM_OWNER_CONFLICT_MESSAGE);
  throw error;
}

/** Violação do índice do nome da galeria: 409. Outro erro sobe. */
function galleryNameConflict(error: unknown) {
  const { code, constraint } = databaseError(error);
  if (code === SQLSTATE.uniqueViolation && constraint === FARM_GALLERY_NAME_INDEX) {
    return conflict(FARM_GALLERY_NAME_TAKEN_MESSAGE);
  }
  throw error;
}

/** O anexar de um envio já subido ao R2 (documento ou foto), depois das conferências que não falam com o bucket. */
interface VerifiedAttach<T> {
  uploadId: string;
  filename: string;
  purpose: UploadPurpose;
  /** A extensão do nome contra o tipo que o envio confirmou. */
  typeMismatch: (filename: string, verified: VerifiedUpload) => FarmRejection | null;
  /** A `UNIQUE (upload_id)` da tabela consumidora: violada, é 409 com a mensagem própria. */
  uniqueConstraint: string;
  alreadyAttachedMessage: string;
  /** A transação do anexar (`attachUpload` e o insert). */
  attach: (verified: VerifiedUpload) => Promise<T | 'not-found' | FarmRejection>;
}

/**
 * `verifyUpload` fala com o R2 e roda fora da transação; o `attach` (com o `attachUpload`) roda
 * dentro dela. Traduz as recusas do envio, da extensão, do serviço e do envio já anexado.
 */
async function attachVerified<T extends object>(c: Context<TenantEnv>, storage: StorageBucket, flow: VerifiedAttach<T>) {
  const { withTenant } = c.var;
  let result;
  try {
    const verified = await verifyUpload({ withTenant, storage }, flow.uploadId, flow.purpose);
    const mismatch = flow.typeMismatch(flow.filename, verified);
    if (mismatch) return c.json(rejection(mismatch.rejected, mismatch.field), 400);
    result = await flow.attach(verified);
  } catch (error) {
    if (error instanceof UploadRejectedError) return uploadErrorResponse(c, error);
    const { code, constraint } = databaseError(error);
    if (code === SQLSTATE.uniqueViolation && constraint === flow.uniqueConstraint) {
      return c.json(conflict(flow.alreadyAttachedMessage), 409);
    }
    throw error;
  }
  if (result === 'not-found') return c.json(notFound, 404);
  if (isRejection(result)) return c.json(rejection(result.rejected, result.field), 400);
  return c.json(result, 201);
}

const canView = () => requirePermission('fazendas.ver');

export function createFarmsRoutes({ storage }: { storage: StorageBucket }) {
  return (
    new Hono<TenantEnv>()
      .get('/', canView(), zValidator('query', farmListQuerySchema), async (c) => {
        const query = c.req.valid('query');
        return c.json(await c.var.withTenant((tx) => listFarms(tx, storage, c.var.access, query)), 200);
      })
      .post('/', requirePermission('fazendas.criar'), zValidator('json', createFarmSchema), async (c) => {
        const { tenant, userId, access, withTenant } = c.var;
        let result;
        try {
          result = await withTenant((tx) =>
            createFarm(tx, storage, { tenantId: tenant.id, userId }, access, c.req.valid('json')),
          );
        } catch (error) {
          const refused = referralRefusal(c, error);
          if (refused) return refused;
          return c.json(ownersConflict(error), 409);
        }
        if (isForbidden(result)) return c.json(forbidden(result.forbidden), 403);
        if (isRejection(result)) return c.json(rejection(result.rejected, result.field), 400);
        return c.json(result, 201);
      })
      .get('/by-owner/:contactId', canView(), zValidator('query', farmListQuerySchema), async (c) => {
        const contactId = c.req.param('contactId');
        const query = c.req.valid('query');
        // Contato malformado, inexistente ou de outra empresa: lista vazia, sem revelar.
        if (!idSchema.safeParse(contactId).success)
          return c.json({ items: [], total: 0, page: query.page, pageSize: query.pageSize }, 200);
        return c.json(await c.var.withTenant((tx) => listFarmsOfOwner(tx, c.var.access, contactId, query)), 200);
      })
      // Antes de `/:id`, senão "options" seria lido como id.
      .get('/options', canView(), zValidator('query', farmOptionsQuerySchema), async (c) => {
        const query = c.req.valid('query');
        return c.json(await c.var.withTenant((tx) => listFarmOptions(tx, c.var.access, query)), 200);
      })
      // Antes de `/:id`, senão "duplicates" seria lido como id.
      .get('/duplicates', canView(), zValidator('query', farmDuplicatesQuerySchema), async (c) => {
        const query = c.req.valid('query');
        return c.json({ items: await c.var.withTenant((tx) => findFarmDuplicates(tx, c.var.access, query)) }, 200);
      })
      .get('/:id', canView(), async (c) => {
        if (!isId(c)) return c.json(notFound, 404);
        const farm = await c.var.withTenant((tx) => getFarm(tx, storage, c.var.tenant.id, c.var.access, c.req.param('id')));
        return farm ? c.json(farm, 200) : c.json(notFound, 404);
      })
      .get('/:id/galleries', canView(), async (c) => {
        if (!isId(c)) return c.json(notFound, 404);
        const { access, withTenant } = c.var;
        const id = c.req.param('id');
        const list = await withTenant(async (tx) =>
          (await farmVisible(tx, access, id)) ? listFarmGalleries(tx, storage, id) : null,
        );
        return list ? c.json(list, 200) : c.json(notFound, 404);
      })
      .post('/:id/galleries', requirePermission('fazendas.editar'), zValidator('json', farmGalleryInputSchema), async (c) => {
        if (!isId(c)) return c.json(notFound, 404);
        const { tenant, userId, access, withTenant } = c.var;
        let result;
        try {
          result = await withTenant((tx) =>
            createFarmGallery(tx, { tenantId: tenant.id, userId }, access, c.req.param('id'), c.req.valid('json').name),
          );
        } catch (error) {
          return c.json(galleryNameConflict(error), 409);
        }
        if (result === 'not-found') return c.json(notFound, 404);
        if (isRejection(result)) return c.json(rejection(result.rejected, result.field), 400);
        return c.json(result, 201);
      })
      // Antes de `/:galleryId`, senão "order" seria lido como id da galeria.
      .put(
        '/:id/galleries/order',
        requirePermission('fazendas.editar'),
        zValidator('json', reorderFarmGalleriesSchema),
        async (c) => {
          if (!isId(c)) return c.json(notFound, 404);
          const { tenant, userId, access, withTenant } = c.var;
          const result = await withTenant((tx) =>
            reorderFarmGalleries(tx, { tenantId: tenant.id, userId }, access, c.req.param('id'), c.req.valid('json').ids),
          );
          if (result === 'not-found') return c.json(notFound, 404);
          if (isRejection(result)) return c.json(rejection(result.rejected, result.field), 400);
          return c.body(null, 204);
        },
      )
      .patch(
        '/:id/galleries/:galleryId',
        requirePermission('fazendas.editar'),
        zValidator('json', farmGalleryInputSchema),
        async (c) => {
          if (!isId(c) || !idSchema.safeParse(c.req.param('galleryId')).success) return c.json(notFound, 404);
          const { tenant, userId, access, withTenant } = c.var;
          let result;
          try {
            result = await withTenant((tx) =>
              renameFarmGallery(
                tx,
                { tenantId: tenant.id, userId },
                access,
                storage,
                c.req.param('id'),
                c.req.param('galleryId'),
                c.req.valid('json').name,
              ),
            );
          } catch (error) {
            return c.json(galleryNameConflict(error), 409);
          }
          return result === 'not-found' ? c.json(notFound, 404) : c.json(result, 200);
        },
      )
      .delete('/:id/galleries/:galleryId', requirePermission('fazendas.editar'), async (c) => {
        if (!isId(c) || !idSchema.safeParse(c.req.param('galleryId')).success) return c.json(notFound, 404);
        const { tenant, userId, access, withTenant } = c.var;
        const result = await withTenant((tx) =>
          removeFarmGallery(tx, { tenantId: tenant.id, userId }, access, c.req.param('id'), c.req.param('galleryId')),
        );
        return result === 'deleted' ? c.body(null, 204) : c.json(notFound, 404);
      })
      .get('/:id/galleries/:galleryId/photos', canView(), async (c) => {
        if (!isId(c) || !idSchema.safeParse(c.req.param('galleryId')).success) return c.json(notFound, 404);
        const { access, withTenant } = c.var;
        const id = c.req.param('id');
        const list = await withTenant(async (tx) =>
          (await farmVisible(tx, access, id))
            ? listGalleryPhotos(tx, storage, { farmId: id, galleryId: c.req.param('galleryId') })
            : null,
        );
        return list ? c.json(list, 200) : c.json(notFound, 404);
      })
      .post(
        '/:id/galleries/:galleryId/photos',
        requirePermission('fazendas.editar'),
        zValidator('json', attachFarmPhotoSchema),
        async (c) => {
          if (!isId(c) || !idSchema.safeParse(c.req.param('galleryId')).success) return c.json(notFound, 404);
          const { tenant, userId, access, withTenant } = c.var;
          const gallery = { farmId: c.req.param('id'), galleryId: c.req.param('galleryId') };
          const input = c.req.valid('json');

          // Fazenda e galeria antes de tocar o R2: o que a API recusa não custa uma ida ao bucket.
          if (!(await withTenant((tx) => photoAttachable(tx, access, gallery)))) return c.json(notFound, 404);

          return attachVerified(c, storage, {
            uploadId: input.uploadId,
            filename: input.filename,
            purpose: FARM_PHOTO_PURPOSE,
            typeMismatch: photoTypeMismatch,
            uniqueConstraint: 'farm_media_upload_id_unique',
            alreadyAttachedMessage: FARM_PHOTO_ALREADY_ATTACHED_MESSAGE,
            attach: (verified) =>
              withTenant((tx) => attachFarmPhoto(tx, { tenantId: tenant.id, userId }, access, storage, gallery, input, verified)),
          });
        },
      )
      .put(
        '/:id/galleries/:galleryId/photos/order',
        requirePermission('fazendas.editar'),
        zValidator('json', reorderFarmPhotosSchema),
        async (c) => {
          if (!isId(c) || !idSchema.safeParse(c.req.param('galleryId')).success) return c.json(notFound, 404);
          const { access, withTenant } = c.var;
          const gallery = { farmId: c.req.param('id'), galleryId: c.req.param('galleryId') };
          const result = await withTenant((tx) => reorderFarmPhotos(tx, access, gallery, c.req.valid('json').ids));
          if (result === 'not-found') return c.json(notFound, 404);
          if (isRejection(result)) return c.json(rejection(result.rejected, result.field), 400);
          return c.body(null, 204);
        },
      )
      .post('/:id/photos/move', requirePermission('fazendas.editar'), zValidator('json', moveFarmPhotosSchema), async (c) => {
        if (!isId(c)) return c.json(notFound, 404);
        const { tenant, userId, access, withTenant } = c.var;
        const result = await withTenant((tx) =>
          movePhotos(tx, { tenantId: tenant.id, userId }, access, c.req.param('id'), c.req.valid('json')),
        );
        if (result === 'not-found') return c.json(notFound, 404);
        if (isRejection(result)) return c.json(rejection(result.rejected, result.field), 400);
        return c.json(result, 200);
      })
      .post('/:id/photos/remove', requirePermission('fazendas.editar'), zValidator('json', removeFarmPhotosSchema), async (c) => {
        if (!isId(c)) return c.json(notFound, 404);
        const { tenant, userId, access, withTenant } = c.var;
        const result = await withTenant((tx) =>
          removePhotos(tx, { tenantId: tenant.id, userId }, access, c.req.param('id'), c.req.valid('json').ids),
        );
        return result === 'ok' ? c.body(null, 204) : c.json(notFound, 404);
      })
      .patch(
        '/:id/photos/:photoId',
        requirePermission('fazendas.editar'),
        zValidator('json', updateFarmPhotoSchema),
        async (c) => {
          if (!isId(c) || !idSchema.safeParse(c.req.param('photoId')).success) return c.json(notFound, 404);
          const { tenant, userId, access, withTenant } = c.var;
          const result = await withTenant((tx) =>
            updateFarmPhoto(
              tx,
              { tenantId: tenant.id, userId },
              access,
              storage,
              c.req.param('id'),
              c.req.param('photoId'),
              c.req.valid('json'),
            ),
          );
          return result === 'not-found' ? c.json(notFound, 404) : c.json(result, 200);
        },
      )
      .put('/:id/cover', requirePermission('fazendas.editar'), zValidator('json', setFarmCoverSchema), async (c) => {
        if (!isId(c)) return c.json(notFound, 404);
        const { access, withTenant } = c.var;
        const result = await withTenant((tx) => setFarmCover(tx, access, c.req.param('id'), c.req.valid('json').photoId));
        return result === 'ok' ? c.body(null, 204) : c.json(notFound, 404);
      })
      .get('/:id/documents', canView(), async (c) => {
        if (!isId(c)) return c.json(notFound, 404);
        const { access, withTenant } = c.var;
        const id = c.req.param('id');
        const list = await withTenant(async (tx) => ((await farmVisible(tx, access, id)) ? listFarmDocuments(tx, id) : null));
        return list ? c.json(list, 200) : c.json(notFound, 404);
      })
      .post('/:id/documents', requirePermission('fazendas.editar'), zValidator('json', attachFarmDocumentSchema), async (c) => {
        if (!isId(c)) return c.json(notFound, 404);
        const { tenant, userId, access, withTenant } = c.var;
        const id = c.req.param('id');
        const input = c.req.valid('json');

        // Fazenda e categoria antes de tocar o R2: o que a API recusa não custa uma ida ao bucket.
        const attachable = await withTenant((tx) => checkAttachable(tx, access, id, input.categoryId));
        if (attachable === 'not-found') return c.json(notFound, 404);
        if (isRejection(attachable)) return c.json(rejection(attachable.rejected, attachable.field), 400);

        return attachVerified(c, storage, {
          uploadId: input.uploadId,
          filename: input.filename,
          purpose: FARM_DOCUMENT_PURPOSE,
          typeMismatch,
          uniqueConstraint: 'farm_documents_upload_id_unique',
          alreadyAttachedMessage: FARM_DOCUMENT_ALREADY_ATTACHED_MESSAGE,
          attach: (verified) =>
            withTenant((tx) => attachFarmDocument(tx, { tenantId: tenant.id, userId }, access, id, input, verified)),
        });
      })
      .patch(
        '/:id/documents/:documentId',
        requirePermission('fazendas.editar'),
        zValidator('json', updateFarmDocumentSchema),
        async (c) => {
          if (!isId(c) || !idSchema.safeParse(c.req.param('documentId')).success) return c.json(notFound, 404);
          const { tenant, userId, access, withTenant } = c.var;
          const result = await withTenant((tx) =>
            updateFarmDocument(
              tx,
              { tenantId: tenant.id, userId },
              access,
              c.req.param('id'),
              c.req.param('documentId'),
              c.req.valid('json'),
            ),
          );
          if (result === 'not-found') return c.json(notFound, 404);
          if (isRejection(result)) return c.json(rejection(result.rejected, result.field), 400);
          return c.json(result, 200);
        },
      )
      .delete('/:id/documents/:documentId', requirePermission('fazendas.editar'), async (c) => {
        if (!isId(c) || !idSchema.safeParse(c.req.param('documentId')).success) return c.json(notFound, 404);
        const { tenant, userId, access, withTenant } = c.var;
        const result = await withTenant((tx) =>
          removeFarmDocument(tx, { tenantId: tenant.id, userId }, access, c.req.param('id'), c.req.param('documentId')),
        );
        return result === 'deleted' ? c.body(null, 204) : c.json(notFound, 404);
      })
      .patch('/:id', requirePermission('fazendas.editar'), zValidator('json', updateFarmSchema), async (c) => {
        if (!isId(c)) return c.json(notFound, 404);
        const { tenant, userId, access, withTenant } = c.var;
        let result;
        try {
          result = await withTenant((tx) =>
            updateFarm(tx, storage, { tenantId: tenant.id, userId }, access, c.req.param('id'), c.req.valid('json')),
          );
        } catch (error) {
          const refused = referralRefusal(c, error);
          if (refused) return refused;
          return c.json(ownersConflict(error), 409);
        }
        if (result === null) return c.json(notFound, 404);
        if (isForbidden(result)) return c.json(forbidden(result.forbidden), 403);
        if (isRejection(result)) return c.json(rejection(result.rejected, result.field), 400);
        return c.json(result, 200);
      })
      .delete('/:id', requirePermission('fazendas.excluir'), async (c) => {
        if (!isId(c)) return c.json(notFound, 404);
        const { tenant, userId, access, withTenant } = c.var;
        const result = await withTenant((tx) => deleteFarm(tx, { tenantId: tenant.id, userId }, access, c.req.param('id')));
        if (result === null) return c.json(notFound, 404);
        if (isDeleteRefused(result)) return c.json({ error: { code: 'conflict', message: result.conflict } }, 409);
        return c.body(null, 204);
      })
      .route(
        '/',
        createHistoryRoutes({
          entity: 'farms',
          children: [
            { entity: 'farm_aptitudes', parentColumn: 'farm_id', nameColumn: 'aptitude_id' },
            { entity: 'farm_crops', parentColumn: 'farm_id', nameColumn: 'crop_id' },
            {
              entity: 'farm_owners',
              parentColumn: 'farm_id',
              nameColumn: 'contact_id',
              primaryFlag: { column: 'is_primary', label: 'Proprietário principal' },
            },
            farmReferralHistoryChild,
            {
              entity: 'farm_documents',
              parentColumn: 'farm_id',
              nameColumn: 'filename',
              verbs: { created: 'anexado' },
              qualifier: { column: 'document_category_id', kinds: ['created'], format: (category) => category },
            },
            {
              entity: 'farm_media',
              parentColumn: 'farm_id',
              nameColumn: 'filename',
              // As fotos de um mesmo lote e galeria viram uma linha só: "12 fotos adicionadas em Sede"; as movidas, por origem e destino.
              collapse: { by: 'gallery_id', moved: true },
              // A foto só tem a legenda visível para alterar: "Legenda alterada: IMG_4821.jpg".
              titleFromChangedField: true,
              // Foto é feminino: "Foto adicionada em Sede: IMG_4821.jpg", "Foto removida de Sede: …".
              qualifier: {
                column: 'gallery_id',
                kinds: ['created', 'deleted'],
                format: (gallery) => gallery,
                placement: 'prefix',
                prepositions: { created: 'em', deleted: 'de' },
              },
            },
            {
              entity: 'farm_galleries',
              parentColumn: 'farm_id',
              nameColumn: 'name',
              // Galeria é feminino: "Galeria criada", "Galeria renomeada", "Galeria apagada".
              verbs: { created: 'criado', updated: 'renomeado', deleted: 'apagado' },
            },
          ],
          access: canView(),
          isVisible: (tx, c, id) => farmVisible(tx, c.var.access, id),
        }),
      )
  );
}
