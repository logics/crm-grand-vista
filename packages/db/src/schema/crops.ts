import { boolean, pgTable } from 'drizzle-orm/pg-core';
import { tenantIsolationPolicy } from './tenant-scope.js';
import { uniqueVocabularyName, vocabularyColumns } from './vocabulary.js';

/** Cultura plantada ou criada na fazenda: cadastro auxiliar de ordem alfabética. */
export const crops = pgTable(
  'crops',
  {
    ...vocabularyColumns(),
    /** Negociada em saca de 60 kg: só essas servem de cultura de referência do valor em sacas. */
    tradedInBags: boolean('traded_in_bags').notNull().default(true),
  },
  (table) => [uniqueVocabularyName('crops', table), tenantIsolationPolicy()],
);
