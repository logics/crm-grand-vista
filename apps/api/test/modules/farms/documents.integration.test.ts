// Documentos da fazenda por HTTP, contra o Postgres e o emulador do R2 (Silo): pedido de
// envio, PUT, anexar, listar, leitura assinada e o escopo de dados.
import { DeleteObjectsCommand, HeadObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import {
  auditedWrites,
  commercialStatuses,
  createDatabase,
  createPool,
  documentCategories,
  farmDocuments,
  storageUploads,
  userProfiles,
} from '@crm/db';
import {
  FARM_DOCUMENTS_LIMIT,
  FARM_DOCUMENT_ALREADY_ATTACHED_MESSAGE,
  FARM_DOCUMENT_CATEGORY_INACTIVE_MESSAGE,
  FARM_DOCUMENT_TYPE_MISMATCH_MESSAGE,
  FARM_NOT_FOUND_MESSAGE,
  UPLOAD_NOT_FOUND_MESSAGE,
  farmDocumentTypeOf,
} from '@crm/shared';
import { loadApiEnv } from '@crm/shared/env';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { createAuth } from '../../../src/modules/auth/auth.js';
import { farmDocumentsQuery } from '../../../src/modules/farms/documents.js';
import { seedAccessProfiles } from '../../../src/provisioning/seeded-access-profiles.js';
import { createPeriodicExecutor } from '../../../src/periodic-tasks/executor.js';
import { STORAGE_CLEANUP_TASK, createStorageCleanupTask } from '../../../src/storage/cleanup.js';
import { createS3Client } from '../../../src/storage/s3-client.js';
import { storageKey } from '../../../src/storage/service.js';
import { createLinkedAccessProfile, createMembership, createTenant, createUserWithPassword } from '../../support/fixtures.js';
import { jsonRequest, loginAs } from '../../support/http.js';

const env = loadApiEnv();
const RIO_VERDE = '5218805';
const MIB = 1024 ** 2;

interface Body {
  error?: { code: string; message: string; field?: string };
  [key: string]: unknown;
}
interface DocumentBody {
  id: string;
  uploadId: string;
  category: { id: string; name: string; active: boolean };
  filename: string;
  contentType: string;
  sizeBytes: number;
  notes: string | null;
  uploadedAt: string;
}
interface ListBody {
  items: DocumentBody[];
  truncated: boolean;
}
interface HistoryBody {
  entries: { title: string; children: { title: string }[] }[];
}

describe('documentos da fazenda', () => {
  const pool = createPool(env.DATABASE_URL);
  const db = createDatabase(pool);
  const s3 = createS3Client(env);
  const app = createApp({ auth: createAuth({ db, env }), db, env });

  let tenant: Awaited<ReturnType<typeof createTenant>>;
  let other: Awaited<ReturnType<typeof createTenant>>;
  let managerCookie: string;
  let brokerCookie: string;
  let viewerCookie: string;
  let farmId: string;
  let brokerFarmId: string;
  let categoryId: string;
  let secondCategoryId: string;
  let inactiveCategoryId: string;
  let foreignCategoryId: string;

  const farmUrl = (id: string, path = '') => `/e/${tenant.slug}/farms/${id}${path}`;
  const json = async <T = Body>(response: Response) => (await response.json()) as T;

  const createFarm = async (name: string, cookie: string) => {
    const response = await app.request(
      `/e/${tenant.slug}/farms`,
      jsonRequest('POST', { name, municipalityIbgeCode: RIO_VERDE, totalAreaHa: '100' }, cookie),
    );
    expect(response.status).toBe(201);
    return (await json<{ id: string }>(response)).id;
  };

  /** Pedido de envio e PUT reais; devolve o id do envio. A extensão do nome dá o tipo, como no front. */
  const sendFile = async (
    filename: string,
    { contentType = farmDocumentTypeOf(filename)!, size = 10, cookie = managerCookie } = {},
  ) => {
    const response = await app.request(
      `/e/${tenant.slug}/uploads`,
      jsonRequest('POST', { purpose: 'farm_document', variants: [{ name: 'original', contentType, size }] }, cookie),
    );
    expect(response.status).toBe(201);
    const { uploadId, variants } = await json<{ uploadId: string; variants: { url: string; headers: Record<string, string> }[] }>(
      response,
    );
    const put = await fetch(variants[0]!.url, { method: 'PUT', headers: variants[0]!.headers, body: Buffer.alloc(size, 'a') });
    expect(put.status).toBe(200);
    return uploadId;
  };

  const attach = (id: string, body: Record<string, unknown>, cookie = managerCookie) =>
    app.request(farmUrl(id, '/documents'), jsonRequest('POST', body, cookie));

  /** Envia e anexa; o corpo é o `FarmDocument`. */
  const attachFile = async (filename: string, category = categoryId, id = farmId, cookie = managerCookie) => {
    const uploadId = await sendFile(filename, { cookie });
    const response = await attach(id, { uploadId, categoryId: category, filename }, cookie);
    expect(response.status).toBe(201);
    return json<DocumentBody>(response);
  };

  const list = async (id = farmId, cookie = managerCookie) => {
    const response = await app.request(farmUrl(id, '/documents'), { headers: { cookie } });
    expect(response.status).toBe(200);
    return json<ListBody>(response);
  };
  const history = async (id = farmId) =>
    json<HistoryBody>(await app.request(farmUrl(id, '/history'), { headers: { cookie: managerCookie } }));
  const uploadStatus = async (id: string) =>
    (await db.withTenant(tenant.id, (tx) => tx.select().from(storageUploads).where(eq(storageUploads.id, id))))[0]?.status;

  beforeAll(async () => {
    tenant = await createTenant(db, 'fazendas-documentos');
    other = await createTenant(db, 'fazendas-documentos-alheia');
    const manager = await createUserWithPassword(db, 'Gestora');
    const broker = await createUserWithPassword(db, 'Corretor');
    const viewer = await createUserWithPassword(db, 'Leitor');
    for (const user of [manager, broker, viewer]) await createMembership(db, user.id, tenant.id, { isDefault: true });
    await createLinkedAccessProfile(db, tenant.id, viewer.id, 'Só leitura', {
      permissions: ['fazendas.ver'],
      dataScopes: { fazendas: 'all' },
    });
    await db.withTenant(tenant.id, async (tx) => {
      const ids = await seedAccessProfiles(tx, auditedWrites(tx, { tenantId: tenant.id, userId: null }), tenant.id);
      await tx.insert(userProfiles).values([
        { tenantId: tenant.id, userId: manager.id, profileId: ids.get('Gestor')! },
        { tenantId: tenant.id, userId: broker.id, profileId: ids.get('Corretor')! },
      ]);
      await tx.insert(commercialStatuses).values({ tenantId: tenant.id, name: 'Disponível', systemMeaning: 'available' });
      const categories = await tx
        .insert(documentCategories)
        .values([
          { tenantId: tenant.id, name: 'Matrículas' },
          { tenantId: tenant.id, name: 'Mapas' },
          { tenantId: tenant.id, name: 'Antiga', active: false },
        ])
        .returning();
      [categoryId, secondCategoryId, inactiveCategoryId] = categories.map(({ id }) => id) as [string, string, string];
    });
    await db.withTenant(other.id, async (tx) => {
      const [category] = await tx.insert(documentCategories).values({ tenantId: other.id, name: 'Alheia' }).returning();
      foreignCategoryId = category!.id;
    });
    managerCookie = await loginAs(app, manager);
    brokerCookie = await loginAs(app, broker);
    viewerCookie = await loginAs(app, viewer);
    farmId = await createFarm('Fazenda da Gestora', managerCookie);
    brokerFarmId = await createFarm('Fazenda do Corretor', brokerCookie);
  });

  afterAll(async () => {
    for (const { id } of [tenant, other]) {
      const { Contents = [] } = await s3.send(new ListObjectsV2Command({ Bucket: env.R2_BUCKET, Prefix: `${id}/` }));
      if (Contents.length > 0) {
        await s3.send(
          new DeleteObjectsCommand({ Bucket: env.R2_BUCKET, Delete: { Objects: Contents.map(({ Key }) => ({ Key })) } }),
        );
      }
    }
    s3.destroy();
    await pool.end();
  });

  describe('anexar (critério 1)', () => {
    it('pedido, PUT e POST dão 201; o envio fica attached e o histórico mostra "Documento anexado"', async () => {
      const uploadId = await sendFile('Matrícula 123.pdf');
      expect(await uploadStatus(uploadId)).toBe('pending');

      const response = await attach(farmId, { uploadId, categoryId, filename: '  Matrícula 123.pdf ' });
      expect(response.status).toBe(201);
      const created = await json<DocumentBody>(response);
      expect(created).toMatchObject({
        uploadId,
        filename: 'Matrícula 123.pdf',
        contentType: 'application/pdf',
        sizeBytes: 10,
        notes: null,
        category: { id: categoryId, name: 'Matrículas', active: true },
      });
      expect(await uploadStatus(uploadId)).toBe('attached');

      const [entry] = (await history()).entries;
      expect(entry).toMatchObject({
        title: 'Documento anexado',
        children: [{ title: 'Documento anexado: Matrícula 123.pdf (Matrículas)' }],
      });
    });

    it('a listagem traz o documento sem URL de leitura, e o download pela rota de leitura devolve o arquivo', async () => {
      const { items } = await list();
      expect(items.map((item) => item.filename)).toContain('Matrícula 123.pdf');
      expect(JSON.stringify(items)).not.toMatch(/https?:/);

      const uploadId = items.find((item) => item.filename === 'Matrícula 123.pdf')!.uploadId;
      const read = await app.request(`/e/${tenant.slug}/uploads/${uploadId}/url?disposition=attachment`, {
        headers: { cookie: managerCookie },
      });
      expect(read.status).toBe(200);
      const file = await fetch((await json<{ url: string }>(read)).url);
      expect(file.status).toBe(200);
      expect(file.headers.get('content-disposition')).toContain(`attachment; filename="Matr`);
      expect(Buffer.from(await file.arrayBuffer()).toString()).toBe('a'.repeat(10));
    });
  });

  describe('tipos e tamanho (critério 2)', () => {
    const request = (contentType: string, size: number) =>
      app.request(
        `/e/${tenant.slug}/uploads`,
        jsonRequest('POST', { purpose: 'farm_document', variants: [{ name: 'original', contentType, size }] }, managerCookie),
      );

    it('tipo fora da tabela é 400 no pedido de envio', async () => {
      for (const type of ['text/html', 'image/svg+xml', 'application/x-msdownload', '']) {
        expect((await request(type, 10)).status).toBe(400);
      }
    });

    it('200 MiB passa e 200 MiB + 1 byte é 400 no pedido', async () => {
      expect((await request('application/pdf', 200 * MIB)).status).toBe(201);
      expect((await request('application/pdf', 200 * MIB + 1)).status).toBe(400);
    });

    it('extensão do nome incompatível com o tipo do envio é 400, e o envio segue pending', async () => {
      const uploadId = await sendFile('mapa.pdf');
      const response = await attach(farmId, { uploadId, categoryId, filename: 'mapa.png' });
      expect(response.status).toBe(400);
      expect((await json(response)).error).toMatchObject({ message: FARM_DOCUMENT_TYPE_MISMATCH_MESSAGE, field: 'filename' });
      expect(await uploadStatus(uploadId)).toBe('pending');
      // o mesmo envio ainda vale com o nome certo
      expect((await attach(farmId, { uploadId, categoryId, filename: 'mapa.PDF' })).status).toBe(201);
    });

    it('nome com extensão fora da tabela, barra ou vazio é 400', async () => {
      const uploadId = await sendFile('a.pdf');
      for (const filename of ['virus.exe', 'a/b.pdf', 'a\\b.pdf', '   ', 'semextensao']) {
        expect((await attach(farmId, { uploadId, categoryId, filename })).status).toBe(400);
      }
    });

    it('.kml é aceito com o tipo da tabela', async () => {
      const created = await attachFile('Perímetro.kml', secondCategoryId);
      expect(created.contentType).toBe('application/vnd.google-earth.kml+xml');
    });
  });

  describe('permissão, escopo e categoria (critério 3)', () => {
    it('sem fazendas.editar é 403 ao anexar e ao pedir o envio', async () => {
      const uploadId = await sendFile('permissao.pdf');
      expect((await attach(farmId, { uploadId, categoryId, filename: 'permissao.pdf' }, viewerCookie)).status).toBe(403);
      const request = await app.request(
        `/e/${tenant.slug}/uploads`,
        jsonRequest(
          'POST',
          { purpose: 'farm_document', variants: [{ name: 'original', contentType: 'application/pdf', size: 1 }] },
          viewerCookie,
        ),
      );
      expect(request.status).toBe(403);
    });

    it('quem só vê a fazenda lista os documentos', async () => {
      expect((await list(farmId, viewerCookie)).items.length).toBeGreaterThan(0);
    });

    it('Corretor com escopo own em fazenda alheia: 404 ao listar e ao anexar', async () => {
      const uploadId = await sendFile('alheia.pdf', { cookie: brokerCookie });
      const listed = await app.request(farmUrl(farmId, '/documents'), { headers: { cookie: brokerCookie } });
      expect(listed.status).toBe(404);
      expect((await json(listed)).error?.message).toBe(FARM_NOT_FOUND_MESSAGE);
      const attached = await attach(farmId, { uploadId, categoryId, filename: 'alheia.pdf' }, brokerCookie);
      expect(attached.status).toBe(404);
      expect(await uploadStatus(uploadId)).toBe('pending');
    });

    it('fazenda inexistente ou id malformado é 404', async () => {
      const uploadId = await sendFile('x.pdf');
      expect((await attach('0190a000-0000-7000-8000-000000000000', { uploadId, categoryId, filename: 'x.pdf' })).status).toBe(
        404,
      );
      expect((await app.request(farmUrl('nao-e-id', '/documents'), { headers: { cookie: managerCookie } })).status).toBe(404);
    });

    it('o Corretor anexa e lista na fazenda dele', async () => {
      await attachFile('Do corretor.pdf', categoryId, brokerFarmId, brokerCookie);
      expect((await list(brokerFarmId, brokerCookie)).items).toHaveLength(1);
    });

    it('categoria inativa é 400, e o envio segue pending', async () => {
      const uploadId = await sendFile('inativa.pdf');
      const response = await attach(farmId, { uploadId, categoryId: inactiveCategoryId, filename: 'inativa.pdf' });
      expect(response.status).toBe(400);
      expect((await json(response)).error).toMatchObject({
        message: FARM_DOCUMENT_CATEGORY_INACTIVE_MESSAGE,
        field: 'categoryId',
      });
      expect(await uploadStatus(uploadId)).toBe('pending');
    });

    it('categoria de outra empresa ou inexistente é 400', async () => {
      const uploadId = await sendFile('outra.pdf');
      for (const id of [foreignCategoryId, '0190a000-0000-7000-8000-000000000000']) {
        const response = await attach(farmId, { uploadId, categoryId: id, filename: 'outra.pdf' });
        expect(response.status).toBe(400);
        expect((await json(response)).error?.field).toBe('categoryId');
      }
    });

    it('o mesmo envio anexado duas vezes é 409, sem segunda linha', async () => {
      const created = await attachFile('Repetido.pdf');
      const again = await attach(farmId, { uploadId: created.uploadId, categoryId, filename: 'Repetido.pdf' });
      expect(again.status).toBe(409);
      expect((await json(again)).error?.message).toBe(FARM_DOCUMENT_ALREADY_ATTACHED_MESSAGE);
      expect((await list()).items.filter((item) => item.uploadId === created.uploadId)).toHaveLength(1);
    });
  });

  describe('listar', () => {
    let listFarm: string;
    beforeAll(async () => {
      listFarm = await createFarm('Fazenda da listagem', managerCookie);
    });

    const insertDocument = (tx: Parameters<Parameters<typeof db.withTenant>[1]>[0], filename: string, createdAt?: Date) =>
      tx
        .insert(storageUploads)
        .values({ tenantId: tenant.id, purpose: 'farm_document', status: 'attached', variants: [], expiresAt: new Date() })
        .returning()
        .then(([upload]) =>
          tx.insert(farmDocuments).values({
            tenantId: tenant.id,
            farmId: listFarm,
            documentCategoryId: categoryId,
            uploadId: upload!.id,
            filename,
            contentType: 'application/pdf',
            sizeBytes: 1,
            ...(createdAt ? { createdAt } : {}),
          }),
        );

    it('dois documentos com o mesmo nome na mesma categoria são aceitos (critério 7)', async () => {
      const first = await attachFile('Matrícula.pdf', categoryId, listFarm);
      const second = await attachFile('Matrícula.pdf', categoryId, listFarm);
      expect(first.id).not.toBe(second.id);
      expect((await list(listFarm)).items.map((item) => item.filename)).toEqual(['Matrícula.pdf', 'Matrícula.pdf']);
      await db.withTenant(tenant.id, (tx) => tx.delete(farmDocuments).where(eq(farmDocuments.farmId, listFarm)));
    });

    it('ordena pela collation pt-BR ("Água" junto de "A") e desempata por created_at e id (critério 10)', async () => {
      await db.withTenant(tenant.id, async (tx) => {
        const day = (n: number) => new Date(Date.UTC(2026, 0, n));
        for (const [name, at] of [
          ['Zebra.pdf', day(1)],
          ['Água.pdf', day(1)],
          ['Abacaxi.pdf', day(1)],
          ['Igual.pdf', day(3)],
          ['Igual.pdf', day(2)],
        ] as const) {
          await insertDocument(tx, name, at);
        }
      });
      const first = await list(listFarm);
      expect(first.items.map((item) => item.filename)).toEqual([
        'Abacaxi.pdf',
        'Água.pdf',
        'Igual.pdf',
        'Igual.pdf',
        'Zebra.pdf',
      ]);
      const igual = first.items.filter((item) => item.filename === 'Igual.pdf');
      expect(igual.map((item) => item.uploadedAt)).toEqual([...igual.map((item) => item.uploadedAt)].sort());
      expect((await list(listFarm)).items.map((item) => item.id)).toEqual(first.items.map((item) => item.id));
      expect(first.truncated).toBe(false);
    });

    it('com 1.001 documentos devolve 1.000 e truncated: true; a consulta usa o índice', async () => {
      await db.withTenant(tenant.id, async (tx) => {
        const uploads = await tx
          .insert(storageUploads)
          .values(
            Array.from({ length: FARM_DOCUMENTS_LIMIT + 1 }, () => ({
              tenantId: tenant.id,
              purpose: 'farm_document',
              status: 'attached' as const,
              variants: [],
              expiresAt: new Date(),
            })),
          )
          .returning();
        await tx.insert(farmDocuments).values(
          uploads.map((upload, index) => ({
            tenantId: tenant.id,
            farmId: listFarm,
            documentCategoryId: categoryId,
            uploadId: upload.id,
            filename: `Volume ${String(index).padStart(4, '0')}.pdf`,
            contentType: 'application/pdf',
            sizeBytes: 1,
          })),
        );
      });
      const body = await list(listFarm);
      expect(body.items).toHaveLength(FARM_DOCUMENTS_LIMIT);
      expect(body.truncated).toBe(true);

      // o plano da consulta que o serviço executa, com parâmetros em aberto (plano genérico)
      const plan = await db.withTenant(tenant.id, async (tx) => {
        await tx.execute(sql`analyze farm_documents`).catch(() => undefined);
        // sem varredura nem bitmap, o planejador só tem o índice ordenado: prova que ele serve a ordem inteira
        await tx.execute(sql`set local enable_seqscan = off`);
        await tx.execute(sql`set local enable_bitmapscan = off`);
        const { sql: text } = farmDocumentsQuery(tx, listFarm).toSQL();
        const { rows } = await tx.execute<{ 'QUERY PLAN': string }>(sql.raw(`explain (generic_plan) ${text}`));
        return rows.map((row) => row['QUERY PLAN']).join('\n');
      });
      expect(plan).toContain('farm_documents_farm_id_filename_idx');
      expect(plan).not.toMatch(/Seq Scan on farm_documents/);
      expect(plan).not.toMatch(/\bSort\b/);
    });
  });

  describe('leitura do arquivo (critério 11)', () => {
    it('Corretor own em fazenda alheia: 404 com o corpo uniforme; quem vê a fazenda lê', async () => {
      const created = await attachFile('Leitura.pdf');
      const url = `/e/${tenant.slug}/uploads/${created.uploadId}/url`;

      const denied = await app.request(url, { headers: { cookie: brokerCookie } });
      expect(denied.status).toBe(404);
      expect(await denied.json()).toEqual({ error: { code: 'not_found', message: UPLOAD_NOT_FOUND_MESSAGE } });

      expect((await app.request(url, { headers: { cookie: viewerCookie } })).status).toBe(200);
      const inline = await app.request(url, { headers: { cookie: managerCookie } });
      expect(inline.status).toBe(200);
    });

    it('HEIC abre como attachment mesmo pedindo inline', async () => {
      const created = await attachFile('Foto.heic');
      const read = await app.request(`/e/${tenant.slug}/uploads/${created.uploadId}/url?disposition=inline`, {
        headers: { cookie: managerCookie },
      });
      const file = await fetch((await json<{ url: string }>(read)).url);
      expect(file.headers.get('content-disposition')).toMatch(/^attachment;/);
    });
  });

  describe('fazenda desativada', () => {
    it('continua aceitando documentos', async () => {
      const [inactive] = await db.withTenant(tenant.id, (tx) =>
        tx.insert(commercialStatuses).values({ tenantId: tenant.id, name: 'Desativada', systemMeaning: 'inactive' }).returning(),
      );
      const response = await app.request(
        farmUrl(farmId),
        jsonRequest('PATCH', { commercialStatusId: inactive!.id }, managerCookie),
      );
      expect(response.status).toBe(200);
      expect((await attachFile('Distrato.pdf')).filename).toBe('Distrato.pdf');
    });
  });

  describe('excluir a fazenda com documentos', () => {
    let inactiveId: string;

    /** Fazenda desativada com `count` documentos; devolve ids da fazenda, dos documentos e dos envios. */
    const inactiveFarmWith = async (count: number) => {
      const id = await createFarm(`Fazenda a excluir ${Math.random().toString(36).slice(2, 8)}`, managerCookie);
      const documents: DocumentBody[] = [];
      for (let n = 1; n <= count; n += 1) documents.push(await attachFile(`Documento ${n}.pdf`, categoryId, id));
      const patched = await app.request(farmUrl(id), jsonRequest('PATCH', { commercialStatusId: inactiveId }, managerCookie));
      expect(patched.status).toBe(200);
      return { id, documents, uploadIds: documents.map((document) => document.uploadId) };
    };
    const uploadRow = async (uploadId: string) =>
      (await db.withTenant(tenant.id, (tx) => tx.select().from(storageUploads).where(eq(storageUploads.id, uploadId))))[0];
    const keyOf = async (uploadId: string) => storageKey((await uploadRow(uploadId))!, 'original');
    const objectExists = (key: string) =>
      s3.send(new HeadObjectCommand({ Bucket: env.R2_BUCKET, Key: key })).then(
        () => true,
        () => false,
      );
    const auditRows = (entity: string, ids: string[]) =>
      db.withTenant(tenant.id, async (tx) => {
        const { rows } = await tx.execute<{ entity_id: string; change_id: string; field: string; new_value: string | null }>(
          sql`select entity_id, change_id, field, new_value from audit_log where entity = ${entity} and entity_id in (${sql.join(
            ids.map((value) => sql`${value}`),
            sql`, `,
          )})`,
        );
        return rows;
      });

    beforeAll(async () => {
      const [status] = await db.withTenant(tenant.id, (tx) =>
        tx
          .insert(commercialStatuses)
          .values({ tenantId: tenant.id, name: 'Desativada (exclusão)', systemMeaning: 'inactive' })
          .returning(),
      );
      inactiveId = status!.id;
    });

    it('DELETE leva os documentos auditados no mesmo change_id e libera os envios; a limpeza apaga os objetos (teste 13)', async () => {
      const { id, documents, uploadIds } = await inactiveFarmWith(2);
      const keys = await Promise.all(uploadIds.map(keyOf));
      for (const key of keys) expect(await objectExists(key)).toBe(true);

      const response = await app.request(farmUrl(id), { method: 'DELETE', headers: { cookie: managerCookie } });
      expect(response.status).toBe(204);

      const farmRows = await auditRows('farms', [id]);
      // as linhas de criação (anexar) têm outro change_id: só importam as da exclusão (valor novo nulo)
      const documentRows = (
        await auditRows(
          'farm_documents',
          documents.map((document) => document.id),
        )
      ).filter((row) => row.new_value === null);
      expect(new Set(documentRows.map((row) => row.entity_id))).toEqual(new Set(documents.map((document) => document.id)));
      // a exclusão é a linha com valor novo nulo; todas saem na mesma escrita da fazenda
      const farmChange = farmRows.find((row) => row.field === 'name' && row.new_value === null)!.change_id;
      expect(documentRows.every((row) => row.change_id === farmChange)).toBe(true);
      expect(documentRows.some((row) => row.field === 'filename' && row.new_value === null)).toBe(true);

      for (const uploadId of uploadIds) expect((await uploadRow(uploadId))?.status).toBe('deleting');

      const executor = createPeriodicExecutor({
        tasks: [createStorageCleanupTask({ storage: { client: s3, bucket: env.R2_BUCKET }, logger: console })],
        listTenants: async () => [{ id: tenant.id, slug: tenant.slug }],
        withTenant: (tenantId, fn) => db.withTenant(tenantId, fn),
      });
      await executor.runOnce(STORAGE_CLEANUP_TASK);
      for (const key of keys) expect(await objectExists(key)).toBe(false);
      for (const uploadId of uploadIds) expect(await uploadRow(uploadId)).toBeUndefined();
    });

    it('DELETE FROM farms direto, como crm_app na empresa, leva as linhas pelo CASCADE e libera os envios (teste 14)', async () => {
      const { id, uploadIds } = await inactiveFarmWith(2);
      await db.withTenant(tenant.id, (tx) => tx.execute(sql`delete from farms where id = ${id}`));
      const remaining = await db.withTenant(tenant.id, (tx) =>
        tx.select().from(farmDocuments).where(eq(farmDocuments.farmId, id)),
      );
      expect(remaining).toEqual([]);
      for (const uploadId of uploadIds) expect((await uploadRow(uploadId))?.status).toBe('deleting');
    });

    it('GET /farms/:id traz documentCount', async () => {
      const { id } = await inactiveFarmWith(3);
      const read = async (path: string) =>
        json<{ documentCount: number }>(await app.request(farmUrl(id, path), { headers: { cookie: managerCookie } }));
      expect((await read('')).documentCount).toBe(3);
      const empty = await createFarm('Fazenda sem documentos', managerCookie);
      expect(
        (await json<{ documentCount: number }>(await app.request(farmUrl(empty), { headers: { cookie: managerCookie } })))
          .documentCount,
      ).toBe(0);
    });
  });
});
