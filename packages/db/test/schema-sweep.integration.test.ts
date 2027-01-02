// Guarda do schema. Existe para falhar daqui a seis meses, quando houver mais
// vinte tabelas e ninguém lembrar da regra: toda tabela é de negócio — e leva
// `tenant_id`, policy de isolamento e FORCE ROW LEVEL SECURITY — até que alguém
// a escreva na lista nominal de `test/support/schema-sweep.ts`.
import { loadApiEnv, loadMigrationEnv } from '@crm/shared/env';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  findIsolationViolations,
  findStorageReleaseViolations,
  listBusinessTables,
  TABLES_OUTSIDE_RLS,
} from './support/schema-sweep.js';

const ISOLATION_POLICY = `
  create policy tenant_isolation on probe for all
    using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
    with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)`;

const PROTECTED_TABLE = `
  create table probe (id uuid primary key, tenant_id uuid not null references tenants);
  alter table probe enable row level security;
  alter table probe force row level security;
  ${ISOLATION_POLICY};
`;

describe('varredura de schema', () => {
  const { MIGRATION_DATABASE_URL } = loadMigrationEnv();
  const owner = new pg.Client({ connectionString: MIGRATION_DATABASE_URL });

  beforeAll(() => owner.connect());
  afterAll(() => owner.end());

  /** Roda a varredura com o DDL aplicado numa transação que é sempre desfeita. */
  const sweepWith = async (ddl: string): Promise<string[]> => {
    await owner.query('begin');
    try {
      await owner.query(ddl);
      return await findIsolationViolations(owner);
    } finally {
      await owner.query('rollback');
    }
  };

  it('toda tabela de negócio tem tenant_id, policy de isolamento e FORCE ROW LEVEL SECURITY', async () => {
    expect(await findIsolationViolations(owner)).toEqual([]);
  });

  it('as tabelas de negócio da Fase 0 estão sob a varredura', async () => {
    expect(await listBusinessTables(owner)).toEqual([
      'access_profiles',
      'aptitudes',
      'audit_log',
      'buyer_crops',
      'buyer_payment_methods',
      'buyer_profiles',
      'buyer_regions',
      'commercial_statuses',
      'contact_classifications',
      'contact_roles',
      'contacts',
      'crop_quotes',
      'crops',
      'document_categories',
      'farm_aptitudes',
      'farm_crops',
      'farm_documents',
      'farm_galleries',
      'farm_media',
      'farm_owners',
      'farms',
      'lead_sources',
      'payment_methods',
      'profile_data_scopes',
      'profile_permissions',
      'purchase_profiles',
      'referral_links',
      'storage_uploads',
      'tenant_settings',
      'trading_post_municipalities',
      'trading_posts',
      'user_profiles',
    ]);
  });

  it('as tabelas da lista nominal de fato não têm RLS — a exceção não esconde policy esquecida', async () => {
    const { rows } = await owner.query<{ name: string }>(
      `select c.relname as name
         from pg_class c
        where c.relnamespace = 'public'::regnamespace
          and c.relname = any($1)
          and (c.relrowsecurity or exists (select 1 from pg_policy p where p.polrelid = c.oid))`,
      [TABLES_OUTSIDE_RLS],
    );

    expect(rows).toEqual([]);
  });

  // A varredura só vale se falhar. Cada caso cria, numa transação desfeita, a
  // tabela que alguém criaria por descuido, e exige que a varredura a acuse.
  describe('acusa a tabela nova que quebra a regra', () => {
    it('não acusa a tabela que segue o padrão', async () => {
      expect(await sweepWith(PROTECTED_TABLE)).toEqual([]);
    });

    it.each([
      {
        scenario: 'sem tenant_id',
        ddl: 'create table probe (id uuid primary key)',
        expected: 'public.probe: sem tenant_id',
      },
      {
        scenario: 'com tenant_id mas sem RLS',
        ddl: 'create table probe (id uuid primary key, tenant_id uuid not null references tenants)',
        expected: 'public.probe: sem ROW LEVEL SECURITY habilitado',
      },
      {
        scenario: 'com RLS habilitado mas sem policy',
        ddl: `create table probe (id uuid primary key, tenant_id uuid not null references tenants);
              alter table probe enable row level security;
              alter table probe force row level security;`,
        expected: 'public.probe: sem policy',
      },
      {
        scenario: 'com policy mas sem FORCE ROW LEVEL SECURITY',
        ddl: `${PROTECTED_TABLE} alter table probe no force row level security;`,
        expected: 'public.probe: sem FORCE ROW LEVEL SECURITY',
      },
      {
        scenario: 'com policy desabilitada',
        ddl: `${PROTECTED_TABLE} alter table probe disable row level security;`,
        expected: 'public.probe: sem ROW LEVEL SECURITY habilitado',
      },
      {
        scenario: 'com policy que não filtra por empresa',
        ddl: `create table probe (id uuid primary key, tenant_id uuid not null references tenants);
              alter table probe enable row level security;
              alter table probe force row level security;
              create policy tenant_isolation on probe for all using (true) with check (true);`,
        expected: 'public.probe: USING não é o predicado de isolamento',
      },
      {
        scenario: 'com policy sem WITH CHECK',
        ddl: `create table probe (id uuid primary key, tenant_id uuid not null references tenants);
              alter table probe enable row level security;
              alter table probe force row level security;
              create policy tenant_isolation on probe for all
                using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);`,
        expected: 'public.probe: WITH CHECK não é o predicado de isolamento',
      },
      {
        scenario: 'com policy só de leitura',
        ddl: `create table probe (id uuid primary key, tenant_id uuid not null references tenants);
              alter table probe enable row level security;
              alter table probe force row level security;
              create policy tenant_isolation on probe for select
                using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);`,
        expected: 'public.probe: a policy não é PERMISSIVE FOR ALL',
      },
      {
        scenario: 'com uma segunda policy, que reabre o que a de isolamento fecha',
        ddl: `${PROTECTED_TABLE} create policy leitura_livre on probe for select using (true);`,
        expected: 'public.probe: 2 policies (leitura_livre, tenant_isolation); só a de isolamento é aceita',
      },
      {
        scenario: 'sem a exceção por estourar na variável ausente (sem missing_ok)',
        ddl: `create table probe (id uuid primary key, tenant_id uuid not null references tenants);
              alter table probe enable row level security;
              alter table probe force row level security;
              create policy tenant_isolation on probe for all
                using (tenant_id = current_setting('app.tenant_id')::uuid)
                with check (tenant_id = current_setting('app.tenant_id')::uuid);`,
        expected: 'public.probe: USING não é o predicado de isolamento',
      },
      {
        scenario: 'com tenant_id que aceita nulo',
        ddl: PROTECTED_TABLE.replace('uuid not null references', 'uuid references'),
        expected: 'public.probe: tenant_id aceita nulo',
      },
      {
        scenario: 'com tenant_id sem chave estrangeira para tenants',
        ddl: PROTECTED_TABLE.replace('uuid not null references tenants', 'uuid not null'),
        expected: 'public.probe: tenant_id sem chave estrangeira para tenants',
      },
      {
        scenario: 'criada em outro schema',
        ddl: 'create schema outro; create table outro.probe (id uuid primary key)',
        expected: 'outro.probe: sem tenant_id',
      },
      {
        scenario: 'em outro schema com o nome de uma tabela da lista nominal',
        ddl: 'create schema outro; create table outro.users (id uuid primary key)',
        expected: 'outro.users: sem tenant_id',
      },
      {
        scenario: 'particionada',
        ddl: 'create table probe (id uuid, created_at timestamptz) partition by range (created_at)',
        expected: 'public.probe: sem tenant_id',
      },
    ])('$scenario', async ({ ddl, expected }) => {
      expect(await sweepWith(ddl)).toContain(expected);
    });
  });
});

