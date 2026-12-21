// Legenda e capa das fotos da fazenda por HTTP, contra o Postgres: o `PATCH` da legenda, o `PUT` da
// capa (404 cruzado, uma capa só, concorrência), a capa na lista (escolhida, derivada, nula) e o
// histórico. As fotos são gravadas direto no banco, com o envio já `attached`: o que se prova aqui
// é o contrato da legenda e da capa, não o envio ao R2 (isso é de `photos.integration.test.ts`).
import { auditedWrites, commercialStatuses, createDatabase, createPool, farmMedia, storageUploads, userProfiles } from '@crm/db';
import { FARM_NOT_FOUND_MESSAGE, FARM_PHOTO_CAPTION_MAX_LENGTH } from '@crm/shared';
import { loadApiEnv } from '@crm/shared/env';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { createAuth } from '../../../src/modules/auth/auth.js';
import { seedAccessProfiles } from '../../../src/provisioning/seeded-access-profiles.js';
import { createLinkedAccessProfile, createMembership, createTenant, createUserWithPassword } from '../../support/fixtures.js';
import { jsonRequest, loginAs } from '../../support/http.js';
import { asSuperuser } from '../../support/superuser.js';

const env = loadApiEnv();
const RIO_VERDE = '5218805';
const MISSING = '00000000-0000-4000-8000-000000000000';

interface Body {
  error?: { code: string; message: string; field?: string };
  [key: string]: unknown;
}
interface PhotoBody {
  id: string;
  caption: string | null;
  isCover: boolean;
}
interface ListItem {
  id: string;
  name: string;
  cover: { thumbUrl: string } | null;
}
interface HistoryBody {
  entries: {
    title: string;
    children: { title: string; changes: { field: string; from: string | null; to: string | null }[] }[];
  }[];
}

