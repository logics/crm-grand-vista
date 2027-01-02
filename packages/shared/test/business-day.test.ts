import { afterEach, describe, expect, it, vi } from 'vitest';
import { businessDateOf } from '../src/business-day.js';

describe('businessDateOf', () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each(['America/Sao_Paulo', 'UTC', 'America/Rio_Branco', 'Asia/Tokyo'])(
    'dá o dia no horário de Brasília com o processo em %s',
    (zone) => {
      vi.stubEnv('TZ', zone);
      expect(businessDateOf(new Date('2027-01-05T02:59:00Z'))).toBe('2027-01-04');
      expect(businessDateOf(new Date('2027-01-05T03:00:00Z'))).toBe('2027-01-05');
    },
  );
});
