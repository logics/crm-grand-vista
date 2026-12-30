// A desmarcação das culturas contra o Postgres real: a empresa que já existia
// fica igual à nova, a cultura que ela criou segue marcada, e reaplicar não muda
// nada.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { loadMigrationEnv } from '@crm/shared/env';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MIGRATIONS_FOLDER } from '../src/migrate.js';

const owner = new pg.Client({ connectionString: loadMigrationEnv().MIGRATION_DATABASE_URL });
const file = readdirSync(MIGRATIONS_FOLDER).find((name) => name.endsWith('_crop_traded_in_bags.sql'))!;
// As colunas já existem no banco de teste, migrado do zero: roda aqui só o bloco de dados.
const dataSql = readFileSync(join(MIGRATIONS_FOLDER, file), 'utf8')
  .split('--> statement-breakpoint')
  .find((statement) => statement.includes('DO $$'))!;

describe('migration da marcação de saca em empresa existente', () => {
  // Duas empresas e nenhuma ativa na hora de migrar: um UPDATE fora do laço não alcançaria linha nenhuma.
  const tenantIds = ['0197c000-0000-7000-8000-000000000034', '0197c000-0000-7000-8000-000000000035'];
  const activate = (tenantId: string) => owner.query(`select set_config('app.tenant_id', $1, false)`, [tenantId]);

  beforeAll(async () => {
    await owner.connect();
    for (const [index, tenantId] of tenantIds.entries()) {
      await owner.query(`insert into tenants (id, slug, name) values ($1, $2, 'Antiga') on conflict do nothing`, [
        tenantId,
        `antiga-culturas-${index}`,
      ]);
      await activate(tenantId);
      // Como estavam antes da coluna: todas no default, algumas com outra caixa ou sem acento, e uma criada pela empresa.
      for (const name of ['Soja', 'Milho', 'Café', 'pecuaria', 'CANA-DE-AÇÚCAR', 'Algodão', 'Sorgo']) {
        await owner.query(`insert into crops (id, tenant_id, name) values (uuidv7(), $1, $2)`, [tenantId, name]);
      }
    }
    await activate('');
  });

  afterAll(async () => {
    for (const tenantId of tenantIds) {
      await activate(tenantId);
      await owner.query(`delete from crops`);
      await owner.query(`delete from tenants where id = $1`, [tenantId]);
    }
    await owner.end();
  });

  it('desmarca pecuária, cana e algodão em cada empresa e mantém as demais, inclusive a criada por ela', async () => {
    await owner.query(dataSql);
    await owner.query(dataSql);

    for (const tenantId of tenantIds) {
      await activate(tenantId);
      const { rows } = await owner.query<{ name: string; traded_in_bags: boolean }>(`select name, traded_in_bags from crops`);
      expect(Object.fromEntries(rows.map((row) => [row.name, row.traded_in_bags]))).toEqual({
        Soja: true,
        Milho: true,
        Café: true,
        Sorgo: true,
        pecuaria: false,
        'CANA-DE-AÇÚCAR': false,
        Algodão: false,
      });
    }
  });

  it('a cultura nasce com a saca de 60 kg, e o banco recusa peso que não seja maior que zero', async () => {
    await activate(tenantIds[0]!);
    const { rows } = await owner.query<{ id: string; bag_weight_kg: string }>(
      `insert into crops (id, tenant_id, name) values (uuidv7(), $1, 'Arroz') returning id, bag_weight_kg`,
      [tenantIds[0]],
    );
    expect(rows[0]!.bag_weight_kg).toBe('60.00');

    for (const weight of ['0', '-1']) {
      await expect(owner.query(`update crops set bag_weight_kg = $1 where id = $2`, [weight, rows[0]!.id])).rejects.toMatchObject({
        code: '23514',
        constraint: 'crops_bag_weight_kg_check',
      });
    }
  });
});