describe('legenda e capa das fotos da fazenda', () => {
  const pool = createPool(env.DATABASE_URL);
  const db = createDatabase(pool);
  const app = createApp({ auth: createAuth({ db, env }), db, env });

  let tenant: Awaited<ReturnType<typeof createTenant>>;
  let managerCookie: string;
  let brokerCookie: string;
  let viewerCookie: string;
  let otherBrokerCookie: string;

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
  const createGallery = async (farmId: string, name: string) => {
    const response = await app.request(farmUrl(farmId, '/galleries'), jsonRequest('POST', { name }, managerCookie));
    expect(response.status).toBe(201);
    return (await json<{ id: string }>(response)).id;
  };

  /** Foto gravada direto no banco, com o envio já `attached` (as variantes têm `etag`, então a URL assina). */
  const seedPhoto = async (farmId: string, galleryId: string, filename: string, displayOrder: number) =>
    db.withTenant(tenant.id, async (tx) => {
      const [upload] = await tx
        .insert(storageUploads)
        .values({
          tenantId: tenant.id,
          purpose: 'farm_photo',
          status: 'attached',
          expiresAt: new Date(Date.now() + 3_600_000),
          variants: ['original', 'display', 'thumb'].map((name) => ({
            name,
            content_type: name === 'original' ? 'image/jpeg' : 'image/webp',
            size_bytes: 10,
            etag: 'etag',
          })),
        })
        .returning();
      // Pela escrita auditada, como a rota de anexar: o histórico monta o filho a partir da auditoria.
      const photo = await auditedWrites(tx, { tenantId: tenant.id, userId: null }).insert(farmMedia, {
        tenantId: tenant.id,
        farmId,
        galleryId,
        kind: 'photo',
        uploadId: upload!.id,
        filename,
        contentType: 'image/jpeg',
        sizeBytes: 10,
        displayOrder,
      });
      return { id: photo.id, uploadId: upload!.id };
    });

  const putCover = (farmId: string, photoId: string, cookie = managerCookie) =>
    app.request(farmUrl(farmId, '/cover'), jsonRequest('PUT', { photoId }, cookie));
  const patchPhoto = (farmId: string, photoId: string, body: unknown, cookie = managerCookie) =>
    app.request(farmUrl(farmId, `/photos/${photoId}`), jsonRequest('PATCH', body, cookie));
  const history = async (farmId: string) =>
    json<HistoryBody>(await app.request(farmUrl(farmId, '/history'), { headers: { cookie: managerCookie } }));
  const covers = async (cookie = managerCookie) => {
    const response = await app.request(`/e/${tenant.slug}/farms?pageSize=100`, { headers: { cookie } });
    expect(response.status).toBe(200);
    return new Map((await json<{ items: ListItem[] }>(response)).items.map((item) => [item.id, item.cover]));
  };
  const flagged = async (farmId: string) =>
    (await db.withTenant(tenant.id, (tx) => tx.select().from(farmMedia).where(eq(farmMedia.farmId, farmId))))
      .filter((photo) => photo.isCover)
      .map((photo) => photo.id);
  /** O envio da miniatura que a URL assinada aponta (a chave do objeto leva o id do envio). */
  const uploadOf = (cover: { thumbUrl: string } | null | undefined) => (cover ? new URL(cover.thumbUrl).pathname : null);

  beforeAll(async () => {
    tenant = await createTenant(db, 'fazendas-capa');
    const manager = await createUserWithPassword(db, 'Gestora');
    const broker = await createUserWithPassword(db, 'Corretor');
    const otherBroker = await createUserWithPassword(db, 'Outro corretor');
    const viewer = await createUserWithPassword(db, 'Leitor');
    for (const user of [manager, broker, otherBroker, viewer])
      await createMembership(db, user.id, tenant.id, { isDefault: true });
    await createLinkedAccessProfile(db, tenant.id, viewer.id, 'Só leitura', {
      permissions: ['fazendas.ver'],
      dataScopes: { fazendas: 'all' },
    });
    await db.withTenant(tenant.id, async (tx) => {
      const ids = await seedAccessProfiles(tx, auditedWrites(tx, { tenantId: tenant.id, userId: null }), tenant.id);
      await tx.insert(userProfiles).values([
        { tenantId: tenant.id, userId: manager.id, profileId: ids.get('Gestor')! },
        { tenantId: tenant.id, userId: broker.id, profileId: ids.get('Corretor')! },
        { tenantId: tenant.id, userId: otherBroker.id, profileId: ids.get('Corretor')! },
      ]);
      await tx.insert(commercialStatuses).values({ tenantId: tenant.id, name: 'Disponível', systemMeaning: 'available' });
    });
    managerCookie = await loginAs(app, manager);
    brokerCookie = await loginAs(app, broker);
    otherBrokerCookie = await loginAs(app, otherBroker);
    viewerCookie = await loginAs(app, viewer);
  });

  afterAll(() => pool.end());

  describe('legenda', () => {
    it('grava, devolve a foto e lista a legenda; vazia ou só espaços vira nula', async () => {
      const farm = await createFarm('Legenda');
      const gallery = await createGallery(farm, 'Sede');
      const photo = await seedPhoto(farm, gallery, 'IMG_4821.jpg', 0);

      const saved = await patchPhoto(farm, photo.id, { caption: '  Curral de manejo  ' });
      expect(saved.status).toBe(200);
      expect(await json<PhotoBody>(saved)).toMatchObject({ id: photo.id, caption: 'Curral de manejo' });
      const list = await json<{ items: PhotoBody[] }>(
        await app.request(farmUrl(farm, `/galleries/${gallery}/photos`), { headers: { cookie: managerCookie } }),
      );
      expect(list.items[0]?.caption).toBe('Curral de manejo');

      for (const empty of ['', '   ', null]) {
        await patchPhoto(farm, photo.id, { caption: 'de novo' });
        const cleared = await patchPhoto(farm, photo.id, { caption: empty });
        expect(cleared.status).toBe(200);
        expect((await json<PhotoBody>(cleared)).caption).toBeNull();
      }
    });

    it('aceita 200 caracteres e recusa 201 com 400', async () => {
      const farm = await createFarm('Legenda limite');
      const photo = await seedPhoto(farm, await createGallery(farm, 'Sede'), 'IMG_1.jpg', 0);
      expect((await patchPhoto(farm, photo.id, { caption: 'a'.repeat(FARM_PHOTO_CAPTION_MAX_LENGTH) })).status).toBe(200);
      const refused = await patchPhoto(farm, photo.id, { caption: 'a'.repeat(FARM_PHOTO_CAPTION_MAX_LENGTH + 1) });
      expect(refused.status).toBe(400);
    });

    it('foto de outra fazenda, inexistente ou id malformado é 404', async () => {
      const farm = await createFarm('Legenda A');
      const other = await createFarm('Legenda B');
      const foreign = await seedPhoto(other, await createGallery(other, 'Sede'), 'IMG_9.jpg', 0);
      expect((await patchPhoto(farm, foreign.id, { caption: 'x' })).status).toBe(404);
      expect((await patchPhoto(farm, MISSING, { caption: 'x' })).status).toBe(404);
      expect((await patchPhoto(farm, 'nao-e-uuid', { caption: 'x' })).status).toBe(404);
      expect((await json(await patchPhoto(farm, foreign.id, { caption: 'x' }))).error?.message).toBe(FARM_NOT_FOUND_MESSAGE);
    });

    it('sem fazendas.editar é 403; fazenda fora do escopo do corretor é 404', async () => {
      const farm = await createFarm('Legenda perm', brokerCookie);
      const photo = await seedPhoto(farm, await createGallery(farm, 'Sede'), 'IMG_2.jpg', 0);
      expect((await patchPhoto(farm, photo.id, { caption: 'x' }, viewerCookie)).status).toBe(403);
      expect((await patchPhoto(farm, photo.id, { caption: 'x' }, otherBrokerCookie)).status).toBe(404);
      expect((await patchPhoto(farm, photo.id, { caption: 'x' }, brokerCookie)).status).toBe(200);
    });

    it('cria a entrada "Legenda alterada: nome" com a mudança; repetir a mesma legenda não cria outra', async () => {
      const farm = await createFarm('Legenda histórico');
      const photo = await seedPhoto(farm, await createGallery(farm, 'Sede'), 'IMG_4821.jpg', 0);
      expect((await patchPhoto(farm, photo.id, { caption: 'Sede da fazenda' })).status).toBe(200);
      const first = await history(farm);
      expect(first.entries[0]?.children).toEqual([
        { title: 'Legenda alterada: IMG_4821.jpg', changes: [{ field: 'Legenda', from: null, to: 'Sede da fazenda' }] },
      ]);
      expect(first.entries[0]?.title).toBe('Legenda alterada');

      expect((await patchPhoto(farm, photo.id, { caption: 'Sede da fazenda' })).status).toBe(200);
      expect((await history(farm)).entries).toHaveLength(first.entries.length);
    });
  });

  describe('capa', () => {
    it('foto de outra fazenda, inexistente ou corpo inválido: 404 e 400; nada muda', async () => {
      const farm = await createFarm('Capa A');
      const other = await createFarm('Capa B');
      const mine = await seedPhoto(farm, await createGallery(farm, 'Sede'), 'IMG_1.jpg', 0);
      const foreign = await seedPhoto(other, await createGallery(other, 'Sede'), 'IMG_2.jpg', 0);
      expect((await putCover(farm, mine.id)).status).toBe(204);

      expect((await putCover(farm, foreign.id)).status).toBe(404);
      expect((await putCover(farm, MISSING)).status).toBe(404);
      expect((await putCover(MISSING, mine.id)).status).toBe(404);
      expect((await app.request(farmUrl(farm, '/cover'), jsonRequest('PUT', { photoId: 'x' }, managerCookie))).status).toBe(400);
      expect(await flagged(farm)).toEqual([mine.id]);
      expect(await flagged(other)).toEqual([]);
    });

    it('a troca mantém uma capa só e é idempotente', async () => {
      const farm = await createFarm('Capa troca');
      const gallery = await createGallery(farm, 'Sede');
      const a = await seedPhoto(farm, gallery, 'A.jpg', 0);
      const b = await seedPhoto(farm, gallery, 'B.jpg', 1);
      expect((await putCover(farm, a.id)).status).toBe(204);
      expect(await flagged(farm)).toEqual([a.id]);
      expect((await putCover(farm, b.id)).status).toBe(204);
      expect(await flagged(farm)).toEqual([b.id]);
      expect((await putCover(farm, b.id)).status).toBe(204);
      expect(await flagged(farm)).toEqual([b.id]);
    });

    it('sem fazendas.editar é 403; fora do escopo do corretor é 404', async () => {
      const farm = await createFarm('Capa perm', brokerCookie);
      const photo = await seedPhoto(farm, await createGallery(farm, 'Sede'), 'A.jpg', 0);
      expect((await putCover(farm, photo.id, viewerCookie)).status).toBe(403);
      expect((await putCover(farm, photo.id, otherBrokerCookie)).status).toBe(404);
      expect((await putCover(farm, photo.id, brokerCookie)).status).toBe(204);
    });

    it('trocar a capa não cria entrada no histórico', async () => {
      const farm = await createFarm('Troca de vitrine');
      const gallery = await createGallery(farm, 'Sede');
      const a = await seedPhoto(farm, gallery, 'A.jpg', 0);
      const b = await seedPhoto(farm, gallery, 'B.jpg', 1);
      const before = (await history(farm)).entries.length;
      expect((await putCover(farm, a.id)).status).toBe(204);
      expect((await putCover(farm, b.id)).status).toBe(204);
      const { entries } = await history(farm);
      expect(entries).toHaveLength(before);
      expect(JSON.stringify(entries)).not.toMatch(/capa/i);
    });

    it('duas trocas esperando a trava da fazenda terminam com uma capa só: a do último a gravar', async () => {
      const farm = await createFarm('Capa concorrência');
      const gallery = await createGallery(farm, 'Sede');
      const a = await seedPhoto(farm, gallery, 'A.jpg', 0);
      const b = await seedPhoto(farm, gallery, 'B.jpg', 1);
      const c = await seedPhoto(farm, gallery, 'C.jpg', 2);
      expect((await putCover(farm, c.id)).status).toBe(204);

      const waiting = async (client: { query: (sql: string) => Promise<{ rows: { n: string }[] }> }, expected: number) => {
        const deadline = Date.now() + 10_000;
        while (Date.now() < deadline) {
          const { rows } = await client.query(
            `select count(*) as n from pg_stat_activity where wait_event_type = 'Lock' and wait_event in ('transactionid', 'tuple') and pid <> pg_backend_pid()`,
          );
          if (Number(rows[0]!.n) >= expected) return;
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
        throw new Error(`Esperava ${expected} pedido(s) na trava da fazenda.`);
      };

      const [responseA, responseB] = await asSuperuser(async (client) => {
        await client.query('begin');
        await client.query('select id from farms where id = $1 for no key update', [farm]);
        const first = putCover(farm, a.id);
        await waiting(client, 1);
        // A espera na trava da fazenda (confirmado em `pg_stat_activity`); B entra depois e a trava só solta
        // com A e B pendentes. O que se afirma é o resultado: uma capa só, a de B. Sem a trava, A não espera e
        // `waiting` esgota o prazo.
        const second = putCover(farm, b.id);
        await new Promise((resolve) => setTimeout(resolve, 750));
        await client.query('commit');
        return Promise.all([first, second]);
      });

      expect(responseA.status).toBe(204);
      expect(responseB.status).toBe(204);
      expect(await flagged(farm)).toEqual([b.id]);
    }, 30_000);
  });

  describe('capa na lista de fazendas', () => {
    it('a escolhida, depois a derivada (primeira foto da primeira galeria com foto), depois nula', async () => {
      const farm = await createFarm('Capa lista');
      const empty = await createGallery(farm, 'Vazia');
      const sede = await createGallery(farm, 'Sede');
      const lavoura = await createGallery(farm, 'Lavoura');
      // `display_order` em desacordo com a ordem de inserção (e do id): a derivada é a de menor ordem.
      const late = await seedPhoto(farm, sede, 'TARDE.jpg', 5);
      const early = await seedPhoto(farm, sede, 'CEDO.jpg', 1);
      const crop = await seedPhoto(farm, lavoura, 'LAVOURA.jpg', 0);
      expect(empty).toBeDefined();

      expect(uploadOf((await covers()).get(farm))).toContain(early.uploadId);

      expect((await putCover(farm, crop.id)).status).toBe(204);
      expect(uploadOf((await covers()).get(farm))).toContain(crop.uploadId);
      expect(uploadOf((await covers()).get(farm))).not.toContain(late.uploadId);

      // Apagar a galeria da capa: volta a derivada.
      expect(
        (await app.request(farmUrl(farm, `/galleries/${lavoura}`), { method: 'DELETE', headers: { cookie: managerCookie } }))
          .status,
      ).toBe(204);
      expect(uploadOf((await covers()).get(farm))).toContain(early.uploadId);

      expect(
        (await app.request(farmUrl(farm, `/galleries/${sede}`), { method: 'DELETE', headers: { cookie: managerCookie } })).status,
      ).toBe(204);
      expect((await covers()).get(farm)).toBeNull();
    });

    it('fazenda sem foto tem cover nulo; o escopo do corretor vale antes da capa', async () => {
      const own = await createFarm('Capa própria', brokerCookie);
      const foreign = await createFarm('Capa alheia', managerCookie);
      await seedPhoto(own, await createGallery(own, 'Sede'), 'A.jpg', 0);
      await seedPhoto(foreign, await createGallery(foreign, 'Sede'), 'B.jpg', 0);
      const seen = await covers(brokerCookie);
      expect(seen.get(own)).not.toBeNull();
      expect(seen.has(foreign)).toBe(false);
      const empty = await createFarm('Sem foto', brokerCookie);
      expect((await covers(brokerCookie)).get(empty)).toBeNull();
    });
  });

  describe('detalhe da fazenda', () => {
    it('traz photoCount com as fotos de todas as galerias', async () => {
      const farm = await createFarm('Contagem');
      const read = async () =>
        (await json<{ photoCount: number }>(await app.request(farmUrl(farm), { headers: { cookie: managerCookie } }))).photoCount;
      expect(await read()).toBe(0);
      const sede = await createGallery(farm, 'Sede');
      const lavoura = await createGallery(farm, 'Lavoura');
      await seedPhoto(farm, sede, 'A.jpg', 0);
      await seedPhoto(farm, sede, 'B.jpg', 1);
      await seedPhoto(farm, lavoura, 'C.jpg', 0);
      expect(await read()).toBe(3);
    });

    it('traz a capa com a foto, a galeria, a legenda e as duas variantes; a mesma regra da lista', async () => {
      const farm = await createFarm('Capa na ficha');
      const read = async () => {
        const response = await app.request(farmUrl(farm), { headers: { cookie: managerCookie } });
        expect(response.status).toBe(200);
        return (await json<{ cover: Record<string, string | null> | null }>(response)).cover;
      };
      expect(await read()).toBeNull();

      const sede = await createGallery(farm, 'Sede');
      const lavoura = await createGallery(farm, 'Lavoura');
      const late = await seedPhoto(farm, sede, 'TARDE.jpg', 5);
      const early = await seedPhoto(farm, sede, 'CEDO.jpg', 1);
      const crop = await seedPhoto(farm, lavoura, 'LAVOURA.jpg', 0);
      expect(late).toBeDefined();

      // Derivada: a primeira foto da primeira galeria, sem legenda.
      const derived = await read();
      expect(derived).toMatchObject({ photoId: early.id, galleryId: sede, caption: null });
      expect(new URL(derived!.thumbUrl!).pathname).toContain(early.uploadId);
      expect(new URL(derived!.displayUrl!).pathname).toContain(early.uploadId);
      expect(derived!.displayUrl).not.toBe(derived!.thumbUrl);
      // É a mesma foto que a lista mostra.
      expect(uploadOf((await covers()).get(farm))).toContain(early.uploadId);

      // Escolhida, com a legenda.
      expect((await patchPhoto(farm, crop.id, { caption: 'Pivô central' })).status).toBe(200);
      expect((await putCover(farm, crop.id)).status).toBe(204);
      expect(await read()).toMatchObject({ photoId: crop.id, galleryId: lavoura, caption: 'Pivô central' });

      // A capa removida deixa a derivada.
      expect(
        (await app.request(farmUrl(farm, '/photos/remove'), jsonRequest('POST', { ids: [crop.id] }, managerCookie))).status,
      ).toBe(204);
      expect(await read()).toMatchObject({ photoId: early.id, galleryId: sede });
    });

    it('POST e PATCH devolvem a mesma ficha, com a capa', async () => {
      const created = await app.request(
        `/e/${tenant.slug}/farms`,
        jsonRequest('POST', { name: 'Capa no save', municipalityIbgeCode: RIO_VERDE, totalAreaHa: '100' }, managerCookie),
      );
      const farm = await json<{ id: string; cover: unknown }>(created);
      expect(farm.cover).toBeNull();
      const photo = await seedPhoto(farm.id, await createGallery(farm.id, 'Sede'), 'A.jpg', 0);
      const patched = await app.request(farmUrl(farm.id), jsonRequest('PATCH', { name: 'Capa no save 2' }, managerCookie));
      expect(patched.status).toBe(200);
      expect((await json<{ cover: { photoId: string } }>(patched)).cover.photoId).toBe(photo.id);
    });
  });
});
