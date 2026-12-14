import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { id, timestamps } from './columns.js';
import { farms } from './farms.js';
import { tenantId, tenantIsolationPolicy } from './tenant-scope.js';

/**
 * Galeria da fazenda: o agrupamento das fotos (Sede, Lavoura, Represa…). O nome é
 * único na fazenda sem distinguir caixa nem acento: a garantia é do índice
 * (`normalize_text`), nunca de uma consulta antes do insert. `UNIQUE (farm_id, id)`
 * é o alvo da chave estrangeira composta das fotos.
 */
export const farmGalleries = pgTable(
  'farm_galleries',
  {
    id: id(),
    tenantId: tenantId(),
    farmId: uuid('farm_id')
      .notNull()
      .references(() => farms.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    displayOrder: integer('display_order').notNull().default(0),
    ...timestamps,
  },
  (t) => [
    check('farm_galleries_name_length_check', sql`char_length(${t.name}) between 1 and 80`),
    unique('farm_galleries_farm_id_id_unique').on(t.farmId, t.id),
    uniqueIndex('farm_galleries_farm_id_name_unique').on(t.farmId, sql`normalize_text(${t.name})`),
    index('farm_galleries_farm_id_order_idx').on(t.farmId, t.displayOrder, t.id),
    tenantIsolationPolicy(),
  ],
);
