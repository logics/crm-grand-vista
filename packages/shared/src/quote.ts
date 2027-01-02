// Cotação (`crop_quotes`): o preço da saca de uma cultura, numa praça, num dia.
import { z } from 'zod';
import { positiveDecimalSchema } from './decimal-schema.js';
import { MONEY_SCALE } from './decimal.js';
import { commaListSchema } from './farm.js';
import { listPageSchema, listQuerySchema } from './listing.js';

export const QUOTE_CROP_REQUIRED_MESSAGE = 'Escolha a cultura.';
export const QUOTE_CROP_UNKNOWN_MESSAGE = 'Cultura inválida.';
export const QUOTE_CROP_INACTIVE_MESSAGE = 'A cultura escolhida está inativa.';
export const QUOTE_CROP_NOT_TRADED_IN_BAGS_MESSAGE = 'Esta cultura não é negociada em saca. Escolha outra.';
export const QUOTE_TRADING_POST_REQUIRED_MESSAGE = 'Escolha a praça.';
export const QUOTE_TRADING_POST_UNKNOWN_MESSAGE = 'Praça inválida.';
export const QUOTE_TRADING_POST_INACTIVE_MESSAGE = 'A praça escolhida está inativa.';
export const QUOTE_DATE_REQUIRED_MESSAGE = 'Informe a data da cotação.';
export const QUOTE_FUTURE_DATE_MESSAGE = 'A data da cotação não pode ser futura.';
export const QUOTE_TAKEN_MESSAGE = 'Já existe cotação desta cultura nesta praça e data.';
export const QUOTE_PERIOD_INVERTED_MESSAGE = 'A data final não pode ser anterior à inicial.';
export const QUOTE_DATE_TOO_OLD_MESSAGE = 'A data da cotação não pode ser anterior a 01/01/1900.';

/**
 * Primeiro dia que o lançamento e o filtro de período aceitam, o mesmo do `DatePicker`.
 * Não há máximo no filtro: o formato `aaaa-mm-dd` para em 9999-12-31, que o banco guarda.
 */
export const QUOTE_MIN_DATE = '1900-01-01';

/** Dias civis em `aaaa-mm-dd` se comparam como texto. */
const sinceMinDate = (date: z.ZodISODate, message: string) => date.refine((day) => day >= QUOTE_MIN_DATE, { error: message });

const filterDate = (message: string) => sinceMinDate(z.iso.date({ error: message }), message).optional();

/** Campo vazio (ausente, `null` ou `""`) pede o preenchimento; o resto é valor inválido. */
const emptyOr =
  (required: string, invalid: string) =>
  ({ input }: { input?: unknown }) =>
    input ? invalid : required;

/** Corpo do `POST`. Cultura, praça e data futura são conferidas no serviço. */
export const createQuoteSchema = z.object({
  cropId: z.uuid({ error: emptyOr(QUOTE_CROP_REQUIRED_MESSAGE, QUOTE_CROP_UNKNOWN_MESSAGE) }),
  tradingPostId: z.uuid({ error: emptyOr(QUOTE_TRADING_POST_REQUIRED_MESSAGE, QUOTE_TRADING_POST_UNKNOWN_MESSAGE) }),
  quoteDate: sinceMinDate(
    z.iso.date({ error: emptyOr(QUOTE_DATE_REQUIRED_MESSAGE, 'Data da cotação inválida.') }),
    QUOTE_DATE_TOO_OLD_MESSAGE,
  ),
  /** Reais por saca, no peso da cultura. */
  pricePerBag: positiveDecimalSchema(
    14,
    MONEY_SCALE,
    'Informe o preço da saca.',
    'Preço da saca inválido.',
    'O preço da saca deve ser maior que zero.',
  ),
});

export type CreateQuoteInput = z.infer<typeof createQuoteSchema>;

export const QUOTE_SORT_FIELDS = ['quoteDate', 'cropName', 'tradingPostName', 'pricePerBag'] as const;

export type QuoteSortField = (typeof QUOTE_SORT_FIELDS)[number];

/** Parâmetros da lista: o mesmo schema na rota e na URL do front. */
export const quoteListQuerySchema = listQuerySchema({
  sortable: QUOTE_SORT_FIELDS,
  filters: {
    cropId: commaListSchema(z.uuid({ error: QUOTE_CROP_UNKNOWN_MESSAGE }), QUOTE_CROP_UNKNOWN_MESSAGE).optional(),
    tradingPostId: commaListSchema(
      z.uuid({ error: QUOTE_TRADING_POST_UNKNOWN_MESSAGE }),
      QUOTE_TRADING_POST_UNKNOWN_MESSAGE,
    ).optional(),
    dateFrom: filterDate('Data inicial inválida.'),
    dateTo: filterDate('Data final inválida.'),
  },
}).superRefine((query, ctx) => {
  if (query.dateFrom && query.dateTo && query.dateFrom > query.dateTo) {
    ctx.addIssue({ code: 'custom', path: ['dateTo'], message: QUOTE_PERIOD_INVERTED_MESSAGE });
  }
});

export type QuoteListQuery = z.output<typeof quoteListQuerySchema>;

export const quoteSchema = z.object({
  id: z.uuid(),
  crop: z.object({ id: z.uuid(), name: z.string(), bagWeightKg: z.string() }),
  tradingPost: z.object({ id: z.uuid(), name: z.string() }),
  /** Dia civil, `aaaa-mm-dd`. */
  quoteDate: z.iso.date(),
  pricePerBag: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type Quote = z.infer<typeof quoteSchema>;

export const quotePageSchema = listPageSchema(quoteSchema);

/** A cotação já lançada, como o 409 da repetição a devolve. */
export const existingQuoteSchema = z.object({ id: z.uuid(), pricePerBag: z.string() });

export type ExistingQuote = z.infer<typeof existingQuoteSchema>;
