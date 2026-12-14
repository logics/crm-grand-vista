// Galerias da fazenda (`docs/specs/fase-1-fazendas-galerias.md`): listar, criar, renomear,
// reordenar e apagar. Toda escrita trava primeiro a fazenda (`FOR NO KEY UPDATE`) e depois a
// galeria afetada: a ordem fixa de toda a fatia (fazenda → galerias → fotos).
import { auditedWrites, farmGalleries, farms, type AuditActor, type Transaction } from '@crm/db';
import {
  FARM_GALLERIES_LIMIT,
  FARM_GALLERY_LIMIT_MESSAGE,
  FARM_GALLERY_ORDER_MISMATCH_MESSAGE,
  type FarmGallery,
  type FarmGalleryList,
} from '@crm/shared';
import { and, asc, count, eq, sql } from 'drizzle-orm';
import type { EffectiveAccess } from '../../authorization/effective-access.js';
import { farmScopeOf } from './scope.js';
import type { FarmRejection } from './service.js';

/** Nome da restrição única do nome: a rota reconhece o 409 por ele, não pela tabela (que tem outra `UNIQUE`). */
export const FARM_GALLERY_NAME_INDEX = 'farm_galleries_farm_id_name_unique';

type Actor = AuditActor & { tenantId: string };
type GalleryRow = typeof farmGalleries.$inferSelect;

/** As fotos chegam com a fatia seguinte: por ora a contagem é 0 e não há prévia. */
const serialize = (row: Pick<GalleryRow, 'id' | 'name'>): FarmGallery => ({
  id: row.id,
  name: row.name,
  photoCount: 0,
  preview: null,
});

/** A fazenda no escopo, travada para escrita; nulo é 404. */
async function lockFarm(tx: Transaction, access: EffectiveAccess, farmId: string): Promise<boolean> {
  const [farm] = await tx
    .select({ id: farms.id })
    .from(farms)
    .where(and(eq(farms.id, farmId), farmScopeOf(access)))
    .for('no key update', { of: farms });
  return farm !== undefined;
}

/** As galerias da fazenda na ordem do índice `(farm_id, display_order, id)`. A fazenda já foi conferida no escopo. */
export async function listFarmGalleries(tx: Transaction, farmId: string): Promise<FarmGalleryList> {
  const rows = await tx
    .select()
    .from(farmGalleries)
    .where(eq(farmGalleries.farmId, farmId))
    .orderBy(asc(farmGalleries.displayOrder), asc(farmGalleries.id));
  return { items: rows.map(serialize) };
}

/**
 * Cria a galeria no fim. O teto é contado sob a trava da fazenda; o nome repetido não é
 * conferido aqui: a violação do índice único sobe e a rota a traduz em 409.
 */
export async function createFarmGallery(
  tx: Transaction,
  actor: Actor,
  access: EffectiveAccess,
  farmId: string,
  name: string,
): Promise<FarmGallery | 'not-found' | FarmRejection> {
  if (!(await lockFarm(tx, access, farmId))) return 'not-found';
  const [totals] = await tx
    .select({ total: count(), last: sql<number | null>`max(${farmGalleries.displayOrder})` })
    .from(farmGalleries)
    .where(eq(farmGalleries.farmId, farmId));
  if ((totals?.total ?? 0) >= FARM_GALLERIES_LIMIT) return { rejected: FARM_GALLERY_LIMIT_MESSAGE, field: 'name' };
  const created = await auditedWrites(tx, actor).insert(farmGalleries, {
    tenantId: actor.tenantId,
    farmId,
    name,
    displayOrder: (totals?.last ?? -1) + 1,
  });
  return serialize(created);
}

/** Renomeia; sem mudança efetiva (o mesmo texto), nada é escrito e o histórico não ganha entrada. */
export async function renameFarmGallery(
  tx: Transaction,
  actor: Actor,
  access: EffectiveAccess,
  farmId: string,
  galleryId: string,
  name: string,
): Promise<FarmGallery | 'not-found'> {
  if (!(await lockFarm(tx, access, farmId))) return 'not-found';
  const [current] = await tx
    .select()
    .from(farmGalleries)
    .where(and(eq(farmGalleries.id, galleryId), eq(farmGalleries.farmId, farmId)))
    .for('update');
  if (!current) return 'not-found';
  if (current.name === name) return serialize(current);
  await auditedWrites(tx, actor).update(farmGalleries, { name }, eq(farmGalleries.id, galleryId));
  return serialize({ id: galleryId, name });
}

/**
 * Grava a nova ordem: a lista completa, igual ao conjunto atual (senão 400). Regrava
 * `display_order` só do que mudou, sem entrada de auditoria. Todas as galerias da fazenda são travadas, em ordem.
 */
export async function reorderFarmGalleries(
  tx: Transaction,
  actor: Actor,
  access: EffectiveAccess,
  farmId: string,
  ids: readonly string[],
): Promise<'ok' | 'not-found' | FarmRejection> {
  if (!(await lockFarm(tx, access, farmId))) return 'not-found';
  const current = await tx
    .select({ id: farmGalleries.id, displayOrder: farmGalleries.displayOrder })
    .from(farmGalleries)
    .where(eq(farmGalleries.farmId, farmId))
    .orderBy(asc(farmGalleries.displayOrder), asc(farmGalleries.id))
    .for('update');
  const known = new Set(current.map(({ id }) => id));
  const sameSet = ids.length === current.length && new Set(ids).size === ids.length && ids.every((id) => known.has(id));
  if (!sameSet) return { rejected: FARM_GALLERY_ORDER_MISMATCH_MESSAGE, field: 'ids' };

  // Sem `auditedWrites`: `display_order` é oculto no histórico, e uma linha de auditoria por
  // reordenação encheria a paginação do histórico de saves que nunca aparecem.
  const previous = new Map(current.map(({ id, displayOrder }) => [id, displayOrder]));
  for (const [position, id] of ids.entries()) {
    if (previous.get(id) !== position)
      await tx.update(farmGalleries).set({ displayOrder: position }).where(eq(farmGalleries.id, id));
  }
  return 'ok';
}

/** Apaga a galeria por escrita auditada (as fotos dela saem antes, na fatia das fotos). */
export async function removeFarmGallery(
  tx: Transaction,
  actor: Actor,
  access: EffectiveAccess,
  farmId: string,
  galleryId: string,
): Promise<'deleted' | 'not-found'> {
  if (!(await lockFarm(tx, access, farmId))) return 'not-found';
  const [current] = await tx
    .select({ id: farmGalleries.id })
    .from(farmGalleries)
    .where(and(eq(farmGalleries.id, galleryId), eq(farmGalleries.farmId, farmId)))
    .for('update');
  if (!current) return 'not-found';
  await auditedWrites(tx, actor).delete(farmGalleries, eq(farmGalleries.id, galleryId));
  return 'deleted';
}
