// Reordenar, mover e remover fotos da galeria por HTTP, contra o Postgres e o Silo
// (`docs/specs/fase-1-fazendas-galerias.md`: Fotos, Travas e concorrência, Histórico).
// As fotos são semeadas direto no banco: o que se prova aqui é a API de lote, não o envio.
import { DeleteObjectsCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { auditedWrites, commercialStatuses, createDatabase, createPool, farmMedia, storageUploads, userProfiles } from '@crm/db';
import { FARM_PHOTOS_PER_GALLERY_LIMIT, FARM_PHOTO_LIMIT_MESSAGE, farmPhotoTypeOf } from '@crm/shared';
import { loadApiEnv } from '@crm/shared/env';
import { asc, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { createAuth } from '../../../src/modules/auth/auth.js';
import { seedAccessProfiles } from '../../../src/provisioning/seeded-access-profiles.js';
import { createS3Client } from '../../../src/storage/s3-client.js';
import { createLinkedAccessProfile, createMembership, createTenant, createUserWithPassword } from '../../support/fixtures.js';
import { jsonRequest, loginAs } from '../../support/http.js';

const env = loadApiEnv();
const RIO_VERDE = '5218805';
const MISSING = '00000000-0000-4000-8000-000000000000';

interface Body {
  error?: { code: string; message: string; field?: string };
  [key: string]: unknown;
}
interface HistoryBody {
  entries: { title: string; changeId: string; children: { title: string }[] }[];
}

describe('reordenar, mover e remover fotos', () => {
  const pool = createPool(env.DATABASE_URL);
  const db = createDatabase(pool);
  const s3 = createS3Client(env);
  const app = createApp({ auth: createAuth({ db, env }), db, env });

  let tenant: Awaited<ReturnType<typeof createTenant>>;
  let managerCookie: string;
  let viewerCookie: string;
  let farmId: string;
  let otherFarmId: string;
  let inactiveId: string;

  const farmUrl = (id: string, path = '') => `/e/${tenant.slug}/farms/${id}${path}`;
  const json = async <T = Body>(response: Response) => (await response.json()) as T;
  const post = (path: string, body: unknown, farm = farmId, cookie = managerCookie) =>
    app.request(farmUrl(farm, path), jsonRequest('POST', body, cookie));

  const createFarm = async (name: string) => {
    const response = await app.request(
      `/e/${tenant.slug}/farms`,
      jsonRequest('POST', { name, municipalityIbgeCode: RIO_VERDE, totalAreaHa: '100' }, managerCookie),
    );
    expect(response.status).toBe(201);
    return (await json<{ id: string }>(response)).id;
  };
  const createGallery = async (name: string, farm = farmId) => {
    const response = await app.request(farmUrl(farm, '/galleries'), jsonRequest('POST', { name }, managerCookie));
    expect(response.status).toBe(201);
    return (await json<{ id: string }>(response)).id;
  };

  /**
   * Semeia fotos direto no banco, na ordem; devolve os ids na ordem de criação. Com `audited`, cada
   * foto entra pelo wrapper de auditoria (como o anexar), para o histórico conhecer a foto e a fazenda dela.
   */
  const seed = async (gallery: string, names: string[], farm = farmId, firstOrder = 0, audited = false) =>
    db.withTenant(tenant.id, async (tx) => {
      const uploads = await tx
        .insert(storageUploads)
        .values(
          names.map(() => ({
            tenantId: tenant.id,
            purpose: 'farm_photo',
            status: 'attached' as const,
            variants: [],
            expiresAt: new Date(),
          })),
        )
        .returning();
      const values = uploads.map((upload, index) => ({
        tenantId: tenant.id,
        farmId: farm,
        galleryId: gallery,
        kind: 'photo',
        uploadId: upload.id,
        filename: names[index]!,
        contentType: 'image/jpeg',
        sizeBytes: 1,
        displayOrder: firstOrder + index,
      }));
      if (audited) {
        const writes = auditedWrites(tx, { tenantId: tenant.id, userId: null });
        const rows = [];
        for (const value of values) rows.push(await writes.insert(farmMedia, value));
        return rows.map((row) => ({ id: row.id, uploadId: row.uploadId }));
      }
      const rows = await tx.insert(farmMedia).values(values).returning();
      return rows.map((row) => ({ id: row.id, uploadId: row.uploadId }));
    });
  const names = (prefix: string, count: number) => Array.from({ length: count }, (_, n) => `${prefix}-${n + 1}.jpg`);

  const listOf = async (gallery: string) =>
    db.withTenant(tenant.id, (tx) =>
      tx
        .select({ id: farmMedia.id, filename: farmMedia.filename, order: farmMedia.displayOrder, cover: farmMedia.isCover })
        .from(farmMedia)
        .where(eq(farmMedia.galleryId, gallery))
        .orderBy(asc(farmMedia.displayOrder), asc(farmMedia.id)),
    );
  const filenames = async (gallery: string) => (await listOf(gallery)).map((row) => row.filename);
  const countOf = async (gallery: string) => (await listOf(gallery)).length;
  const history = async () =>
    json<HistoryBody>(await app.request(farmUrl(farmId, '/history'), { headers: { cookie: managerCookie } }));
  const auditCount = () =>
    db
      .withTenant(tenant.id, (tx) => tx.execute<{ total: string }>(sql`select count(*)::text as total from audit_log`))
      .then(({ rows }) => Number(rows[0]!.total));
  const uploadStatuses = async (uploadIds: string[]) =>
    (await db.withTenant(tenant.id, (tx) => tx.select().from(storageUploads).where(inArray(storageUploads.id, uploadIds)))).map(
      (upload) => upload.status,
    );

  const sendPhoto = async (filename: string) => {
    const variants = [
      { name: 'original', contentType: farmPhotoTypeOf(filename)!, size: 12 },
      { name: 'display', contentType: 'image/webp', size: 8 },
      { name: 'thumb', contentType: 'image/webp', size: 4 },
    ];
    const response = await app.request(
      `/e/${tenant.slug}/uploads`,
      jsonRequest('POST', { purpose: 'farm_photo', variants }, managerCookie),
    );
    expect(response.status).toBe(201);
    const body = await json<{ uploadId: string; variants: { name: string; url: string; headers: Record<string, string> }[] }>(
      response,
    );
    for (const signed of body.variants) {
      const size = variants.find((variant) => variant.name === signed.name)!.size;
      const put = await fetch(signed.url, { method: 'PUT', headers: signed.headers, body: Buffer.alloc(size, 'a') });
      expect(put.status).toBe(200);
    }
    return body.uploadId;
  };

  beforeAll(async () => {
    tenant = await createTenant(db, 'fazendas-fotos-lote');
    const manager = await createUserWithPassword(db, 'Gestora');
    const viewer = await createUserWithPassword(db, 'Leitor');
    for (const user of [manager, viewer]) await createMembership(db, user.id, tenant.id, { isDefault: true });
    await createLinkedAccessProfile(db, tenant.id, viewer.id, 'Só leitura', {
      permissions: ['fazendas.ver'],
      dataScopes: { fazendas: 'all' },
    });
    await db.withTenant(tenant.id, async (tx) => {
      const ids = await seedAccessProfiles(tx, auditedWrites(tx, { tenantId: tenant.id, userId: null }), tenant.id);
      await tx.insert(userProfiles).values([{ tenantId: tenant.id, userId: manager.id, profileId: ids.get('Gestor')! }]);
      await tx.insert(commercialStatuses).values({ tenantId: tenant.id, name: 'Disponível', systemMeaning: 'available' });
      const [inactive] = await tx
        .insert(commercialStatuses)
        .values({ tenantId: tenant.id, name: 'Desativada', systemMeaning: 'inactive' })
        .returning();
      inactiveId = inactive!.id;
    });
    managerCookie = await loginAs(app, manager);
    viewerCookie = await loginAs(app, viewer);
    farmId = await createFarm('Fazenda das fotos');
    otherFarmId = await createFarm('Outra fazenda');
  });

  afterAll(async () => {
    const { Contents = [] } = await s3.send(new ListObjectsV2Command({ Bucket: env.R2_BUCKET, Prefix: `${tenant.id}/` }));
    if (Contents.length > 0) {
      await s3.send(
        new DeleteObjectsCommand({ Bucket: env.R2_BUCKET, Delete: { Objects: Contents.map(({ Key }) => ({ Key })) } }),
      );
    }
    s3.destroy();
    await pool.end();
  });

  describe('reordenar', () => {
    it('grava a nova ordem sem criar entrada no histórico nem linha de auditoria', async () => {
      const gallery = await createGallery('Ordem');
      const photos = await seed(gallery, names('o', 4));
      const before = await auditCount();
      const response = await app.request(
        farmUrl(farmId, `/galleries/${gallery}/photos/order`),
        jsonRequest('PUT', { ids: [photos[3]!.id, photos[0]!.id, photos[1]!.id, photos[2]!.id] }, managerCookie),
      );
      expect(response.status).toBe(204);
      expect(await filenames(gallery)).toEqual(['o-4.jpg', 'o-1.jpg', 'o-2.jpg', 'o-3.jpg']);
      expect(await auditCount()).toBe(before);
    });

    it('regrava só as fotos que mudaram de posição', async () => {
      const gallery = await createGallery('Só o que mudou');
      const photos = await seed(gallery, names('m', 3));
      // a primeira fica onde está; só as duas últimas trocam
      const response = await app.request(
        farmUrl(farmId, `/galleries/${gallery}/photos/order`),
        jsonRequest('PUT', { ids: [photos[0]!.id, photos[2]!.id, photos[1]!.id] }, managerCookie),
      );
      expect(response.status).toBe(204);
      expect(await filenames(gallery)).toEqual(['m-1.jpg', 'm-3.jpg', 'm-2.jpg']);
    });

    it.each([
      ['faltando uma foto', (ids: string[]) => ids.slice(1)],
      ['com um id repetido', (ids: string[]) => [...ids.slice(1), ids[1]!]],
      ['com uma foto de fora', (ids: string[]) => [...ids.slice(1), MISSING]],
      ['vazia', () => []],
    ])('lista divergente (%s) é 400 e nada muda', async (_label, mutate) => {
      const gallery = await createGallery(`Diverge ${_label}`);
      const photos = await seed(gallery, names('d', 3));
      const ids = photos.map((photo) => photo.id);
      const response = await app.request(
        farmUrl(farmId, `/galleries/${gallery}/photos/order`),
        jsonRequest('PUT', { ids: mutate(ids) }, managerCookie),
      );
      expect(response.status).toBe(400);
      expect(await filenames(gallery)).toEqual(['d-1.jpg', 'd-2.jpg', 'd-3.jpg']);
    });

    it('galeria de outra fazenda é 404; sem fazendas.editar é 403', async () => {
      const gallery = await createGallery('Escopo ordem');
      await seed(gallery, names('e', 1));
      const url = farmUrl(otherFarmId, `/galleries/${gallery}/photos/order`);
      expect((await app.request(url, jsonRequest('PUT', { ids: [] }, managerCookie))).status).toBe(404);
      const forbidden = await app.request(
        farmUrl(farmId, `/galleries/${gallery}/photos/order`),
        jsonRequest('PUT', { ids: [] }, viewerCookie),
      );
      expect(forbidden.status).toBe(403);
    });
  });

  describe('mover', () => {
    it('deduplica os ids, leva as fotos ao fim do destino na ordem de origem e registra uma entrada agrupada', async () => {
      const source = await createGallery('Sede');
      const target = await createGallery('Represa');
      const sources = await seed(source, names('s', 8), farmId, 0, true);
      await seed(target, ['r-1.jpg', 'r-2.jpg']);
      // fora de ordem e com repetidos: vale a ordem da origem, não a do pedido
      const asked = [...sources].reverse().map((photo) => photo.id);
      const response = await post('/photos/move', { ids: [...asked, asked[0]!], galleryId: target });
      expect(response.status).toBe(200);
      expect(await json(response)).toEqual({ moved: 8 });
      expect(await filenames(target)).toEqual(['r-1.jpg', 'r-2.jpg', ...names('s', 8)]);
      expect(await countOf(source)).toBe(0);

      const titles = (await history()).entries.flatMap((entry) => entry.children.map((child) => child.title));
      expect(titles).toContain('8 fotos movidas de Sede para Represa');
      expect(titles.filter((title) => title.includes('movida'))).toHaveLength(1);
    });

    it('de várias origens: a galeria de origem pela ordem dela, depois a posição da foto, não a ordem do pedido nem a dos ids', async () => {
      const first = await createGallery('Origem 1');
      const second = await createGallery('Origem 2');
      const target = await createGallery('Destino misto');
      const a = await seed(first, ['a1.jpg', 'a2.jpg', 'a3.jpg']);
      const b = await seed(second, ['b1.jpg', 'b2.jpg']);
      // a posição na galeria é contrária à ordem de criação (e dos ids)
      await db.withTenant(tenant.id, async (tx) => {
        for (const [photo, order] of [
          [a[0], 2],
          [a[1], 0],
          [a[2], 1],
          [b[0], 1],
          [b[1], 0],
        ] as const) {
          await tx.update(farmMedia).set({ displayOrder: order }).where(eq(farmMedia.id, photo!.id));
        }
      });
      const asked = [b[0], a[0], b[1], a[2], a[1]].map((photo) => photo!.id);
      expect((await post('/photos/move', { ids: asked, galleryId: target })).status).toBe(200);
      expect(await filenames(target)).toEqual(['a2.jpg', 'a3.jpg', 'a1.jpg', 'b2.jpg', 'b1.jpg']);
    });

    it('um pedido é um change_id; mover uma foto só dá o título singular', async () => {
      const source = await createGallery('Casa');
      const target = await createGallery('Curral');
      const [photo] = await seed(source, ['casa-1.jpg'], farmId, 0, true);
      expect((await post('/photos/move', { ids: [photo!.id], galleryId: target })).status).toBe(200);
      const { rows } = await db.withTenant(tenant.id, (tx) =>
        tx.execute<{ change_id: string }>(
          sql`select distinct change_id from audit_log where entity = 'farm_media' and entity_id = ${photo!.id} and field = 'gallery_id' and old_value is not null`,
        ),
      );
      expect(rows).toHaveLength(1);
      const titles = (await history()).entries.flatMap((entry) => entry.children.map((child) => child.title));
      expect(titles).toContain('Foto movida de Casa para Curral: casa-1.jpg');
    });

    it('as fotos que já estão no destino são ignoradas e não contam na margem', async () => {
      const source = await createGallery('Origem margem');
      const target = await createGallery('Destino margem');
      const inSource = await seed(source, names('x', 5));
      const inTarget = await seed(target, names('y', FARM_PHOTOS_PER_GALLERY_LIMIT - 5));
      // 295 no destino + 5 a mover cabem; as 3 do destino no pedido não somam
      const asked = [...inSource, ...inTarget.slice(0, 3)].map((photo) => photo.id);
      const response = await post('/photos/move', { ids: asked, galleryId: target });
      expect(response.status).toBe(200);
      expect(await json(response)).toEqual({ moved: 5 });
      expect(await countOf(target)).toBe(FARM_PHOTOS_PER_GALLERY_LIMIT);
      // as três já no destino ficaram onde estavam
      expect((await filenames(target)).slice(0, 3)).toEqual(['y-1.jpg', 'y-2.jpg', 'y-3.jpg']);
    });

    it('só fotos já no destino: 200 com moved 0 e nada gravado', async () => {
      const target = await createGallery('Já lá');
      const photos = await seed(target, names('j', 2));
      const before = await auditCount();
      const response = await post('/photos/move', { ids: photos.map((photo) => photo.id), galleryId: target });
      expect(response.status).toBe(200);
      expect(await json(response)).toEqual({ moved: 0 });
      expect(await auditCount()).toBe(before);
    });

    it('destino com 295 fotos e 8 a mover: 400 "comporta mais 5 fotos" e nada muda', async () => {
      const source = await createGallery('Origem cheia');
      const target = await createGallery('Represa cheia');
      const moving = await seed(source, names('c', 8));
      await seed(target, names('t', 295));
      const before = await auditCount();
      const response = await post('/photos/move', { ids: moving.map((photo) => photo.id), galleryId: target });
      expect(response.status).toBe(400);
      expect((await json(response)).error?.message).toBe('A galeria Represa cheia comporta mais 5 fotos.');
      expect(await countOf(source)).toBe(8);
      expect(await countOf(target)).toBe(295);
      expect(await auditCount()).toBe(before);
    });

    it('destino de outra fazenda ou inexistente é 404 e nada muda', async () => {
      const source = await createGallery('Origem 404');
      const foreign = await createGallery('Alheia', otherFarmId);
      const photos = await seed(source, names('f', 2));
      for (const galleryId of [foreign, MISSING]) {
        const response = await post('/photos/move', { ids: photos.map((photo) => photo.id), galleryId });
        expect(response.status).toBe(404);
      }
      expect(await countOf(source)).toBe(2);
    });

    it('foto de outra fazenda no meio do pedido: 404 no pedido inteiro e nada muda', async () => {
      const source = await createGallery('Origem alheia');
      const target = await createGallery('Destino alheio');
      const foreignGallery = await createGallery('Da outra', otherFarmId);
      const mine = await seed(source, names('k', 3));
      const [foreign] = await seed(foreignGallery, ['alheia.jpg'], otherFarmId);
      expect((await post('/photos/move', { ids: [mine[0]!.id, foreign!.id, mine[1]!.id], galleryId: target })).status).toBe(404);
      expect((await post('/photos/move', { ids: [mine[0]!.id, MISSING], galleryId: target })).status).toBe(404);
      expect(await countOf(source)).toBe(3);
      expect(await countOf(target)).toBe(0);
      expect(await countOf(foreignGallery)).toBe(1);
    });

    it('ids vazios ou acima de 300 é 400; sem fazendas.editar é 403', async () => {
      const target = await createGallery('Limites');
      expect((await post('/photos/move', { ids: [], galleryId: target })).status).toBe(400);
      const many = Array.from({ length: 301 }, (_, n) => `00000000-0000-4000-8000-${String(n + 1).padStart(12, '0')}`);
      expect((await post('/photos/move', { ids: many, galleryId: target })).status).toBe(400);
      expect((await post('/photos/move', { ids: [MISSING], galleryId: target }, farmId, viewerCookie)).status).toBe(403);
    });

    it('mover a capa mantém a capa', async () => {
      const source = await createGallery('Capa origem');
      const target = await createGallery('Capa destino');
      const [photo] = await seed(source, ['capa.jpg']);
      const cover = await app.request(farmUrl(farmId, '/cover'), jsonRequest('PUT', { photoId: photo!.id }, managerCookie));
      expect(cover.status).toBe(204);
      expect((await post('/photos/move', { ids: [photo!.id], galleryId: target })).status).toBe(200);
      expect((await listOf(target))[0]?.cover).toBe(true);
    });
  });

  describe('remover', () => {
    it('em grupo: 204, uma entrada "8 fotos removidas de Sede" e os envios em deleting', async () => {
      const gallery = await createGallery('Sede rm');
      const photos = await seed(gallery, names('rm', 8));
      const response = await post('/photos/remove', { ids: [...photos.map((photo) => photo.id), photos[0]!.id] });
      expect(response.status).toBe(204);
      expect(await countOf(gallery)).toBe(0);
      expect(await uploadStatuses(photos.map((photo) => photo.uploadId))).toEqual(Array(8).fill('deleting'));

      const { rows } = await db.withTenant(tenant.id, (tx) =>
        tx.execute<{ change_id: string }>(
          sql`select distinct change_id from audit_log where entity = 'farm_media' and entity_id in (${sql.join(
            photos.map((photo) => sql`${photo.id}`),
            sql`, `,
          )})`,
        ),
      );
      expect(rows).toHaveLength(1);
      const titles = (await history()).entries.flatMap((entry) => entry.children.map((child) => child.title));
      expect(titles).toContain('8 fotos removidas de Sede rm');
    });

    it('deduplica antes do limite: 300 ids repetidos de 3 fotos removem as 3; 301 ids distintos são 400', async () => {
      const gallery = await createGallery('Rm dedup');
      const photos = await seed(gallery, names('dd', 3));
      const repeated = Array.from({ length: 301 }, (_, n) => photos[n % 3]!.id);
      expect((await post('/photos/remove', { ids: repeated })).status).toBe(204);
      expect(await countOf(gallery)).toBe(0);
      const distinct = Array.from({ length: 301 }, (_, n) => `00000000-0000-4000-8000-${String(n + 1).padStart(12, '0')}`);
      const response = await post('/photos/remove', { ids: distinct });
      expect(response.status).toBe(400);
    });

    it('remover a capa a zera: a lista de fazendas passa a devolver a capa derivada (a primeira foto)', async () => {
      // fotos de verdade (as semeadas não têm variantes, e a lista só assina `thumb` de quem as tem)
      const own = await createFarm('Fazenda da capa');
      const gallery = await createGallery('Capa rm', own);
      const attach = async (filename: string) => {
        const uploadId = await sendPhoto(filename);
        const response = await app.request(
          farmUrl(own, `/galleries/${gallery}/photos`),
          jsonRequest('POST', { uploadId, filename }, managerCookie),
        );
        expect(response.status).toBe(201);
        return { id: (await json<{ id: string }>(response)).id, uploadId };
      };
      const first = await attach('primeira.jpg');
      const second = await attach('segunda.jpg');
      const coverOf = async () => {
        const response = await app.request(`/e/${tenant.slug}/farms`, { headers: { cookie: managerCookie } });
        const body = await json<{ items: { id: string; cover: { thumbUrl: string } | null }[] }>(response);
        return body.items.find((item) => item.id === own)?.cover?.thumbUrl ?? null;
      };

      expect((await app.request(farmUrl(own, '/cover'), jsonRequest('PUT', { photoId: second.id }, managerCookie))).status).toBe(
        204,
      );
      expect(await coverOf()).toContain(second.uploadId);

      expect((await post('/photos/remove', { ids: [second.id] }, own)).status).toBe(204);
      const derived = await coverOf();
      expect(derived).toContain(first.uploadId);
      expect(derived).not.toContain(second.uploadId);
      const covers = await db.withTenant(tenant.id, (tx) =>
        tx.select({ id: farmMedia.id }).from(farmMedia).where(eq(farmMedia.isCover, true)),
      );
      expect(covers.filter((row) => row.id === second.id)).toEqual([]);
    });

    it('foto de outra fazenda no meio: 404 e nada muda; ids vazios é 400; sem fazendas.editar é 403', async () => {
      const gallery = await createGallery('Rm 404');
      const foreignGallery = await createGallery('Rm alheia', otherFarmId);
      const mine = await seed(gallery, names('n', 2));
      const [foreign] = await seed(foreignGallery, ['f.jpg'], otherFarmId);
      expect((await post('/photos/remove', { ids: [mine[0]!.id, foreign!.id] })).status).toBe(404);
      expect((await post('/photos/remove', { ids: [mine[0]!.id, MISSING] })).status).toBe(404);
      expect(await countOf(gallery)).toBe(2);
      expect(await countOf(foreignGallery)).toBe(1);
      expect((await post('/photos/remove', { ids: [] })).status).toBe(400);
      expect((await post('/photos/remove', { ids: [mine[0]!.id] }, farmId, viewerCookie)).status).toBe(403);
    });
  });

  describe('fazenda desativada', () => {
    it('continua editável nesta seção: reordenar, mover e remover funcionam', async () => {
      const own = await createFarm('Fazenda desativada');
      const [from, to] = [await createGallery('Origem desativada', own), await createGallery('Destino desativado', own)];
      const photos = await seed(from, names('ds', 3), own);
      const patched = await app.request(farmUrl(own), jsonRequest('PATCH', { commercialStatusId: inactiveId }, managerCookie));
      expect(patched.status).toBe(200);

      const order = await app.request(
        farmUrl(own, `/galleries/${from}/photos/order`),
        jsonRequest('PUT', { ids: photos.map((photo) => photo.id).reverse() }, managerCookie),
      );
      expect(order.status).toBe(204);
      expect((await post('/photos/move', { ids: [photos[0]!.id], galleryId: to }, own)).status).toBe(200);
      expect((await post('/photos/remove', { ids: [photos[1]!.id] }, own)).status).toBe(204);
      expect(await countOf(from)).toBe(1);
      expect(await countOf(to)).toBe(1);
    });
  });

  describe('concorrência', () => {
    it('anexar e mover para a mesma galeria perto do teto: exatamente uma recusa e nunca passa de 300', async () => {
      const source = await createGallery('Origem corrida');
      const target = await createGallery('Destino corrida');
      const moving = await seed(source, names('p', 5));
      await seed(target, names('q', 295));
      const uploadId = await sendPhoto('corrida.jpg');
      const [moved, attached] = await Promise.all([
        post('/photos/move', { ids: moving.map((photo) => photo.id), galleryId: target }),
        app.request(
          farmUrl(farmId, `/galleries/${target}/photos`),
          jsonRequest('POST', { uploadId, filename: 'corrida.jpg' }, managerCookie),
        ),
      ]);
      // 295 + 5 + 1 = 301: em qualquer ordem, uma das duas fica de fora
      expect([moved.status === 400, attached.status === 400].filter(Boolean)).toHaveLength(1);
      expect(await countOf(target)).toBeLessThanOrEqual(FARM_PHOTOS_PER_GALLERY_LIMIT);
      const refused = moved.status === 400 ? moved : attached;
      const message = (await json(refused)).error?.message;
      expect(message).toBe(moved.status === 400 ? 'A galeria Destino corrida comporta mais 4 fotos.' : FARM_PHOTO_LIMIT_MESSAGE);
    });

    it('dois mover para o mesmo destino perto do teto: um passa e o outro leva 400', async () => {
      const first = await createGallery('Origem A');
      const second = await createGallery('Origem B');
      const target = await createGallery('Destino duplo');
      const a = await seed(first, names('a', 5));
      const b = await seed(second, names('b', 5));
      await seed(target, names('t', 292));
      const results = await Promise.all([
        post('/photos/move', { ids: a.map((photo) => photo.id), galleryId: target }),
        post('/photos/move', { ids: b.map((photo) => photo.id), galleryId: target }),
      ]);
      expect(results.map((response) => response.status).sort()).toEqual([200, 400]);
      expect(await countOf(target)).toBe(297);
    });

    it('trocar a capa e remover a capa em paralelo: sem deadlock nem 500, com zero ou uma capa', async () => {
      const gallery = await createGallery('Capa corrida');
      const [current, next] = await seed(gallery, ['atual.jpg', 'nova.jpg']);
      expect(
        (await app.request(farmUrl(farmId, '/cover'), jsonRequest('PUT', { photoId: current!.id }, managerCookie))).status,
      ).toBe(204);
      const results = await Promise.all([
        app.request(farmUrl(farmId, '/cover'), jsonRequest('PUT', { photoId: next!.id }, managerCookie)),
        post('/photos/remove', { ids: [current!.id] }),
      ]);
      expect(results.map((response) => response.status).sort()).toEqual([204, 204]);
      const covers = await db.withTenant(tenant.id, (tx) =>
        tx.select({ id: farmMedia.id }).from(farmMedia).where(eq(farmMedia.isCover, true)),
      );
      expect(covers.length).toBeLessThanOrEqual(1);
    });

    it('trocar a capa para uma foto que um remover apaga ao mesmo tempo: 204/204 ou 204/404, nunca 500', async () => {
      const gallery = await createGallery('Capa corrida 2');
      const [keep, drop] = await seed(gallery, ['fica.jpg', 'sai.jpg']);
      const results = await Promise.all([
        app.request(farmUrl(farmId, '/cover'), jsonRequest('PUT', { photoId: drop!.id }, managerCookie)),
        post('/photos/remove', { ids: [drop!.id] }),
      ]);
      for (const response of results) expect([204, 404]).toContain(response.status);
      const covers = await db.withTenant(tenant.id, (tx) =>
        tx.select({ id: farmMedia.id }).from(farmMedia).where(eq(farmMedia.isCover, true)),
      );
      expect(covers.length).toBeLessThanOrEqual(1);
      expect(keep).toBeDefined();
    });
  });
});
