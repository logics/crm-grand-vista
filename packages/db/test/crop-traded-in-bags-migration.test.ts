// A desmarcação das culturas nas empresas que já existiam é SQL escrito à mão; a
// constante de `@crm/shared` é a fonte dos nomes. Este teste lê o SQL e confere
// que os dois trazem os mesmos.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { TENANT_SEED } from '@crm/shared';
import { describe, expect, it } from 'vitest';
import { MIGRATIONS_FOLDER } from '../src/migrate.js';

const file = readdirSync(MIGRATIONS_FOLDER).find((name) => name.endsWith('_crop_traded_in_bags.sql'));
const sql = file ? readFileSync(join(MIGRATIONS_FOLDER, file), 'utf8') : '';

describe('migration da marcação de cultura negociada em saca', () => {
  it('desmarca os mesmos nomes que a constante TENANT_SEED traz desmarcados', () => {
    const unmarkedBySql = [...sql.matchAll(/^\s*normalize_text\('([^']+)'\)/gm)].map(([, name]) => name);
    const unmarkedBySeed = TENANT_SEED.crops.filter((crop) => !crop.tradedInBags).map((crop) => crop.name);

    expect(unmarkedBySql.sort()).toEqual(unmarkedBySeed.sort());
    expect(unmarkedBySeed).toHaveLength(3);
  });
});