describe('gatilho de liberação de envio', () => {
  const { MIGRATION_DATABASE_URL } = loadMigrationEnv();
  const owner = new pg.Client({ connectionString: MIGRATION_DATABASE_URL });

  beforeAll(() => owner.connect());
  afterAll(() => owner.end());

  const probe = (column = 'upload_id') => `
    create table probe (id uuid primary key, ${column} uuid references storage_uploads);
  `;
  const trigger = (timing: string, events: string, each = 'row') => `
    create trigger probe_release ${timing} ${events} on probe
      for each ${each} execute function release_storage_upload();
  `;
  const MISSING_DELETE = 'public.probe: sem release_storage_upload em DELETE';
  const MISSING_UPDATE = 'public.probe: sem release_storage_upload em UPDATE OF upload_id';

  /** Roda a varredura com o DDL aplicado numa transação que é sempre desfeita. */
  const sweepWith = async (ddl: string): Promise<string[]> => {
    await owner.query('begin');
    try {
      await owner.query(ddl);
      return await findStorageReleaseViolations(owner);
    } finally {
      await owner.query('rollback');
    }
  };

  it('o schema atual não tem FK para storage_uploads sem o gatilho', async () => {
    expect(await findStorageReleaseViolations(owner)).toEqual([]);
  });

  it.each([
    { scenario: 'um gatilho nos dois eventos', ddl: trigger('after', 'delete or update of upload_id') },
    {
      scenario: 'dois gatilhos, um por evento',
      ddl: `${trigger('after', 'delete')}
            create trigger probe_release_update after update of upload_id on probe
              for each row execute function release_storage_upload();`,
    },
    { scenario: 'UPDATE sem lista de colunas', ddl: trigger('after', 'delete or update') },
  ])('não acusa $scenario', async ({ ddl }) => {
    expect(await sweepWith(`${probe()} ${ddl}`)).toEqual([]);
  });

  it.each([
    { scenario: 'sem gatilho', ddl: '', expected: [MISSING_DELETE, MISSING_UPDATE] },
    { scenario: 'só AFTER DELETE', ddl: trigger('after', 'delete'), expected: [MISSING_UPDATE] },
    { scenario: 'só AFTER UPDATE OF upload_id', ddl: trigger('after', 'update of upload_id'), expected: [MISSING_DELETE] },
    {
      scenario: 'UPDATE OF de outra coluna, mais DELETE',
      ddl: `alter table probe add column label text; ${trigger('after', 'delete or update of label')}`,
      expected: [MISSING_UPDATE],
    },
    {
      scenario: 'gatilho BEFORE',
      ddl: trigger('before', 'delete or update of upload_id'),
      expected: [MISSING_DELETE, MISSING_UPDATE],
    },
    {
      scenario: 'gatilho FOR EACH STATEMENT',
      ddl: trigger('after', 'delete or update of upload_id', 'statement'),
      expected: [MISSING_DELETE, MISSING_UPDATE],
    },
    {
      scenario: 'gatilho com WHEN',
      ddl: `create trigger probe_release after delete or update of upload_id on probe
              for each row when (false) execute function release_storage_upload();`,
      expected: [MISSING_DELETE, MISSING_UPDATE],
    },
    {
      scenario: 'gatilho desabilitado',
      ddl: `${trigger('after', 'delete or update of upload_id')} alter table probe disable trigger probe_release;`,
      expected: [MISSING_DELETE, MISSING_UPDATE],
    },
    {
      scenario: 'gatilho só em modo réplica',
      ddl: `${trigger('after', 'delete or update of upload_id')} alter table probe enable replica trigger probe_release;`,
      expected: [MISSING_DELETE, MISSING_UPDATE],
    },
    {
      scenario: 'gatilho nos dois eventos com outra função',
      ddl: `create function probe_noop() returns trigger language plpgsql as $$ begin return null; end $$;
            create trigger probe_release after delete or update of upload_id on probe
              for each row execute function probe_noop();`,
      expected: [MISSING_DELETE, MISSING_UPDATE],
    },
  ])('acusa $scenario', async ({ ddl, expected }) => {
    expect(await sweepWith(`${probe()} ${ddl}`)).toEqual(expected);
  });

  it('acusa FK numa coluna que não se chama upload_id', async () => {
    expect(await sweepWith(`${probe('poster_id')} ${trigger('after', 'delete or update')}`)).toEqual([
      'public.probe: coluna poster_id referencia storage_uploads; o gatilho só libera upload_id',
    ]);
  });

  it('acusa a consumidora de outro schema, com o schema no nome', async () => {
    const ddl = `create schema outro; create table outro.probe (id uuid primary key, upload_id uuid references storage_uploads);`;
    expect(await sweepWith(ddl)).toEqual([
      'outro.probe: sem release_storage_upload em DELETE',
      'outro.probe: sem release_storage_upload em UPDATE OF upload_id',
    ]);
  });
});

