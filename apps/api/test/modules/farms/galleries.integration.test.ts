// Galerias da fazenda por HTTP, contra o Postgres: nome único pelo índice, teto, ordem,
// histórico, permissões, escopo de dados, fazenda desativada e a exclusão da fazenda.
import { auditedWrites, auditLog, commercialStatuses, createDatabase, createPool, farmGalleries, userProfiles } from '@crm/db';
import {
  FARM_GALLERIES_LIMIT,
  FARM_GALLERY_LIMIT_MESSAGE,
  FARM_GALLERY_NAME_TAKEN_MESSAGE,
  FARM_GALLERY_ORDER_MISMATCH_MESSAGE,
  FARM_NOT_FOUND_MESSAGE,
  HISTORY_PAGE_SIZE,
} from '@crm/shared';
import { loadApiEnv } from '@crm/shared/env';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { createAuth } from '../../../src/modules/auth/auth.js';
import { seedAccessProfiles } from '../../../src/provisioning/seeded-access-profiles.js';
import { createLinkedAccessProfile, createMembership, createTenant, createUserWithPassword } from '../../support/fixtures.js';
import { jsonRequest, loginAs } from '../../support/http.js';

const env = loadApiEnv();
const RIO_VERDE = '5218805';
const MISSING = '0197c000-0000-7000-8000-00000000dead';

interface Body {
  error?: { code: string; message: string; field?: string };
  [key: string]: unknown;
}
interface GalleryBody {
  id: string;
  name: string;
  photoCount: number;
  preview: unknown;
}
interface HistoryBody {
  entries: {
    title: string;
    children: { title: string; changes: { field: string; from: string | null; to: string | null }[] }[];
  }[];
}

