// Cotações: a lista e o lançamento. Recebe a transação escopada na empresa ativa
// (a que a rota abre por `withTenant`) e o dia de hoje, calculado uma vez por
// requisição: nada aqui lê o relógio nem o `current_date` do banco.
import { auditedWrites, cropQuotes, crops, normalizedText, tradingPosts, type AuditActor, type Transaction } from '@crm/db';
import {
  QUOTE_CROP_INACTIVE_MESSAGE,
  QUOTE_CROP_NOT_TRADED_IN_BAGS_MESSAGE,
  QUOTE_CROP_UNKNOWN_MESSAGE,
  QUOTE_FUTURE_DATE_MESSAGE,
  QUOTE_TAKEN_MESSAGE,
  QUOTE_TRADING_POST_INACTIVE_MESSAGE,
  QUOTE_TRADING_POST_UNKNOWN_MESSAGE,
  type CreateQuoteInput,
  type ExistingQuote,
  type ListPage,
  type Quote,
  type QuoteListQuery,
} from '@crm/shared';
import { and, eq, gte, inArray, lte, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { withoutDataScope } from '../../authorization/data-scope.js';
import { defineList, escapeLike, paginatedQuery } from '../../listing/query.js';

type QuoteRow = typeof cropQuotes.$inferSelect;

/** Nome da entrada do cadastro que a cotação referencia, na ordem do português. */
const referencedName = (catalog: typeof crops | typeof tradingPosts, column: AnyPgColumn): SQL =>
  sql`(select ${catalog.name} from ${catalog} where ${catalog.id} = ${column}) collate "pt-BR-x-icu"`;

const quoteList = defineList({
  table: cropQuotes,
  sortable: {
    quoteDate: cropQuotes.quoteDate,
    cropName: referencedName(crops, cropQuotes.cropId),
    tradingPostName: referencedName(tradingPosts, cropQuotes.tradingPostId),
    pricePerBag: cropQuotes.pricePerBag,
  },
  defaultSort: '-quoteDate',
  // `q` não procura na própria cotação: só nos nomes de praça e cultura (`searchByName`).
  searchable: [],
});

/** A busca da lista, pelo nome da praça ou da cultura, sem diferenciar acento nem maiúsculas. */
function searchByName(q: string | undefined): SQL[] {
  if (q === undefined) return [];
  const pattern = `%${escapeLike(q)}%`;
  return [
    { catalog: crops, column: cropQuotes.cropId },
    { catalog: tradingPosts, column: cropQuotes.tradingPostId },
  ].map(
    ({ catalog, column }) =>
      sql`exists (select 1 from ${catalog} where ${catalog.id} = ${column} and ${normalizedText(catalog.name)} like ${normalizedText(pattern)})`,
  );
}

/** Cultura e praça das linhas em uma consulta por cadastro, qualquer que seja o tamanho da página. */
async function toQuotes(tx: Transaction, rows: readonly QuoteRow[]): Promise<Quote[]> {
  if (rows.length === 0) return [];
  const cropRows = await tx
    .select({ id: crops.id, name: crops.name, bagWeightKg: crops.bagWeightKg })
    .from(crops)
    .where(inArray(crops.id, [...new Set(rows.map((row) => row.cropId))]));
  const postRows = await tx
    .select({ id: tradingPosts.id, name: tradingPosts.name })
    .from(tradingPosts)
    .where(inArray(tradingPosts.id, [...new Set(rows.map((row) => row.tradingPostId))]));
  const cropById = new Map(cropRows.map((crop) => [crop.id, crop]));
  const postById = new Map(postRows.map((post) => [post.id, post]));

  return rows.map((row) => ({
    id: row.id,
    crop: cropById.get(row.cropId)!,
    tradingPost: postById.get(row.tradingPostId)!,
    quoteDate: row.quoteDate,
    pricePerBag: row.pricePerBag,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }));
}

export async function listQuotes(tx: Transaction, query: QuoteListQuery): Promise<ListPage<Quote>> {
  const page = await paginatedQuery(tx, quoteList, query, {
    scope: withoutDataScope,
    filters: [
      query.cropId ? inArray(cropQuotes.cropId, query.cropId) : undefined,
      query.tradingPostId ? inArray(cropQuotes.tradingPostId, query.tradingPostId) : undefined,
      query.dateFrom ? gte(cropQuotes.quoteDate, query.dateFrom) : undefined,
      query.dateTo ? lte(cropQuotes.quoteDate, query.dateTo) : undefined,
    ],
    searchAlso: searchByName(query.q),
  });
  return { ...page, items: await toQuotes(tx, page.items) };
}

/** Recusa de regra (400), no campo que a causou. */
export interface QuoteRejection {
  rejected: string;
  field: 'cropId' | 'tradingPostId' | 'quoteDate';
}

/** Já há cotação desta cultura, praça e data (409). */
export class QuoteTakenError extends Error {
  constructor(readonly existing: ExistingQuote) {
    super(QUOTE_TAKEN_MESSAGE);
    this.name = 'QuoteTakenError';
  }
}

type QuoteKey = Pick<CreateQuoteInput, 'cropId' | 'tradingPostId' | 'quoteDate'>;

export async function findQuoteByKey(tx: Transaction, key: QuoteKey): Promise<ExistingQuote | null> {
  const [row] = await tx
    .select({ id: cropQuotes.id, pricePerBag: cropQuotes.pricePerBag })
    .from(cropQuotes)
    .where(
      and(
        eq(cropQuotes.cropId, key.cropId),
        eq(cropQuotes.tradingPostId, key.tradingPostId),
        eq(cropQuotes.quoteDate, key.quoteDate),
      ),
    );
  return row ?? null;
}

/**
 * Cultura e praça são da empresa ativa (FK não passa pelo RLS: quem recorta é a
 * consulta), estão ativas, a cultura é negociada em saca e a data não é futura.
 *
 * As duas leituras travam a linha (`for share`) até a gravação: desativação ou
 * exclusão em curso é esperada e vale, e a que vier depois espera o lançamento.
 * Escrita em cadastro trava uma linha só, então a ordem cultura, praça não gera impasse.
 */
async function quoteRefusal(tx: Transaction, input: CreateQuoteInput, today: string): Promise<QuoteRejection | null> {
  const [crop] = await tx
    .select({ active: crops.active, tradedInBags: crops.tradedInBags })
    .from(crops)
    .where(eq(crops.id, input.cropId))
    .for('share');
  if (!crop) return { rejected: QUOTE_CROP_UNKNOWN_MESSAGE, field: 'cropId' };
  if (!crop.active) return { rejected: QUOTE_CROP_INACTIVE_MESSAGE, field: 'cropId' };
  if (!crop.tradedInBags) return { rejected: QUOTE_CROP_NOT_TRADED_IN_BAGS_MESSAGE, field: 'cropId' };

  const [post] = await tx
    .select({ active: tradingPosts.active })
    .from(tradingPosts)
    .where(eq(tradingPosts.id, input.tradingPostId))
    .for('share');
  if (!post) return { rejected: QUOTE_TRADING_POST_UNKNOWN_MESSAGE, field: 'tradingPostId' };
  if (!post.active) return { rejected: QUOTE_TRADING_POST_INACTIVE_MESSAGE, field: 'tradingPostId' };

  // Dias civis em `aaaa-mm-dd` se comparam como texto.
  return input.quoteDate > today ? { rejected: QUOTE_FUTURE_DATE_MESSAGE, field: 'quoteDate' } : null;
}

export async function createQuote(
  tx: Transaction,
  actor: AuditActor & { tenantId: string },
  input: CreateQuoteInput,
  today: string,
): Promise<Quote | QuoteRejection> {
  const refusal = await quoteRefusal(tx, input, today);
  if (refusal) return refusal;

  const existing = await findQuoteByKey(tx, input);
  if (existing) throw new QuoteTakenError(existing);

  const row = await auditedWrites(tx, actor).insert(cropQuotes, { ...input, tenantId: actor.tenantId });
  const [quote] = await toQuotes(tx, [row as QuoteRow]);
  return quote!;
}