describe('privilégios de crm_app nas tabelas', () => {
  const { DATABASE_URL } = loadApiEnv();
  const app = new pg.Client({ connectionString: DATABASE_URL });

  beforeAll(() => app.connect());
  afterAll(() => app.end());

  const privilegesOn = async (table: string): Promise<string[]> => {
    const { rows } = await app.query<{ privilege: string }>(
      `select privilege
         from unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) as privilege
        where has_table_privilege(current_user, $1, privilege)`,
      [`public.${table}`],
    );
    return rows.map((row) => row.privilege);
  };

  it('audit_log é append-only: sem UPDATE nem DELETE', async () => {
    expect(await privilegesOn('audit_log')).toEqual(['SELECT', 'INSERT']);
  });

  it('o catálogo de permissões é só leitura: quem o altera é a migration', async () => {
    expect(await privilegesOn('permissions')).toEqual(['SELECT']);
  });

  it('nenhuma tabela de negócio fica sem acesso nem com TRUNCATE, que ignora o RLS', async () => {
    for (const table of await listBusinessTables(app)) {
      const privileges = await privilegesOn(table);

      expect(privileges, table).toContain('SELECT');
      expect(privileges, table).toContain('INSERT');
      expect(privileges, table).not.toContain('TRUNCATE');
    }
  });
});
