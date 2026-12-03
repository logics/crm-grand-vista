// Tabela consumidora de envio só dos testes: faz o papel da galeria/documentos de
// fazenda, que ainda não existem. Criada como `crm_owner` (dono do schema; `crm_app`
// não cria tabela) e segue o padrão inteiro de tabela de negócio — tenant_id,
// policy canônica, FORCE, grants e o gatilho nos dois eventos —, para que a
// varredura do schema não a acuse se um `afterAll` falhar.
import { loadMigrationEnv } from '@crm/shared/env';
import pg from 'pg';

const POLICY = (table: string) => `
  alter table ${table} enable row level security;
  alter table ${table} force row level security;
  create policy tenant_isolation on ${table} for all
    using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
    with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
  grant select, insert, update, delete on ${table} to crm_app;
`;

const CREATE = `
  create table test_upload_owners (
    id uuid primary key default uuidv7(),
    tenant_id uuid not null references tenants
  );
  ${POLICY('test_upload_owners')}
  create table test_upload_consumers (
    id uuid primary key default uuidv7(),
    tenant_id uuid not null references tenants,
    owner_id uuid not null references test_upload_owners on delete cascade,
    upload_id uuid not null unique references storage_uploads on delete restrict,
    label text not null
  );
  ${POLICY('test_upload_consumers')}
  create trigger test_upload_consumers_release_storage_upload
    after delete or update of upload_id on test_upload_consumers
    for each row execute function release_storage_upload();
`;

const DROP = 'drop table if exists test_upload_consumers, test_upload_owners cascade';

async function asOwner(sqlText: string): Promise<void> {
  const client = new pg.Client({ connectionString: loadMigrationEnv().MIGRATION_DATABASE_URL });
  await client.connect();
  try {
    await client.query(sqlText);
  } finally {
    await client.end();
  }
}

export const createUploadConsumerTables = () => asOwner(`${DROP}; ${CREATE}`);
export const dropUploadConsumerTables = () => asOwner(DROP);
