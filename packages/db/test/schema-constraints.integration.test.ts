// Garantias que o modelo de dados põe no banco, e não na aplicação.
import { loadApiEnv } from '@crm/shared/env';
import { LEVELS } from '@crm/shared';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTenant, createTenantWithBusinessData, createUser } from './support/fixtures.js';
import { createDatabase } from '../src/database.js';
import { createPool } from '../src/pool.js';
import { memberships, users } from '../src/schema/index.js';

/** Código do Postgres para violação de unicidade. */
const UNIQUE_VIOLATION = '23505';

describe('constraints do schema da Fase 0', () => {
  const pool = createPool(loadApiEnv().DATABASE_URL);
  const db = createDatabase(pool);

  let tenantA: string;
  let tenantB: string;

  const link = (userId: string, tenantId: string, isDefault: boolean) =>
    db.semTenant({ reason: 'cli' }, (tx) => tx.insert(memberships).values({ userId, tenantId, isDefault }));

  beforeAll(async () => {
    tenantA = await createTenant(db, 'constraints-a');
    tenantB = await createTenant(db, 'constraints-b');
  });

  afterAll(() => pool.end());

  describe('users', () => {
    it('nasce com is_super_admin falso', async () => {
      const userId = await createUser(db, 'Usuário comum');

      const rows = await db.semTenant({ reason: 'cli' }, (tx) =>
        tx.select({ isSuperAdmin: users.isSuperAdmin }).from(users).where(eq(users.id, userId)),
      );

      expect(rows).toEqual([{ isSuperAdmin: false }]);
    });

    it('is_super_admin é boolean NOT NULL DEFAULT false', async () => {
      const { rows } = await pool.query(
        `select data_type, is_nullable, column_default
           from information_schema.columns
          where table_schema = 'public' and table_name = 'users' and column_name = 'is_super_admin'`,
      );

      expect(rows).toEqual([{ data_type: 'boolean', is_nullable: 'NO', column_default: 'false' }]);
    });
  });

  describe('memberships', () => {
    it('recusa o mesmo vínculo usuário↔empresa duas vezes', async () => {
      const userId = await createUser(db, 'Vínculo duplicado');
      await link(userId, tenantA, false);

      await expect(link(userId, tenantA, false)).rejects.toMatchObject({
        cause: { code: UNIQUE_VIOLATION, constraint: 'memberships_user_id_tenant_id_unique' },
      });
    });

    it('recusa duas empresas padrão para o mesmo usuário', async () => {
      const userId = await createUser(db, 'Duas padrão');
      await link(userId, tenantA, true);

      await expect(link(userId, tenantB, true)).rejects.toMatchObject({
        cause: { code: UNIQUE_VIOLATION, constraint: 'memberships_user_id_default_unique' },
      });
    });

    it('aceita vários vínculos com no máximo um padrão', async () => {
      const userId = await createUser(db, 'Vários vínculos');
      const tenantC = await createTenant(db, 'constraints-c');
      await link(userId, tenantA, true);
      await link(userId, tenantB, false);
      await link(userId, tenantC, false);

      const rows = await db.semTenant({ reason: 'cli' }, (tx) =>
        tx.select({ isDefault: memberships.isDefault }).from(memberships).where(eq(memberships.userId, userId)),
      );

      expect(rows.filter((row) => row.isDefault)).toHaveLength(1);
      expect(rows).toHaveLength(3);
    });

    it('a mesma empresa pode ser a padrão de usuários diferentes', async () => {
      const first = await createUser(db, 'Primeiro');
      const second = await createUser(db, 'Segundo');

      await link(first, tenantA, true);
      await expect(link(second, tenantA, true)).resolves.toBeDefined();
    });
  });

  describe('farms', () => {
    const CHECK_VIOLATION = '23514';
    const LEVEL_COLUMNS = ['sales_potential', 'priority', 'water_availability', 'irrigation_potential', 'productive_potential'];

    let farmsTenant: string;

    beforeAll(async () => {
      farmsTenant = await createTenantWithBusinessData(db, 'constraints-farms');
    });

    const setColumn = (column: string, value: string | null) =>
      db.withTenant(farmsTenant, (tx) => tx.execute(sql`update farms set ${sql.identifier(column)} = ${value}`));

    it.each(LEVEL_COLUMNS)('%s recusa valor fora de LEVELS', async (column) => {
      await expect(setColumn(column, 'altissima')).rejects.toMatchObject({
        cause: { code: CHECK_VIOLATION, constraint: `farms_${column}_check` },
      });
    });

    it.each(LEVEL_COLUMNS)('%s aceita cada valor de LEVELS e nulo', async (column) => {
      for (const value of [...LEVELS, null]) await expect(setColumn(column, value)).resolves.toBeDefined();
    });
  });

  describe('crop_quotes', () => {
    let quotesTenant: string;

    beforeAll(async () => {
      quotesTenant = await createTenantWithBusinessData(db, 'constraints-quotes');
    });

    const run = (statement: ReturnType<typeof sql>) => db.withTenant(quotesTenant, (tx) => tx.execute(statement));

    it('recusa a mesma cultura, praça e data duas vezes', async () => {
      const duplicate = sql`insert into crop_quotes (id, tenant_id, crop_id, trading_post_id, quote_date, price_per_bag)
        select gen_random_uuid(), tenant_id, crop_id, trading_post_id, quote_date, price_per_bag + 1 from crop_quotes`;

      await expect(run(duplicate)).rejects.toMatchObject({
        cause: { code: UNIQUE_VIOLATION, constraint: 'crop_quotes_tenant_id_crop_post_date_unique' },
      });
    });

    it.each(['0', '-1'])('recusa o preço %s', async (price) => {
      await expect(run(sql`update crop_quotes set price_per_bag = ${price}`)).rejects.toMatchObject({
        cause: { code: '23514', constraint: 'crop_quotes_price_per_bag_check' },
      });
    });

    it('a ordem padrão da lista sai do índice, sem ordenar de novo', async () => {
      // sem as alternativas, o planejador só ordena se o índice não servir à ordem
      const plan = await db.withTenant(quotesTenant, async (tx) => {
        await tx.execute(sql`set local enable_seqscan = off`);
        await tx.execute(sql`set local enable_bitmapscan = off`);
        await tx.execute(sql`set local enable_sort = off`);
        await tx.execute(sql`set local enable_incremental_sort = off`);
        return tx.execute(sql`explain (costs off) select * from crop_quotes order by quote_date desc, id asc limit 25`);
      });
      const steps = plan.rows.map((row) => row['QUERY PLAN']).join('\n');

      expect(steps).toContain('Index Scan using crop_quotes_tenant_id_quote_date_idx');
      expect(steps).not.toContain('Sort');
    });
  });
});
