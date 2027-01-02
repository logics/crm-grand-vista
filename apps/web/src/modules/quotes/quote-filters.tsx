import type { quoteListQuerySchema, VocabularyKey } from '@crm/shared';
import { DateRangePicker, Field } from '@crm/ui';
import { filterWidth } from '../../listing/filter-width.js';
import type { ListQueryState } from '../../listing/list-query.js';
import { VocabularyField } from '../settings/vocabulary-field.js';

// Filtros da lista de cotações: cultura, praça e período, todos na URL.

type QuoteList = ListQueryState<typeof quoteListQuerySchema>;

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
  return (
    <div className="order-last flex basis-full flex-wrap items-end gap-4">
      <EntryFilter
        label="Cultura"
        vocabulary="crops"
        className={filterWidth.medium}
        value={query.cropId}
        onChange={(cropId) => update({ cropId })}
      />
      <EntryFilter
        label="Praça"
        vocabulary="trading-posts"
        className={filterWidth.region}
        value={query.tradingPostId}
        onChange={(tradingPostId) => update({ tradingPostId })}
      />
      <Field label="Período" className={filterWidth.wide}>
        <DateRangePicker
          size="sm"
          placeholder={['De', 'Até']}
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
