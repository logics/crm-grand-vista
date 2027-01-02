import { describe, expect, it } from 'vitest';
import { createQuoteSchema, QUOTE_DATE_TOO_OLD_MESSAGE, QUOTE_MIN_DATE, quoteListQuerySchema } from '../src/quote.js';

const ID = '00000000-0000-4000-8000-000000000001';
const body = (quoteDate: string) => ({ cropId: ID, tradingPostId: ID, quoteDate, pricePerBag: '100' });
const firstMessage = (quoteDate: string) => createQuoteSchema.safeParse(body(quoteDate)).error?.issues[0]?.message;

describe('cotação: a data mínima', () => {
  it('é 01/01/1900', () => {
    expect(QUOTE_MIN_DATE).toBe('1900-01-01');
  });

  it.each(['1899-12-31', '0026-01-05', '0000-01-01'])('o lançamento recusa %s', (quoteDate) => {
    expect(firstMessage(quoteDate)).toBe(QUOTE_DATE_TOO_OLD_MESSAGE);
  });

  it.each(['1900-01-01', '2027-01-04'])('o lançamento aceita %s', (quoteDate) => {
    expect(createQuoteSchema.safeParse(body(quoteDate)).success).toBe(true);
  });

  it.each([
    ['dateFrom', 'Data inicial inválida.'],
    ['dateTo', 'Data final inválida.'],
  ])('o filtro %s recusa data anterior e aceita a própria', (key, message) => {
    for (const date of ['1899-12-31', '0000-01-01']) {
      const result = quoteListQuerySchema.safeParse({ [key]: date });

      expect(result.error?.issues.map((issue) => [issue.path[0], issue.message])).toEqual([[key, message]]);
    }
    expect(quoteListQuerySchema.safeParse({ [key]: '1900-01-01' }).success).toBe(true);
  });
});
