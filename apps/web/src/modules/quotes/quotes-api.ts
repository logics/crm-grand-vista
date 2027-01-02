import {
  type CreateQuoteInput,
  type ExistingQuote,
  type ListPage,
  type Quote,
  type QuoteListQuery,
  QUOTE_TAKEN_MESSAGE,
} from '@crm/shared';
import { FormSubmitError } from '@crm/ui';
import { api } from '../../lib/api.js';

// Chamadas da API de cotações (`/e/:tenant/quotes`). As recusas que o diálogo
// trata: a repetição, com a cotação já lançada, e a de um campo, num
// `FormSubmitError` com o nome dele.

export class QuoteTakenError extends FormSubmitError {
  constructor(readonly existing: ExistingQuote) {
    super(QUOTE_TAKEN_MESSAGE);
    this.name = 'QuoteTakenError';
  }
}

interface ErrorBody {
  error?: { message?: string; field?: keyof CreateQuoteInput; existing?: ExistingQuote };
}

export async function fetchQuotes(slug: string, query: QuoteListQuery): Promise<ListPage<Quote>> {
  const response = await api.e[':tenant'].quotes.$get({
    param: { tenant: slug },
    query: {
      page: String(query.page),
      pageSize: String(query.pageSize),
      ...(query.q ? { q: query.q } : {}),
      ...(query.sort ? { sort: query.sort } : {}),
      ...(query.cropId?.length ? { cropId: query.cropId.join(',') } : {}),
      ...(query.tradingPostId?.length ? { tradingPostId: query.tradingPostId.join(',') } : {}),
      ...(query.dateFrom ? { dateFrom: query.dateFrom } : {}),
      ...(query.dateTo ? { dateTo: query.dateTo } : {}),
    },
  });
  if (!response.ok) throw new Error(`Falha ao listar as cotações: HTTP ${response.status}.`);
  return (await response.json()) as ListPage<Quote>;
}

export async function createQuote(slug: string, json: CreateQuoteInput): Promise<Quote> {
  const response = await api.e[':tenant'].quotes.$post({ param: { tenant: slug }, json });
  if (response.status === 201) return (await response.json()) as Quote;

  const { error } = ((await response.json().catch(() => null)) ?? {}) as ErrorBody;
  if (error?.existing) throw new QuoteTakenError(error.existing);
  if (error?.field && error.message) throw new FormSubmitError(error.message, { [error.field]: error.message });
  throw new Error(`Falha ao lançar a cotação: HTTP ${response.status}.`);
}
