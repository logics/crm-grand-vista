import { DEFAULT_BAG_WEIGHT_KG } from '@crm/shared';
import { sql } from 'drizzle-orm';
import { boolean, check, numeric, pgTable } from 'drizzle-orm/pg-core';
import { tenantIsolationPolicy } from './tenant-scope.js';
import { uniqueVocabularyName, vocabularyColumns } from './vocabulary.js';

/** Cultura plantada ou criada na fazenda: cadastro auxiliar de ordem alfabética. */
export const crops = pgTable(
  'crops',
  {
    ...vocabularyColumns(),
    /** Negociada em saca: só essas servem de cultura de referência do valor em sacas. */
    tradedInBags: boolean('traded_in_bags').notNull().default(true),
    /** Quilos da saca desta cultura; trava quando a cultura entra em uso (`modules/settings` da API). */
    bagWeightKg: numeric('bag_weight_kg', { precision: 6, scale: 2 }).notNull().default(DEFAULT_BAG_WEIGHT_KG),
  },
  (table) => [
    uniqueVocabularyName('crops', table),
    check('crops_bag_weight_kg_check', sql`${table.bagWeightKg} > 0`),
    tenantIsolationPolicy(),
  ],
);
