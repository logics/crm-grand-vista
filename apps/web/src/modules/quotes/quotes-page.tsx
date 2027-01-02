import { FIELD_REGISTRY, formatFieldValue, formatMoney, type Quote, quoteListQuerySchema } from '@crm/shared';
import { Button, Card } from '@crm/ui';
import { useState } from 'react';
import { type ListColumn, ListPage } from '../../listing/list-page.js';
import { PageHeader } from '../../shell/page-header.js';
import { useCan } from '../../shell/tenant-access.js';
import { bagLabel } from './bag-label.js';
import { QuoteDialog } from './quote-dialog.js';
import { QuoteFilters } from './quote-filters.js';
import { fetchQuotes } from './quotes-api.js';

// Cotações: o preço da saca por cultura, praça e dia. Todo usuário da empresa
// vê; lança quem tem `configuracoes.gerenciar`.

const FIELDS = FIELD_REGISTRY.crop_quotes.fields;

const dateText = (quote: Quote) => formatFieldValue(FIELDS.quote_date, quote.quoteDate);

/** O preço com o peso da saca, sem o qual o número não se compara. */
const price = (quote: Quote) => (
  <>
    <span className="font-medium whitespace-nowrap">{formatMoney(quote.pricePerBag)}</span>
    <span className="block text-xs text-text-muted">{bagLabel(quote.crop.bagWeightKg)}</span>
  </>
);

const COLUMNS: ListColumn<Quote>[] = [
  { key: 'quoteDate', label: FIELDS.quote_date.label, sortable: true, render: dateText },
  { key: 'cropName', label: FIELDS.crop_id.label, sortable: true, strong: true, render: (quote) => quote.crop.name },
  { key: 'tradingPostName', label: FIELDS.trading_post_id.label, sortable: true, render: (quote) => quote.tradingPost.name },
  { key: 'pricePerBag', label: FIELDS.price_per_bag.label, sortable: true, align: 'right', render: price },
];

const card = (quote: Quote) => (
  <Card>
    <div className="flex items-start justify-between gap-4">
      <div className="flex min-w-0 flex-col gap-1">
        <span className="font-semibold text-text-heading">{quote.crop.name}</span>
        <span className="text-sm text-text-body">{quote.tradingPost.name}</span>
        <span className="text-xs text-text-muted">{dateText(quote)}</span>
      </div>
      <div className="text-right text-sm text-text-body">{price(quote)}</div>
    </div>
  </Card>
);

export function QuotesPage() {
  const canManage = useCan('configuracoes.gerenciar');
  const [launching, setLaunching] = useState(false);
  const launch = canManage && (
    <Button icon="plus" onClick={() => setLaunching(true)}>
      Lançar cotação
    </Button>
  );

  return (
    <div className="flex flex-col gap-gap-shell max-mobile:gap-gap-shell-mobile">
      <PageHeader title="Cotações" action={launch || undefined} />
      <ListPage
        schema={quoteListQuerySchema}
        queryKey={['quotes']}
        fetchPage={fetchQuotes}
        columns={COLUMNS}
        renderCard={card}
        searchPlaceholder="Buscar praça ou cultura"
        empty={{
          icon: 'trending-up',
          title: 'Nenhuma cotação lançada',
          description: 'As cotações lançadas aparecem aqui.',
          action: launch || undefined,
        }}
      >
        {(list) => <QuoteFilters list={list} />}
      </ListPage>
      {canManage && <QuoteDialog open={launching} onOpenChange={setLaunching} />}
    </div>
  );
}
