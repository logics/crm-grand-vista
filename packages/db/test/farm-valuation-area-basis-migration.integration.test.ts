// A base da avaliação contra o Postgres real: a avaliação que já existia vale
// sobre a área total, o resto fica sem base, e a gravação do release anterior,
// que não conhece a coluna, continua aceita.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { loadMigrationEnv } from '@crm/shared/env';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MIGRATIONS_FOLDER } from '../src/migrate.js';

const owner = new pg.Client({ connectionString: loadMigrationEnv().MIGRATION_DATABASE_URL });
const file = readdirSync(MIGRATIONS_FOLDER).find((name) => name.endsWith('_farm_valuation_area_basis.sql'))!;
// A coluna já existe no banco de teste, migrado do zero: roda aqui só o bloco de dados.
const dataSql = readFileSync(join(MIGRATIONS_FOLDER, file), 'utf8')
  .split('--> statement-breakpoint')
  .find((statement) => statement.includes('DO $$'))!;

describe('migration da base da avaliação em fazenda existente', () => {
  // Duas empresas e nenhuma ativa na hora de migrar: um UPDATE fora do laço não alcançaria linha nenhuma.
  const tenantIds = ['0197c000-0000-7000-8000-000000000254', '0197c000-0000-7000-8000-000000001254'];
  const userId = '0197c000-0000-7000-8000-000000002254';
  const ids = new Map<string, { crop: string; status: string }>();
  const activate = (tenantId: string) => owner.query(`select set_config('app.tenant_id', $1, false)`, [tenantId]);

  /** Grava a fazenda como o release anterior: as colunas do preço, sem a da base. */
  const insertFarm = (tenantId: string, name: string, mode: 'bags' | 'brl' | null) =>
    owner.query(
      `insert into farms (id, tenant_id, name, municipality_ibge_code, responsible_user_id, commercial_status_id,
         total_area_ha, pricing_mode, asking_price, valuation_bags, valuation_bags_unit, valuation_crop_id)
       values (uuidv7(), $1, $2, '5218805', $3, $4, 100, $5, $6, $7, $8, $9)`,
      [
        tenantId,
        name,
        userId,
        ids.get(tenantId)!.status,
        mode,
        mode === 'brl' ? '1000000' : null,
        mode === 'bags' ? '850' : null,
        mode === 'bags' ? 'per_hectare' : null,
        mode === 'bags' ? ids.get(tenantId)!.crop : null,
      ],
    );

  const bases = async (tenantId: string) => {
    await activate(tenantId);
    const { rows } = await owner.query<{ name: string; valuation_area_basis: string | null }>(
      `select name, valuation_area_basis from farms`,
    );
    return Object.fromEntries(rows.map((row) => [row.name, row.valuation_area_basis]));
  };

  beforeAll(async () => {
    await owner.connect();
    await owner.query(`insert into users (id, name, email) values ($1, 'Antigo', 'base-254@exemplo.com')`, [userId]);
    for (const [index, tenantId] of tenantIds.entries()) {
      await owner.query(`insert into tenants (id, slug, name) values ($1, $2, 'Antiga')`, [tenantId, `antiga-base-${index}`]);
      await activate(tenantId);
      const crop = await owner.query<{ id: string }>(
        `insert into crops (id, tenant_id, name) values (uuidv7(), $1, 'Soja') returning id`,
        [tenantId],
      );
      const status = await owner.query<{ id: string }>(
        `insert into commercial_statuses (id, tenant_id, name, system_meaning)
         values (uuidv7(), $1, 'Disponível', 'available') returning id`,
        [tenantId],
      );
      ids.set(tenantId, { crop: crop.rows[0]!.id, status: status.rows[0]!.id });
      await insertFarm(tenantId, 'Em sacas', 'bags');
      await insertFarm(tenantId, 'Em reais', 'brl');
      await insertFarm(tenantId, 'Sem preço', null);
    }
    await activate('');
  });

  afterAll(async () => {
    for (const tenantId of tenantIds) {
      await activate(tenantId);
      await owner.query(`delete from farms`);
      await owner.query(`delete from crops`);
      await owner.query(`delete from commercial_statuses`);
      await owner.query(`delete from tenants where id = $1`, [tenantId]);
    }
    await owner.query(`delete from users where id = $1`, [userId]);
    await owner.end();
  });

  it('grava a área total nas avaliações de cada empresa, deixa o resto sem base e não sobrescreve ao reaplicar', async () => {
    await owner.query(dataSql);

    for (const tenantId of tenantIds) {
      expect(await bases(tenantId)).toEqual({ 'Em sacas': 'total', 'Em reais': null, 'Sem preço': null });
    }

    await activate(tenantIds[0]!);
    await owner.query(`update farms set valuation_area_basis = 'usable' where name = 'Em sacas'`);
    await activate('');
    await owner.query(dataSql);

    expect((await bases(tenantIds[0]!))['Em sacas']).toBe('usable');
  });

  it('aceita a gravação do release anterior nos dois modos, também na troca de sacas para reais', async () => {
    const tenantId = tenantIds[1]!;
    await activate(tenantId);
    await insertFarm(tenantId, 'Nova em sacas', 'bags');
    await insertFarm(tenantId, 'Nova em reais', 'brl');
    // O release anterior troca o modo sem limpar a base: a fazenda em reais fica com ela, e a leitura a ignora.
    await owner.query(`update farms set valuation_area_basis = 'total' where name = 'Nova em sacas'`);
    await owner.query(
      `update farms set pricing_mode = 'brl', asking_price = 1, valuation_bags = null, valuation_bags_unit = null,
         valuation_crop_id = null where name = 'Nova em sacas'`,
    );

    expect(await bases(tenantId)).toMatchObject({ 'Nova em sacas': 'total', 'Nova em reais': null });
  });

  it('o banco recusa base desconhecida', async () => {
    await activate(tenantIds[0]!);
    await expect(owner.query(`update farms set valuation_area_basis = 'reserva'`)).rejects.toMatchObject({
      code: '23514',
      constraint: 'farms_valuation_area_basis_check',
    });
  });
});
