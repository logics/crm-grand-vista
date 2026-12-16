// Travas da fazenda compartilhadas pelas escritas de galerias e fotos. Peça folha (importa só
// `@crm/db`, `src/authorization` e `scope.ts`): `galleries.ts` e `photos.ts` a usam sem formar ciclo.
import { farms, type Transaction } from '@crm/db';
import { and, eq } from 'drizzle-orm';
import type { EffectiveAccess } from '../../authorization/effective-access.js';
import { farmScopeOf } from './scope.js';

/** A fazenda no escopo, travada para escrita (`FOR NO KEY UPDATE`); falso é 404. É a primeira trava da ordem fazenda → galeria → fotos. */
export async function lockFarm(tx: Transaction, access: EffectiveAccess, farmId: string): Promise<boolean> {
  const [farm] = await tx
    .select({ id: farms.id })
    .from(farms)
    .where(and(eq(farms.id, farmId), farmScopeOf(access)))
    .for('no key update', { of: farms });
  return farm !== undefined;
}
