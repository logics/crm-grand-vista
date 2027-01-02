import { sql } from 'drizzle-orm';
import { check, date, index, numeric, pgTable, unique, uuid } from 'drizzle-orm/pg-core';
import { id, timestamps } from './columns.js';
import { crops } from './crops.js';
import { tenantId, tenantIsolationPolicy } from './tenant-scope.js';
import { tradingPosts } from './trading-posts.js';

/** Cotação: o preço da saca de uma cultura, numa praça, num dia civil. */
export const cropQuotes = pgTable(
  'crop_quotes',
  {
    id: id(),
    tenantId: tenantId(),
    cropId: uuid('crop_id')
      .notNull()
      .references(() => crops.id, { onDelete: 'restrict' }),
    tradingPostId: uuid('trading_post_id')
      .notNull()
      .references(() => tradingPosts.id, { onDelete: 'restrict' }),
    quoteDate: date('quote_date').notNull(),
    /** Reais por saca, no peso da cultura. */
    pricePerBag: numeric('price_per_bag', { precision: 16, scale: 2 }).notNull(),
    ...timestamps,
  },
  (table) => [
    // Uma cotação por cultura, praça e data na empresa.
    unique('crop_quotes_tenant_id_crop_post_date_unique').on(table.tenantId, table.cropId, table.tradingPostId, table.quoteDate),
    // `DESC` com os nulos no começo, como o `order by ... desc` das consultas: com o
    // `NULLS LAST` que o Drizzle gera por padrão, o índice não serve à ordem.
    // A cotação vigente de uma cultura numa praça.
    index('crop_quotes_tenant_id_crop_post_date_idx').on(
      table.tenantId,
      table.cropId,
      table.tradingPostId,
      table.quoteDate.desc().nullsFirst(),
    ),
    // A lista, da mais recente para a mais antiga.
    index('crop_quotes_tenant_id_quote_date_idx').on(table.tenantId, table.quoteDate.desc().nullsFirst(), table.id),
    check('crop_quotes_price_per_bag_check', sql`${table.pricePerBag} > 0`),
    tenantIsolationPolicy(),
  ],
);
