// Fotos da galeria da fazenda (`docs/specs/fase-1-fazendas-galerias.md`): a finalidade de envio
// `farm_photo`, o anexar (uma foto por pedido), a listagem da galeria e os resumos do índice
// (contagem e `preview`). A leitura do arquivo é a rota de leitura do storage, que chama o
// `authorizeRead` daqui. Ordem fixa das travas em toda escrita: fazenda → galeria → fotos.
import {
  auditedWrites,
  farmGalleries,
  farmMedia,
  farms,
  storageUploads,
  type AuditActor,
  type AuditedWrites,
  type Transaction,
} from '@crm/db';
import {
  FARM_PHOTOS_PER_GALLERY_LIMIT,
  FARM_PHOTO_CONTENT_TYPES,
  FARM_PHOTO_DISPLAY_MAX_BYTES,
  FARM_PHOTO_LIMIT_MESSAGE,
  FARM_PHOTO_ORDER_MISMATCH_MESSAGE,
  FARM_PHOTO_ORIGINAL_MAX_BYTES,
  FARM_PHOTO_THUMB_MAX_BYTES,
  FARM_PHOTO_TYPE_MISMATCH_MESSAGE,
  FARM_PHOTO_VARIANT_CONTENT_TYPES,
  farmGalleryRoomMessage,
  farmPhotoMatchesType,
  type AttachFarmPhotoInput,
  type FarmCover,
  type FarmPhoto,
  type FarmPhotoList,
  type MoveFarmPhotosInput,
  type UpdateFarmPhotoInput,
} from '@crm/shared';
import { and, asc, count, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { EffectiveAccess } from '../../authorization/effective-access.js';
import { attachUpload, type VerifiedUpload } from '../../storage/attach.js';
import type { UploadPurpose } from '../../storage/purposes.js';
import { readUrl, type StorageBucket } from '../../storage/service.js';
import { lockFarm } from './locks.js';
import { batchChangeId } from './photo-batch.js';
import { farmScopeOf } from './scope.js';
import type { FarmRejection } from './service.js';

/** Quem pode ler vê a fazenda (`fazendas.ver` + escopo de dados); devolve o nome do arquivo, ou nulo (404). */
const authorizeRead: UploadPurpose['authorizeRead'] = async (tx, uploadId, access) => {
  if (!access.permissions.has('fazendas.ver')) return null;
  const [row] = await tx
    .select({ filename: farmMedia.filename })
    .from(farmMedia)
    .innerJoin(farms, eq(farms.id, farmMedia.farmId))
    .where(and(eq(farmMedia.uploadId, uploadId), farmScopeOf(access)));
  return row?.filename ?? null;
};

/** Original intocado (4 tipos, 50 MiB) e as duas variantes geradas no navegador, todas obrigatórias. */
export const FARM_PHOTO_PURPOSE: UploadPurpose = {
  name: 'farm_photo',
  permission: 'fazendas.editar',
  variants: {
    original: { required: true, contentTypes: FARM_PHOTO_CONTENT_TYPES, maxBytes: FARM_PHOTO_ORIGINAL_MAX_BYTES },
    display: { required: true, contentTypes: FARM_PHOTO_VARIANT_CONTENT_TYPES, maxBytes: FARM_PHOTO_DISPLAY_MAX_BYTES },
    thumb: { required: true, contentTypes: FARM_PHOTO_VARIANT_CONTENT_TYPES, maxBytes: FARM_PHOTO_THUMB_MAX_BYTES },
  },
  authorizeRead,
};

type Actor = AuditActor & { tenantId: string };
type UploadRow = typeof storageUploads.$inferSelect;

/** A galeria pelo par que a rota recebe: a fazenda e a galeria dela. */
export interface GalleryRef {
  farmId: string;
  galleryId: string;
}

/** A URL assinada da variante, ou texto vazio se o envio não a tem (não deveria acontecer em foto anexada). */
async function variantUrl(storage: StorageBucket, upload: UploadRow, variant: 'thumb' | 'display', filename: string) {
  const read = await readUrl(storage, upload, { variant, disposition: 'inline', filename });
  return read?.url ?? '';
}

/** A projeção da foto com o envio dela, de onde saem as URLs das variantes. */
const photoWithUpload = { photo: farmMedia, upload: storageUploads };

async function serialize(storage: StorageBucket, photo: typeof farmMedia.$inferSelect, upload: UploadRow): Promise<FarmPhoto> {
  const [thumbUrl, displayUrl] = await Promise.all([
    variantUrl(storage, upload, 'thumb', photo.filename),
    variantUrl(storage, upload, 'display', photo.filename),
  ]);
  return {
    id: photo.id,
    galleryId: photo.galleryId,
    uploadId: photo.uploadId,
    filename: photo.filename,
    caption: photo.caption,
    contentType: photo.contentType,
    sizeBytes: photo.sizeBytes,
    width: photo.width,
    height: photo.height,
    isCover: photo.isCover,
    thumbUrl,
    displayUrl,
    uploadedAt: photo.createdAt.toISOString(),
  };
}

/** As fotos da galeria (até o teto), por `display_order, id`, com as URLs de `thumb` e `display`. A fazenda já foi conferida no escopo. */
export async function listGalleryPhotos(
  tx: Transaction,
  storage: StorageBucket,
  { farmId, galleryId }: GalleryRef,
): Promise<FarmPhotoList | null> {
  const [gallery] = await tx
    .select({ id: farmGalleries.id })
    .from(farmGalleries)
    .where(and(eq(farmGalleries.id, galleryId), eq(farmGalleries.farmId, farmId)));
  if (!gallery) return null;
  const rows = await tx
    .select(photoWithUpload)
    .from(farmMedia)
    .innerJoin(storageUploads, eq(storageUploads.id, farmMedia.uploadId))
    .where(and(eq(farmMedia.galleryId, galleryId), eq(farmMedia.farmId, farmId)))
    .orderBy(asc(farmMedia.displayOrder), asc(farmMedia.id))
    .limit(FARM_PHOTOS_PER_GALLERY_LIMIT);
  return { items: await Promise.all(rows.map(({ photo, upload }) => serialize(storage, photo, upload))) };
}

export interface GallerySummary {
  photoCount: number;
  preview: { thumbUrl: string } | null;
}

/** Contagem e `preview` (a `thumb` da primeira foto) de cada galeria da fazenda, em duas consultas. */
export async function gallerySummaries(
  tx: Transaction,
  storage: StorageBucket,
  galleryIds: readonly string[],
): Promise<Map<string, GallerySummary>> {
  const summaries = new Map<string, GallerySummary>(galleryIds.map((id) => [id, { photoCount: 0, preview: null }]));
  if (galleryIds.length === 0) return summaries;
  const totals = await tx
    .select({ galleryId: farmMedia.galleryId, total: count() })
    .from(farmMedia)
    .where(inArray(farmMedia.galleryId, [...galleryIds]))
    .groupBy(farmMedia.galleryId);
  for (const { galleryId, total } of totals) summaries.get(galleryId)!.photoCount = total;

  // A primeira foto de cada galeria, pelo índice `(gallery_id, display_order, id)`.
  const firsts = await tx
    .selectDistinctOn([farmMedia.galleryId], photoWithUpload)
    .from(farmMedia)
    .innerJoin(storageUploads, eq(storageUploads.id, farmMedia.uploadId))
    .where(inArray(farmMedia.galleryId, [...galleryIds]))
    .orderBy(farmMedia.galleryId, asc(farmMedia.displayOrder), asc(farmMedia.id));
  await Promise.all(
    firsts.map(async ({ photo, upload }) => {
      const thumbUrl = await variantUrl(storage, upload, 'thumb', photo.filename);
      if (thumbUrl) summaries.get(photo.galleryId)!.preview = { thumbUrl };
    }),
  );
  return summaries;
}

/** Antes de falar com o R2: se a fazenda está no escopo e a galeria é dela (senão, 404). */
export async function photoAttachable(
  tx: Transaction,
  access: EffectiveAccess,
  { farmId, galleryId }: GalleryRef,
): Promise<boolean> {
  const [row] = await tx
    .select({ id: farmGalleries.id })
    .from(farmGalleries)
    .innerJoin(farms, eq(farms.id, farmGalleries.farmId))
    .where(and(eq(farmGalleries.id, galleryId), eq(farmGalleries.farmId, farmId), farmScopeOf(access)));
  return row !== undefined;
}

/** A extensão do nome tem de ser a do tipo que o envio confirmou. Conferida antes da transação. */
export const photoTypeMismatch = (filename: string, verified: VerifiedUpload): FarmRejection | null =>
  farmPhotoMatchesType(filename, verified.original.contentType)
    ? null
    : { rejected: FARM_PHOTO_TYPE_MISMATCH_MESSAGE, field: 'filename' };

/**
 * Anexa o envio já conferido no R2 como a última foto da galeria. Travas na ordem fixa: a
 * fazenda com `FOR KEY SHARE` (não bloqueia a edição dos dados dela) e a galeria com
 * `FOR UPDATE`, que serializa a contagem do teto de 300. Tudo o que pode recusar vem antes do
 * `attachUpload`; depois dele só há o insert, e qualquer erro desfaz a transação inteira.
 */
export async function attachFarmPhoto(
  tx: Transaction,
  actor: Actor,
  access: EffectiveAccess,
  storage: StorageBucket,
  { farmId, galleryId }: GalleryRef,
  input: AttachFarmPhotoInput,
  verified: VerifiedUpload,
): Promise<FarmPhoto | 'not-found' | FarmRejection> {
  const [farm] = await tx
    .select({ id: farms.id })
    .from(farms)
    .where(and(eq(farms.id, farmId), farmScopeOf(access)))
    .for('key share', { of: farms });
  if (!farm) return 'not-found';
  const [gallery] = await tx
    .select({ id: farmGalleries.id })
    .from(farmGalleries)
    .where(and(eq(farmGalleries.id, galleryId), eq(farmGalleries.farmId, farmId)))
    .for('update');
  if (!gallery) return 'not-found';

  const [totals] = await tx
    .select({ total: count(), last: sql<number | null>`max(${farmMedia.displayOrder})` })
    .from(farmMedia)
    .where(eq(farmMedia.galleryId, galleryId));
  if ((totals?.total ?? 0) >= FARM_PHOTOS_PER_GALLERY_LIMIT) return { rejected: FARM_PHOTO_LIMIT_MESSAGE };

  const { contentType, size } = await attachUpload(tx, verified);
  const writes = auditedWrites(
    tx,
    actor,
    input.batchId === undefined || actor.userId === null
      ? undefined
      : {
          changeId: batchChangeId({ tenantId: actor.tenantId, userId: actor.userId, farmId, galleryId, batchId: input.batchId }),
        },
  );
  const created = await writes.insert(farmMedia, {
    tenantId: actor.tenantId,
    farmId,
    galleryId,
    kind: 'photo',
    uploadId: input.uploadId,
    filename: input.filename,
    contentType,
    sizeBytes: size,
    width: input.width ?? null,
    height: input.height ?? null,
    displayOrder: (totals?.last ?? -1) + 1,
  });
  const [upload] = await tx.select().from(storageUploads).where(eq(storageUploads.id, input.uploadId));
  return serialize(storage, created, upload!);
}

/**
 * Trava e apaga as fotos que a condição alcança, por escrita auditada: o gatilho
 * `release_storage_upload` libera cada envio. Quem chama já travou a fazenda e as galerias
 * (ordem fixa fazenda → galeria → fotos) e passa a própria instância de `auditedWrites`, para as
 * fotos entrarem no mesmo `change_id`.
 */
export async function deletePhotos(tx: Transaction, writes: AuditedWrites, where: SQL): Promise<void> {
  await tx.select({ id: farmMedia.id }).from(farmMedia).where(where).for('update');
  await writes.delete(farmMedia, where);
}

/**
 * Grava a nova ordem das fotos da galeria: a lista completa, igual ao conjunto atual (senão 400).
 * Regrava `display_order` só do que mudou, sem `auditedWrites` (a ordem é oculta no histórico, como a
 * das galerias). Travas na ordem fixa: fazenda `FOR NO KEY UPDATE` → fotos da galeria `FOR UPDATE`.
 */
export async function reorderFarmPhotos(
  tx: Transaction,
  access: EffectiveAccess,
  { farmId, galleryId }: GalleryRef,
  ids: readonly string[],
): Promise<'ok' | 'not-found' | FarmRejection> {
  if (!(await lockFarm(tx, access, farmId))) return 'not-found';
  const [gallery] = await tx
    .select({ id: farmGalleries.id })
    .from(farmGalleries)
    .where(and(eq(farmGalleries.id, galleryId), eq(farmGalleries.farmId, farmId)));
  if (!gallery) return 'not-found';
  const current = await tx
    .select({ id: farmMedia.id, displayOrder: farmMedia.displayOrder })
    .from(farmMedia)
    .where(and(eq(farmMedia.galleryId, galleryId), eq(farmMedia.farmId, farmId)))
    .orderBy(asc(farmMedia.displayOrder), asc(farmMedia.id))
    .for('update');
  const known = new Set(current.map(({ id }) => id));
  const sameSet = ids.length === current.length && new Set(ids).size === ids.length && ids.every((id) => known.has(id));
  if (!sameSet) return { rejected: FARM_PHOTO_ORDER_MISMATCH_MESSAGE, field: 'ids' };

  const previous = new Map(current.map(({ id, displayOrder }) => [id, displayOrder]));
  for (const [position, id] of ids.entries()) {
    if (previous.get(id) !== position) await tx.update(farmMedia).set({ displayOrder: position }).where(eq(farmMedia.id, id));
  }
  return 'ok';
}

/**
 * As fotos do pedido, travadas `FOR UPDATE` em ordem de id (a mesma de qualquer outro pedido, sem
 * deadlock), com a posição da galeria de origem para ordenar o que se move. Nulo se algum id não é foto
 * desta fazenda: o pedido inteiro é 404.
 */
async function lockRequestedPhotos(tx: Transaction, farmId: string, ids: readonly string[]) {
  const rows = await tx
    .select({
      id: farmMedia.id,
      galleryId: farmMedia.galleryId,
      displayOrder: farmMedia.displayOrder,
      sourceOrder: farmGalleries.displayOrder,
      sourceId: farmGalleries.id,
    })
    .from(farmMedia)
    .innerJoin(farmGalleries, eq(farmGalleries.id, farmMedia.galleryId))
    .where(and(inArray(farmMedia.id, [...ids]), eq(farmMedia.farmId, farmId), eq(farmMedia.kind, 'photo')))
    .orderBy(asc(farmMedia.id))
    .for('update', { of: farmMedia });
  return rows.length === ids.length ? rows : null;
}

/**
 * Move as fotos para o fim da galeria de destino, na ordem em que estavam (galeria de origem por
 * `display_order`, depois a posição da foto, depois o id). Tudo ou nada: com as que já estão no destino
 * ignoradas, se o destino passaria de 300 nada muda (400 com o número que cabe). Um `auditedWrites` é um
 * `change_id`. Travas: fazenda `FOR NO KEY UPDATE` → galeria de destino `FOR UPDATE` (a mesma do anexar,
 * que serializa a contagem do teto) → fotos do pedido.
 */
export async function movePhotos(
  tx: Transaction,
  actor: Actor,
  access: EffectiveAccess,
  farmId: string,
  { ids, galleryId }: MoveFarmPhotosInput,
): Promise<{ moved: number } | 'not-found' | FarmRejection> {
  if (!(await lockFarm(tx, access, farmId))) return 'not-found';
  const [target] = await tx
    .select({ id: farmGalleries.id, name: farmGalleries.name })
    .from(farmGalleries)
    .where(and(eq(farmGalleries.id, galleryId), eq(farmGalleries.farmId, farmId)))
    .for('update');
  if (!target) return 'not-found';
  const requested = await lockRequestedPhotos(tx, farmId, ids);
  if (!requested) return 'not-found';

  const moving = requested
    .filter((photo) => photo.galleryId !== galleryId)
    .sort(
      (a, b) =>
        a.sourceOrder - b.sourceOrder ||
        a.sourceId.localeCompare(b.sourceId) ||
        a.displayOrder - b.displayOrder ||
        a.id.localeCompare(b.id),
    );
  if (moving.length === 0) return { moved: 0 };

  const [totals] = await tx
    .select({ total: count(), last: sql<number | null>`max(${farmMedia.displayOrder})` })
    .from(farmMedia)
    .where(eq(farmMedia.galleryId, galleryId));
  const present = totals?.total ?? 0;
  if (present + moving.length > FARM_PHOTOS_PER_GALLERY_LIMIT) {
    return { rejected: farmGalleryRoomMessage(target.name, FARM_PHOTOS_PER_GALLERY_LIMIT - present), field: 'galleryId' };
  }

  const writes = auditedWrites(tx, actor);
  const first = (totals?.last ?? -1) + 1;
  for (const [position, photo] of moving.entries()) {
    await writes.update(farmMedia, { galleryId, displayOrder: first + position }, eq(farmMedia.id, photo.id));
  }
  return { moved: moving.length };
}

/**
 * Remove as fotos do pedido por escrita auditada, num só `change_id`: o gatilho libera cada envio.
 * Quem era a capa deixa de ser (a linha some) e vale a capa derivada. Travas: fazenda → fotos.
 */
export async function removePhotos(
  tx: Transaction,
  actor: Actor,
  access: EffectiveAccess,
  farmId: string,
  ids: readonly string[],
): Promise<'ok' | 'not-found'> {
  if (!(await lockFarm(tx, access, farmId))) return 'not-found';
  if (!(await lockRequestedPhotos(tx, farmId, ids))) return 'not-found';
  await deletePhotos(tx, auditedWrites(tx, actor), and(inArray(farmMedia.id, [...ids]), eq(farmMedia.farmId, farmId))!);
  return 'ok';
}

/**
 * Grava a legenda da foto por escrita auditada (`Legenda alterada: nome` no histórico). Fazenda com
 * `FOR NO KEY UPDATE` e foto com `FOR UPDATE` (spec, "Travas e concorrência"). Foto de outra fazenda, inexistente ou fora do escopo é `not-found`; legenda
 * igual à gravada não escreve nada (sem entrada no histórico).
 */
export async function updateFarmPhoto(
  tx: Transaction,
  actor: Actor,
  access: EffectiveAccess,
  storage: StorageBucket,
  farmId: string,
  photoId: string,
  input: UpdateFarmPhotoInput,
): Promise<FarmPhoto | 'not-found'> {
  if (!(await lockFarm(tx, access, farmId))) return 'not-found';
  const [current] = await tx
    .select()
    .from(farmMedia)
    .where(and(eq(farmMedia.id, photoId), eq(farmMedia.farmId, farmId), eq(farmMedia.kind, 'photo')))
    .for('update');
  if (!current) return 'not-found';

  if (input.caption !== current.caption) {
    await auditedWrites(tx, actor).update(farmMedia, { caption: input.caption }, eq(farmMedia.id, photoId));
  }
  const photo = { ...current, caption: input.caption };
  const [upload] = await tx.select().from(storageUploads).where(eq(storageUploads.id, photo.uploadId));
  return serialize(storage, photo, upload!);
}

/**
 * Faz da foto a capa da fazenda. A fazenda é travada com `FOR NO KEY UPDATE` (ordem fixa fazenda →
 * fotos): trocas simultâneas se enfileiram nela e terminam com uma capa só, a do último save. A atual
 * é desmarcada antes de marcar a nova, porque o índice único parcial `(farm_id) WHERE is_cover` não é
 * adiável. Sem `auditedWrites`, de propósito: `is_cover` é oculto no histórico (a capa é escolha de
 * vitrine, como a ordem), e uma linha de auditoria por troca só encheria a paginação com saves que
 * nunca aparecem (mesma regra de `reorderFarmGalleries`).
 */
export async function setFarmCover(
  tx: Transaction,
  access: EffectiveAccess,
  farmId: string,
  photoId: string,
): Promise<'ok' | 'not-found'> {
  if (!(await lockFarm(tx, access, farmId))) return 'not-found';
  const [photo] = await tx
    .select({ id: farmMedia.id, isCover: farmMedia.isCover })
    .from(farmMedia)
    .where(and(eq(farmMedia.id, photoId), eq(farmMedia.farmId, farmId), eq(farmMedia.kind, 'photo')))
    .for('update');
  if (!photo) return 'not-found';
  if (photo.isCover) return 'ok';
  // A capa atual também é travada (spec: "atual e nova"), na ordem fazenda → fotos.
  await tx
    .select({ id: farmMedia.id })
    .from(farmMedia)
    .where(and(eq(farmMedia.farmId, farmId), eq(farmMedia.isCover, true)))
    .for('update');
  await tx
    .update(farmMedia)
    .set({ isCover: false })
    .where(and(eq(farmMedia.farmId, farmId), eq(farmMedia.isCover, true)));
  await tx.update(farmMedia).set({ isCover: true }).where(eq(farmMedia.id, photoId));
  return 'ok';
}

type CoverRow = {
  farm_id: string;
  photo_id: string | null;
  gallery_id: string;
  caption: string | null;
  filename: string;
  upload_id: string;
};

/** Linha da capa: a foto, a galeria dela, a legenda e o envio de onde saem as URLs. */
interface ResolvedCover {
  row: CoverRow;
  upload: UploadRow;
}

/**
 * A capa de cada fazenda dada (já recortada pelo escopo): a foto marcada; senão a primeira foto da
 * primeira galeria que tem foto, por `(display_order, id)` de cada uma; sem foto, nada. Uma consulta
 * com `LATERAL ... LIMIT 1` por fazenda, que anda pelo índice da capa e pelo
 * `(gallery_id, display_order, id)`, em vez de ordenar todas as fotos. A lista e a ficha leem daqui.
 */
async function resolveCovers(tx: Transaction, farmIds: readonly string[]): Promise<ResolvedCover[]> {
  if (farmIds.length === 0) return [];
  const ids = sql.join(
    farmIds.map((id) => sql`(${id}::uuid)`),
    sql`, `,
  );
  const rows = await tx.execute<CoverRow>(sql`
    select f.id as farm_id,
           coalesce(chosen.id, derived.id) as photo_id,
           coalesce(chosen.gallery_id, derived.gallery_id) as gallery_id,
           coalesce(chosen.caption, derived.caption) as caption,
           coalesce(chosen.filename, derived.filename) as filename,
           coalesce(chosen.upload_id, derived.upload_id) as upload_id
    from (values ${ids}) as f(id)
    left join lateral (
      select media.id, media.gallery_id, media.caption, media.filename, media.upload_id
      from farm_media media
      where media.farm_id = f.id and media.is_cover
      limit 1
    ) chosen on true
    left join lateral (
      select first.id, first.gallery_id, first.caption, first.filename, first.upload_id
      from farm_galleries gallery
      cross join lateral (
        select media.id, media.gallery_id, media.caption, media.filename, media.upload_id
        from farm_media media
        where media.gallery_id = gallery.id and media.kind = 'photo'
        order by media.display_order, media.id
        limit 1
      ) first
      where gallery.farm_id = f.id
      order by gallery.display_order, gallery.id
      limit 1
    ) derived on true
  `);
  const found = rows.rows.filter((row) => row.photo_id !== null);
  if (found.length === 0) return [];
  const uploads = await tx
    .select()
    .from(storageUploads)
    .where(
      inArray(
        storageUploads.id,
        found.map((row) => row.upload_id),
      ),
    );
  const uploadById = new Map(uploads.map((upload) => [upload.id, upload]));
  return found.flatMap((row) => {
    const upload = uploadById.get(row.upload_id);
    return upload ? [{ row, upload }] : [];
  });
}

/** A capa de cada fazenda da página da lista, só com a `thumb` assinada. */
export async function farmCovers(
  tx: Transaction,
  storage: StorageBucket,
  farmIds: readonly string[],
): Promise<Map<string, { thumbUrl: string }>> {
  const covers = new Map<string, { thumbUrl: string }>();
  await Promise.all(
    (await resolveCovers(tx, farmIds)).map(async ({ row, upload }) => {
      const thumbUrl = await variantUrl(storage, upload, 'thumb', row.filename);
      if (thumbUrl) covers.set(row.farm_id, { thumbUrl });
    }),
  );
  return covers;
}

/**
 * A capa na ficha: a mesma escolha da lista, com o que a ficha precisa para mostrá-la grande e abri-la no
 * visualizador (a foto, a galeria, a legenda, `thumb` e `display`). Nula sem foto, ou se a URL não assina.
 */
export async function farmCoverDetail(tx: Transaction, storage: StorageBucket, farmId: string): Promise<FarmCover | null> {
  const [cover] = await resolveCovers(tx, [farmId]);
  if (!cover) return null;
  const { row, upload } = cover;
  const [thumbUrl, displayUrl] = await Promise.all([
    variantUrl(storage, upload, 'thumb', row.filename),
    variantUrl(storage, upload, 'display', row.filename),
  ]);
  if (!thumbUrl || !displayUrl) return null;
  return { photoId: row.photo_id!, galleryId: row.gallery_id, caption: row.caption, thumbUrl, displayUrl };
}