describe('galerias da fazenda', () => {
  const pool = createPool(env.DATABASE_URL);
  const db = createDatabase(pool);
  const app = createApp({ auth: createAuth({ db, env }), db, env });

  let tenant: Awaited<ReturnType<typeof createTenant>>;
  let managerCookie: string;
  let brokerCookie: string;
  let viewerCookie: string;
  let farmId: string;
  let otherFarmId: string;
  let brokerFarmId: string;

  const farmUrl = (id: string, path = '') => `/e/${tenant.slug}/farms/${id}${path}`;
  const json = async <T = Body>(response: Response) => (await response.json()) as T;

  const createFarm = async (name: string, cookie = managerCookie) => {
    const response = await app.request(
      `/e/${tenant.slug}/farms`,
      jsonRequest('POST', { name, municipalityIbgeCode: RIO_VERDE, totalAreaHa: '100' }, cookie),
    );
    expect(response.status).toBe(201);
    return (await json<{ id: string }>(response)).id;
  };
  const create = (id: string, name: string, cookie = managerCookie) =>
    app.request(farmUrl(id, '/galleries'), jsonRequest('POST', { name }, cookie));
  const rename = (id: string, galleryId: string, name: string, cookie = managerCookie) =>
    app.request(farmUrl(id, `/galleries/${galleryId}`), jsonRequest('PATCH', { name }, cookie));
  const reorder = (id: string, ids: string[], cookie = managerCookie) =>
    app.request(farmUrl(id, '/galleries/order'), jsonRequest('PUT', { ids }, cookie));
  const remove = (id: string, galleryId: string, cookie = managerCookie) =>
    app.request(farmUrl(id, `/galleries/${galleryId}`), { method: 'DELETE', headers: { cookie } });
  const list = async (id = farmId, cookie = managerCookie) => {
    const response = await app.request(farmUrl(id, '/galleries'), { headers: { cookie } });
    expect(response.status).toBe(200);
    return (await json<{ items: GalleryBody[] }>(response)).items;
  };
  const createdGallery = async (id: string, name: string, cookie = managerCookie) => {
    const response = await create(id, name, cookie);
    expect(response.status).toBe(201);
    return json<GalleryBody>(response);
  };
  const history = async (id = farmId) =>
    json<HistoryBody>(await app.request(farmUrl(id, '/history'), { headers: { cookie: managerCookie } }));

  beforeAll(async () => {
    tenant = await createTenant(db, 'fazendas-galerias');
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
    });
    managerCookie = await loginAs(app, manager);
    brokerCookie = await loginAs(app, broker);
    viewerCookie = await loginAs(app, viewer);
    farmId = await createFarm('Fazenda da Gestora');
    otherFarmId = await createFarm('Outra fazenda da Gestora');
    brokerFarmId = await createFarm('Fazenda do Corretor', brokerCookie);
  });

  afterAll(async () => {
    await pool.end();
  });

  describe('nome único (critério 1)', () => {
    it('"Sede" entra; "sede " e "Séde" dão 409 com a mensagem; o mesmo nome em outra fazenda passa', async () => {
      const first = await create(farmId, 'Sede');
      expect(first.status).toBe(201);
      expect(await json<GalleryBody>(first)).toMatchObject({ name: 'Sede', photoCount: 0, preview: null });

      for (const name of ['sede ', 'Séde']) {
        const response = await create(farmId, name);
        expect(response.status).toBe(409);
        expect((await json(response)).error).toMatchObject({ code: 'conflict', message: FARM_GALLERY_NAME_TAKEN_MESSAGE });
      }
      expect((await create(otherFarmId, 'Sede')).status).toBe(201);
    });

    it('dois inserts concorrentes do mesmo nome: um 201 e um 409 (a garantia é do índice)', async () => {
      const farm = await createFarm('Fazenda da concorrência');
      const responses = await Promise.all([create(farm, 'Represa'), create(farm, 'represa')]);
      expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
      expect(await list(farm)).toHaveLength(1);
    });

    it('renomear para o nome de outra galeria da fazenda dá 409; para o próprio nome mudando só a caixa passa', async () => {
      const farm = await createFarm('Fazenda dos renomeios');
      const a = await createdGallery(farm, 'Lavoura');
      const b = await createdGallery(farm, 'Curral');
      const clash = await rename(farm, b.id, 'LAVOURA');
      expect(clash.status).toBe(409);
      expect((await json(clash)).error?.message).toBe(FARM_GALLERY_NAME_TAKEN_MESSAGE);
      expect((await rename(farm, a.id, 'LAVOURA')).status).toBe(200);
    });

    it('nome inválido é 400 no campo name: vazio, com barra, com controle, longo demais', async () => {
      for (const name of ['', '   ', 'a/b', 'a\\b', 'a\nb', 'a'.repeat(81)]) {
        const response = await create(farmId, name);
        expect(response.status).toBe(400);
      }
    });

    it('apara as pontas do nome', async () => {
      const farm = await createFarm('Fazenda do aparo');
      expect((await createdGallery(farm, '  Casa  ')).name).toBe('Casa');
    });
  });

  describe('teto, ordem e histórico (critério 2)', () => {
    it('a galeria nova entra no fim; a 51ª é 400 com a mensagem do teto', async () => {
      const farm = await createFarm('Fazenda cheia');
      for (let index = 1; index <= FARM_GALLERIES_LIMIT; index += 1) await createdGallery(farm, `Galeria ${index}`);
      const response = await create(farm, 'Galeria 51');
      expect(response.status).toBe(400);
      expect((await json(response)).error?.message).toBe(FARM_GALLERY_LIMIT_MESSAGE);
      const names = (await list(farm)).map((item) => item.name);
      expect(names).toHaveLength(FARM_GALLERIES_LIMIT);
      expect(names[0]).toBe('Galeria 1');
      expect(names.at(-1)).toBe('Galeria 50');
    });

    it('reordenar grava a nova ordem; lista divergente (faltando, sobrando, repetida, de outra fazenda) é 400', async () => {
      const farm = await createFarm('Fazenda da ordem');
      const [a, b, c] = [await createdGallery(farm, 'A'), await createdGallery(farm, 'B'), await createdGallery(farm, 'C')];
      const foreign = await createdGallery(otherFarmId, 'Alheia à ordem');

      expect((await reorder(farm, [c!.id, a!.id, b!.id])).status).toBe(204);
      expect((await list(farm)).map((item) => item.name)).toEqual(['C', 'A', 'B']);

      for (const ids of [[a!.id, b!.id], [a!.id, b!.id, c!.id, MISSING], [a!.id, a!.id, b!.id], [a!.id, b!.id, foreign.id], []]) {
        const response = await reorder(farm, ids);
        expect(response.status).toBe(400);
        expect((await json(response)).error?.message).toBe(FARM_GALLERY_ORDER_MISMATCH_MESSAGE);
      }
      expect((await list(farm)).map((item) => item.name)).toEqual(['C', 'A', 'B']);
    });

    it('criar, renomear e apagar aparecem no histórico; reordenar não cria entrada visível', async () => {
      const farm = await createFarm('Fazenda do histórico');
      const sede = await createdGallery(farm, 'Sede');
      const lavoura = await createdGallery(farm, 'Lavoura');
      expect((await reorder(farm, [lavoura.id, sede.id])).status).toBe(204);
      const afterReorder = await history(farm);
      expect(afterReorder.entries.map((entry) => entry.title)).toEqual([
        'Galeria criada',
        'Galeria criada',
        'Fazenda cadastrada',
      ]);

      expect((await rename(farm, sede.id, 'Casa sede')).status).toBe(200);
      expect((await remove(farm, lavoura.id)).status).toBe(204);
      const { entries } = await history(farm);
      expect(entries[0]).toMatchObject({ title: 'Galeria apagada', children: [{ title: 'Galeria apagada: Lavoura' }] });
      expect(entries[1]).toMatchObject({
        title: 'Galeria renomeada',
        children: [{ title: 'Galeria renomeada: Casa sede', changes: [{ field: 'Nome', from: 'Sede', to: 'Casa sede' }] }],
      });
      expect(entries[2]?.children[0]?.title).toBe('Galeria criada: Lavoura');
      expect(entries[3]?.children[0]?.title).toBe('Galeria criada: Sede');
    });

    it('muitas reordenações seguidas não deixam a primeira página do histórico vazia', async () => {
      const farm = await createFarm('Fazenda das reordenações');
      const a = await createdGallery(farm, 'A');
      const b = await createdGallery(farm, 'B');
      for (let turn = 0; turn <= HISTORY_PAGE_SIZE; turn += 1) {
        expect((await reorder(farm, turn % 2 === 0 ? [b.id, a.id] : [a.id, b.id])).status).toBe(204);
      }
      const { entries } = await history(farm);
      expect(entries.map((entry) => entry.title)).toEqual(['Galeria criada', 'Galeria criada', 'Fazenda cadastrada']);
      const orderRows = await db.withTenant(tenant.id, (tx) => tx.select().from(auditLog).where(eq(auditLog.entityId, a.id)));
      expect(orderRows.filter((row) => row.field === 'display_order')).toHaveLength(1);
    });

    it('renomear sem mudança efetiva é 200 sem entrada no histórico', async () => {
      const farm = await createFarm('Fazenda do renomear igual');
      const gallery = await createdGallery(farm, 'Sede');
      const before = (await history(farm)).entries.length;
      const response = await rename(farm, gallery.id, ' Sede ');
      expect(response.status).toBe(200);
      expect((await history(farm)).entries).toHaveLength(before);
    });

    it('apagar remove a galeria; apagar de novo é 404', async () => {
      const farm = await createFarm('Fazenda do apagar');
      const gallery = await createdGallery(farm, 'Sede');
      expect((await remove(farm, gallery.id)).status).toBe(204);
      expect(await list(farm)).toEqual([]);
      expect((await remove(farm, gallery.id)).status).toBe(404);
    });
  });

  describe('permissão, escopo e vínculo (critério 3)', () => {
    it('sem fazendas.editar: ler passa; criar, renomear, reordenar e apagar dão 403', async () => {
      const gallery = await createdGallery(farmId, 'Para o leitor');
      expect((await list(farmId, viewerCookie)).map((item) => item.name)).toContain('Para o leitor');
      expect((await create(farmId, 'Nova', viewerCookie)).status).toBe(403);
      expect((await rename(farmId, gallery.id, 'Outra', viewerCookie)).status).toBe(403);
      expect((await reorder(farmId, [gallery.id], viewerCookie)).status).toBe(403);
      expect((await remove(farmId, gallery.id, viewerCookie)).status).toBe(403);
    });

    it('Corretor (escopo own) em fazenda alheia: 404 em todas as rotas; na própria, funciona', async () => {
      const gallery = await createdGallery(farmId, 'Alheia ao corretor');
      const notFound = [
        await app.request(farmUrl(farmId, '/galleries'), { headers: { cookie: brokerCookie } }),
        await create(farmId, 'X', brokerCookie),
        await rename(farmId, gallery.id, 'Y', brokerCookie),
        await reorder(farmId, [gallery.id], brokerCookie),
        await remove(farmId, gallery.id, brokerCookie),
      ];
      for (const response of notFound) {
        expect(response.status).toBe(404);
        expect((await json(response)).error?.message).toBe(FARM_NOT_FOUND_MESSAGE);
      }
      expect((await create(brokerFarmId, 'Do corretor', brokerCookie)).status).toBe(201);
      expect((await list(brokerFarmId, brokerCookie)).map((item) => item.name)).toEqual(['Do corretor']);
    });

    it('galeria de outra fazenda e id malformado: 404', async () => {
      const foreign = await createdGallery(otherFarmId, 'De outra fazenda');
      expect((await rename(farmId, foreign.id, 'Nome novo')).status).toBe(404);
      expect((await remove(farmId, foreign.id)).status).toBe(404);
      expect((await rename(farmId, 'nao-e-id', 'Nome novo')).status).toBe(404);
      expect((await rename(farmId, MISSING, 'Nome novo')).status).toBe(404);
      expect((await app.request(farmUrl('nao-e-id', '/galleries'), { headers: { cookie: managerCookie } })).status).toBe(404);
      expect((await list(otherFarmId)).map((item) => item.name)).toContain('De outra fazenda');
    });
  });

  describe('fazenda desativada (critério 5)', () => {
    it('criar, renomear e apagar funcionam', async () => {
      const farm = await createFarm('Fazenda desativada');
      const status = await db.withTenant(tenant.id, async (tx) => {
        const [created] = await tx
          .insert(commercialStatuses)
          .values({ tenantId: tenant.id, name: 'Desativada', systemMeaning: 'inactive' })
          .returning();
        return created!.id;
      });
      expect((await app.request(farmUrl(farm), jsonRequest('PATCH', { commercialStatusId: status }, managerCookie))).status).toBe(
        200,
      );
      const gallery = await createdGallery(farm, 'Sede');
      expect((await rename(farm, gallery.id, 'Casa sede')).status).toBe(200);
      expect((await remove(farm, gallery.id)).status).toBe(204);
    });
  });

  describe('excluir a fazenda', () => {
    it('apaga as galerias por escrita auditada, no mesmo change_id da fazenda', async () => {
      const farm = await createFarm('Fazenda a excluir');
      const gallery = await createdGallery(farm, 'Sede');
      const status = await db.withTenant(tenant.id, async (tx) => {
        const [found] = await tx.select().from(commercialStatuses).where(eq(commercialStatuses.systemMeaning, 'inactive'));
        return found!.id;
      });
      expect((await app.request(farmUrl(farm), jsonRequest('PATCH', { commercialStatusId: status }, managerCookie))).status).toBe(
        200,
      );
      const response = await app.request(farmUrl(farm), { method: 'DELETE', headers: { cookie: managerCookie } });
      expect(response.status).toBe(204);

      const rows = await db.withTenant(tenant.id, (tx) => tx.select().from(auditLog).where(eq(auditLog.entityId, gallery.id)));
      const deleted = rows.filter((row) => row.entity === 'farm_galleries' && row.field === 'id' && row.oldValue === gallery.id);
      expect(deleted).toHaveLength(1);
      const farmRows = await db.withTenant(tenant.id, (tx) => tx.select().from(auditLog).where(eq(auditLog.entityId, farm)));
      expect(farmRows.some((row) => row.changeId === deleted[0]!.changeId)).toBe(true);
      expect(
        await db.withTenant(tenant.id, (tx) => tx.select().from(farmGalleries).where(eq(farmGalleries.farmId, farm))),
      ).toEqual([]);
    });
  });
});
