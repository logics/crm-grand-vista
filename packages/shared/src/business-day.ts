// O dia de negócio: o dia civil em Brasília, em `aaaa-mm-dd`. Não depende do
// relógio local de quem roda (processo ou aparelho) nem do `current_date` do banco.
import { BUSINESS_TIME_ZONE } from './listing.js';

const parts = new Intl.DateTimeFormat('en-US', {
  timeZone: BUSINESS_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** O dia de Brasília no instante dado. */
export function businessDateOf(instant: Date): string {
  const found = Object.fromEntries(parts.formatToParts(instant).map(({ type, value }) => [type, value]));
  return `${found.year}-${found.month}-${found.day}`;
}
