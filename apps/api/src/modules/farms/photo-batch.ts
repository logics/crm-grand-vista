import { createHash } from 'node:crypto';

// O lote de envio de fotos (`docs/specs/fase-1-fazendas-galerias.md`): as fotos de um mesmo
// `batchId`, na mesma galeria e do mesmo usuário, gravam com o mesmo `change_id` e viram uma
// entrada só no histórico.

/** Namespace do UUID versão 5 do `change_id` do lote. Fixo: mudá-lo muda o `change_id` de todo lote já gravado. */
export const GALLERY_BATCH_NAMESPACE = '4c1e8d3a-6f27-5b90-8a4e-2d7f91c0b6e3';

/** UUID versão 5 (RFC 4122): SHA-1 dos 16 bytes do namespace seguidos do nome. */
export function uuidv5(name: string, namespace: string): string {
  const hash = createHash('sha1')
    .update(Buffer.from(namespace.replaceAll('-', ''), 'hex'))
    .update(name)
    .digest();
  hash[6] = (hash[6]! & 0x0f) | 0x50;
  hash[8] = (hash[8]! & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export interface PhotoBatchScope {
  tenantId: string;
  userId: string;
  farmId: string;
  galleryId: string;
  batchId: string;
}

/**
 * O `change_id` do lote, derivado no servidor. O array serializado impede a colisão na fronteira
 * entre os ids, e o usuário entra no hash para ninguém enxertar fotos no save de outra pessoa
 * (o `change_id` aparece na rota do histórico).
 */
export function batchChangeId({ tenantId, userId, farmId, galleryId, batchId }: PhotoBatchScope): string {
  return uuidv5(JSON.stringify([tenantId, userId, farmId, galleryId, batchId]), GALLERY_BATCH_NAMESPACE);
}
