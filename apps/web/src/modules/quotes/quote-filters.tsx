import { businessDateOf, FIELD_REGISTRY, QUOTE_MIN_DATE, type quoteListQuerySchema, type VocabularyKey } from '@crm/shared';
import { DateRangePicker, Field } from '@crm/ui';
import { useMemo, useState } from 'react';
import { filterWidth } from '../../listing/filter-width.js';
import type { ListQueryState } from '../../listing/list-query.js';
import { VocabularyField } from '../settings/vocabulary-field.js';

// Filtros da lista de cotações: cultura, praça e período, todos na URL.

type QuoteList = ListQueryState<typeof quoteListQuerySchema>;

const FIELDS = FIELD_REGISTRY.crop_quotes.fields;

/** O `Date` local de um dia `aaaa-mm-dd`, que o seletor pede; ao meio-dia, longe da virada do horário de verão. */
const localDay = (iso: string) => new Date(`${iso}T12:00:00`);

const BEFORE_MIN_DATE = { before: localDay(QUOTE_MIN_DATE) };

function EntryFilter({
  label,
  vocabulary,
  className,
  value,
  onChange,
}: {
  label: string;
  vocabulary: VocabularyKey;
  className: string;
  value: string[] | undefined;
  onChange: (ids: string[] | undefined) => void;
}) {
  return (
    <Field label={label} className={className}>
      <VocabularyField
        vocabulary={vocabulary}
        mode="filter"
        multiple
        size="sm"
        aria-label={label}
        value={value ?? []}
        onChange={(entries) => onChange(entries.length ? entries.map((entry) => entry.id) : undefined)}
      />
    </Field>
  );
}

export function QuoteFilters({ list }: { list: QuoteList }) {
  const { query, update } = list;
  // os atalhos contam do dia de Brasília, o mesmo do lançamento; relido no foco, para a tela aberta na virada
  const [today, setToday] = useState(() => businessDateOf(new Date()));
  const todayDate = useMemo(() => localDay(today), [today]);
  return (
    <div
      className="order-last flex min-w-0 basis-full flex-wrap items-end gap-4"
      onFocus={() => setToday(businessDateOf(new Date()))}
    >
      <EntryFilter
        label={FIELDS.crop_id.label}
        vocabulary="crops"
        className={filterWidth.medium}
        value={query.cropId}
        onChange={(cropId) => update({ cropId })}
      />
      <EntryFilter
        label={FIELDS.trading_post_id.label}
        vocabulary="trading-posts"
        className={filterWidth.region}
        value={query.tradingPostId}
        onChange={(tradingPostId) => update({ tradingPostId })}
      />
      <Field label="Período" className={filterWidth.wide}>
        <DateRangePicker
          size="sm"
          placeholder={['De', 'Até']}
          today={todayDate}
          disabledDates={BEFORE_MIN_DATE}
          value={{
            ...(query.dateFrom && { from: query.dateFrom }),
            ...(query.dateTo && { to: query.dateTo }),
          }}
          onChange={(range) => update({ dateFrom: range.from, dateTo: range.to })}
        />
      </Field>
    </div>
  );
}
