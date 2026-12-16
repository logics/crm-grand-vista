// Fotos da galeria da fazenda por HTTP, contra o Postgres e o emulador do R2 (Silo): pedido de
// envio com três variantes, PUTs, anexar, listagens, teto, escopo, apagar galeria e histórico.
import { DeleteObjectsCommand, HeadObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import {
  auditedWrites,
  commercialStatuses,
  createDatabase,
  createPool,
  farmGalleries,
  farmMedia,
  storageUploads,
  userProfiles,
} from '@crm/db';
import {
  FARM_NOT_FOUND_MESSAGE,
  FARM_PHOTOS_PER_GALLERY_LIMIT,
  FARM_PHOTO_ALREADY_ATTACHED_MESSAGE,
  FARM_PHOTO_LIMIT_MESSAGE,
  FARM_PHOTO_TYPE_MISMATCH_MESSAGE,
  farmPhotoTypeOf,
} from '@crm/shared';
import { loadApiEnv } from '@crm/shared/env';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../src/app.js';
import { createAuth } from '../../../src/modules/auth/auth.js';
import { createPeriodicExecutor } from '../../../src/periodic-tasks/executor.js';
import { seedAccessProfiles } from '../../../src/provisioning/seeded-access-profiles.js';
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
interface PhotoBody {
  id: string;
  galleryId: string;
  uploadId: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  thumbUrl: string;
  displayUrl: string;
}
interface GalleryBody {
  id: string;
  name: string;
  photoCount: number;
  preview: { thumbUrl: string } | null;
}
interface HistoryBody {
  entries: { title: string; changeId: string; children: { title: string }[] }[];
}

describe('fotos da galeria da fazenda', () => {
  const pool = createPool(env.DATABASE_URL);
  const db = createDatabase(pool);
  const s3 = createS3Client(env);
  const app = createApp({ auth: createAuth({ db, env }), db, env });

  let tenant: Awaited<ReturnType<typeof createTenant>>;
  let managerCookie: string;
  let brokerCookie: string;
  let viewerCookie: string;
  let otherManagerCookie: string;
  let farmId: string;
  let brokerFarmId: string;
  let galleryId: string;
  let inactiveId: string;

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
  const createGallery = async (id: string, name: string, cookie = managerCookie) => {
    const response = await app.request(farmUrl(id, '/galleries'), jsonRequest('POST', { name }, cookie));
    expect(response.status).toBe(201);
    return (await json<GalleryBody>(response)).id;
  };

  type Variant = { name: string; contentType: string; size: number };
  const request = (variants: Variant[], cookie = managerCookie) =>
    app.request(`/e/${tenant.slug}/uploads`, jsonRequest('POST', { purpose: 'farm_photo', variants }, cookie));

  /** Pedido de envio e PUTs reais das três variantes; a extensão do nome dá o tipo do original, como no front. */
  const sendPhoto = async (filename: string, { display = 'image/webp', thumb = 'image/webp', cookie = managerCookie } = {}) => {
    const variants: Variant[] = [
      { name: 'original', contentType: farmPhotoTypeOf(filename)!, size: 12 },
      { name: 'display', contentType: display, size: 8 },
      { name: 'thumb', contentType: thumb, size: 4 },
    ];
    const response = await request(variants, cookie);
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

  const attach = (farm: string, gallery: string, body: Record<string, unknown>, cookie = managerCookie) =>
    app.request(farmUrl(farm, `/galleries/${gallery}/photos`), jsonRequest('POST', body, cookie));

  const attachPhoto = async (filename: string, gallery = galleryId, farm = farmId, cookie = managerCookie) => {
    const uploadId = await sendPhoto(filename, { cookie });
    const response = await attach(farm, gallery, { uploadId, filename, width: 4032, height: 3024 }, cookie);
    expect(response.status).toBe(201);
    return json<PhotoBody>(response);
  };

  const photos = async (farm = farmId, gallery = galleryId, cookie = managerCookie) => {
    const response = await app.request(farmUrl(farm, `/galleries/${gallery}/photos`), { headers: { cookie } });
    expect(response.status).toBe(200);
    return (await json<{ items: PhotoBody[] }>(response)).items;
  };
  const galleries = async (farm = farmId, cookie = managerCookie) =>
    (await json<{ items: GalleryBody[] }>(await app.request(farmUrl(farm, '/galleries'), { headers: { cookie } }))).items;
  const history = async (id = farmId) =>
    json<HistoryBody>(await app.request(farmUrl(id, '/history'), { headers: { cookie: managerCookie } }));
  const uploadRow = async (id: string) =>
    (await db.withTenant(tenant.id, (tx) => tx.select().from(storageUploads).where(eq(storageUploads.id, id))))[0];
  const objectExists = (key: string) =>
    s3.send(new HeadObjectCommand({ Bucket: env.R2_BUCKET, Key: key })).then(
      () => true,
      () => false,
    );

  beforeAll(async () => {
    tenant = await createTenant(db, 'fazendas-fotos');
    const manager = await createUserWithPassword(db, 'Gestora');
    const broker = await createUserWithPassword(db, 'Corretor');
    const viewer = await createUserWithPassword(db, 'Leitor');
    const otherManager = await createUserWithPassword(db, 'Outro gestor');
    for (const user of [manager, broker, viewer, otherManager])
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
        { tenantId: tenant.id, userId: otherManager.id, profileId: ids.get('Gestor')! },
      ]);
      await tx.insert(commercialStatuses).values({ tenantId: tenant.id, name: 'Disponível', systemMeaning: 'available' });
      const [status] = await tx
        .insert(commercialStatuses)
        .values({ tenantId: tenant.id, name: 'Desativada', systemMeaning: 'inactive' })
        .returning();
      inactiveId = status!.id;
    });
    managerCookie = await loginAs(app, manager);
    brokerCookie = await loginAs(app, broker);
    viewerCookie = await loginAs(app, viewer);
    otherManagerCookie = await loginAs(app, otherManager);
    farmId = await createFarm('Fazenda da Gestora', managerCookie);
    brokerFarmId = await createFarm('Fazenda do Corretor', brokerCookie);
    galleryId = await createGallery(farmId, 'Sede');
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

  describe('anexar (critério 1)', () => {
    it('pedido com três variantes, PUTs e POST dão 201; envio attached, foto no fim e histórico "Foto adicionada em Sede"', async () => {
      const first = await attachPhoto('IMG_4821.jpg');
      expect(first).toMatchObject({
        galleryId,
        filename: 'IMG_4821.jpg',
        contentType: 'image/jpeg',
        sizeBytes: 12,
        width: 4032,
        height: 3024,
      });
      expect((await uploadRow(first.uploadId))?.status).toBe('attached');
      const second = await attachPhoto('IMG_4822.JPEG');

      expect((await photos()).map((photo) => photo.filename)).toEqual(['IMG_4821.jpg', 'IMG_4822.JPEG']);
      expect(second.id).not.toBe(first.id);

      const titles = (await history()).entries.flatMap((entry) => entry.children.map((child) => child.title));
      expect(titles).toContain('Foto adicionada em Sede: IMG_4821.jpg');
    });

    it('a listagem traz thumbUrl e displayUrl assinadas que o Silo serve; o índice traz photoCount e preview', async () => {
      const [photo] = await photos();
      for (const [url, size] of [
        [photo!.thumbUrl, 4],
        [photo!.displayUrl, 8],
      ] as const) {
        const file = await fetch(url);
        expect(file.status).toBe(200);
        expect(Buffer.from(await file.arrayBuffer()).length).toBe(size);
      }
      const [gallery] = await galleries();
      expect(gallery).toMatchObject({ id: galleryId, name: 'Sede', photoCount: 2 });
      expect(gallery?.preview?.thumbUrl).toBe(photo!.thumbUrl);
    });

    it('galeria sem fotos tem photoCount 0 e preview nulo', async () => {
      const empty = await createGallery(farmId, 'Vazia');
      expect((await galleries()).find((gallery) => gallery.id === empty)).toMatchObject({ photoCount: 0, preview: null });
    });

    it('o mesmo envio anexado duas vezes é 409', async () => {
      const uploadId = await sendPhoto('dupla.png');
      expect((await attach(farmId, galleryId, { uploadId, filename: 'dupla.png' })).status).toBe(201);
      const again = await attach(farmId, galleryId, { uploadId, filename: 'dupla.png' });
      expect(again.status).toBe(409);
      expect((await json(again)).error?.message).toBe(FARM_PHOTO_ALREADY_ATTACHED_MESSAGE);
    });

    it('extensão do nome diferente do tipo do original é 400 e o envio segue pending', async () => {
      const uploadId = await sendPhoto('paisagem.jpg');
      const response = await attach(farmId, galleryId, { uploadId, filename: 'paisagem.png' });
      expect(response.status).toBe(400);
      expect((await json(response)).error).toMatchObject({ message: FARM_PHOTO_TYPE_MISMATCH_MESSAGE, field: 'filename' });
      expect((await uploadRow(uploadId))?.status).toBe('pending');
    });

    it('nome fora da tabela de fotos (PDF, HEIC) é 400', async () => {
      const uploadId = await sendPhoto('a.jpg');
      for (const filename of ['a.pdf', 'a.heic', 'a/b.jpg']) {
        expect((await attach(farmId, galleryId, { uploadId, filename })).status).toBe(400);
      }
    });
  });

  describe('tipos e tamanho (critério 2)', () => {
    const original = (contentType: string, size = 10) => ({ name: 'original', contentType, size });
    const display = { name: 'display', contentType: 'image/webp', size: 8 };
    const thumb = { name: 'thumb', contentType: 'image/webp', size: 4 };

    it('original fora dos quatro tipos é 400 no pedido', async () => {
      for (const type of ['image/gif', 'image/heic', 'image/svg+xml', 'application/pdf', 'text/html']) {
        expect((await request([original(type), display, thumb])).status).toBe(400);
      }
    });

    it('os quatro tipos passam, e 50 MiB passa enquanto 50 MiB + 1 byte é 400', async () => {
      for (const type of ['image/jpeg', 'image/png', 'image/webp', 'image/jxl']) {
        expect((await request([original(type), display, thumb])).status).toBe(201);
      }
      expect((await request([original('image/jpeg', 50 * MIB), display, thumb])).status).toBe(201);
      expect((await request([original('image/jpeg', 50 * MIB + 1), display, thumb])).status).toBe(400);
    });

    it('thumb ou display ausente é 400 no pedido', async () => {
      expect((await request([original('image/jpeg'), display])).status).toBe(400);
      expect((await request([original('image/jpeg'), thumb])).status).toBe(400);
      expect((await request([original('image/jpeg')])).status).toBe(400);
    });

    it('display e thumb em JPEG e em WebP são aceitos; PNG não, e acima dos limites é 400', async () => {
      const jpeg = (name: string, size = 8) => ({ name, contentType: 'image/jpeg', size });
      expect((await request([original('image/jpeg'), jpeg('display'), jpeg('thumb', 4)])).status).toBe(201);
      expect((await request([original('image/jpeg'), { ...display, contentType: 'image/png' }, thumb])).status).toBe(400);
      expect((await request([original('image/jpeg'), { ...display, size: 8 * MIB + 1 }, thumb])).status).toBe(400);
      expect((await request([original('image/jpeg'), display, { ...thumb, size: MIB + 1 }])).status).toBe(400);
    });

    it('anexa foto com display em JPEG e original .jxl', async () => {
      const uploadId = await sendPhoto('panorama.jxl', { display: 'image/jpeg', thumb: 'image/jpeg' });
      const response = await attach(farmId, galleryId, { uploadId, filename: 'panorama.jxl' });
      expect(response.status).toBe(201);
      expect(await json<PhotoBody>(response)).toMatchObject({ contentType: 'image/jxl', width: null, height: null });
    });
  });

  describe('permissão, escopo e galeria alheia (critério 3)', () => {
    it('sem fazendas.editar o anexar é 403, mas a listagem é 200', async () => {
      const uploadId = await sendPhoto('leitor.jpg');
      expect((await attach(farmId, galleryId, { uploadId, filename: 'leitor.jpg' }, viewerCookie)).status).toBe(403);
      expect((await photos(farmId, galleryId, viewerCookie)).length).toBeGreaterThan(0);
    });

    it('Corretor com escopo own em fazenda alheia: 404 no anexar, na listagem de fotos, de galerias e na leitura do envio', async () => {
      const [mine] = await photos();
      const uploadId = await sendPhoto('alheia.jpg');
      const attachResponse = await attach(farmId, galleryId, { uploadId, filename: 'alheia.jpg' }, brokerCookie);
      expect(attachResponse.status).toBe(404);
      expect((await json(attachResponse)).error?.message).toBe(FARM_NOT_FOUND_MESSAGE);
      expect((await uploadRow(uploadId))?.status).toBe('pending');
      expect(
        (await app.request(farmUrl(farmId, `/galleries/${galleryId}/photos`), { headers: { cookie: brokerCookie } })).status,
      ).toBe(404);
      expect((await app.request(farmUrl(farmId, '/galleries'), { headers: { cookie: brokerCookie } })).status).toBe(404);
      const read = await app.request(`/e/${tenant.slug}/uploads/${mine!.uploadId}/url?variant=thumb`, {
        headers: { cookie: brokerCookie },
      });
      expect(read.status).toBe(404);
      // o dono da fazenda lê
      const own = await app.request(`/e/${tenant.slug}/uploads/${mine!.uploadId}/url?variant=thumb`, {
        headers: { cookie: managerCookie },
      });
      expect(own.status).toBe(200);
    });

    it('galeria de outra fazenda no anexar e na listagem é 404', async () => {
      const brokerGallery = await createGallery(brokerFarmId, 'Do corretor', brokerCookie);
      const uploadId = await sendPhoto('cruzada.jpg');
      expect((await attach(farmId, brokerGallery, { uploadId, filename: 'cruzada.jpg' })).status).toBe(404);
      expect((await attach(farmId, '0190a000-0000-7000-8000-000000000000', { uploadId, filename: 'x.jpg' })).status).toBe(404);
      expect(
        (await app.request(farmUrl(farmId, `/galleries/${brokerGallery}/photos`), { headers: { cookie: managerCookie } })).status,
      ).toBe(404);
      expect((await uploadRow(uploadId))?.status).toBe('pending');
    });
  });

  describe('teto de 300 fotos (critério 4)', () => {
    /** Semeia `count` fotos direto no banco: envio attached e linha de foto. */
    const seed = async (gallery: string, count: number) =>
      db.withTenant(tenant.id, async (tx) => {
        const uploads = await tx
          .insert(storageUploads)
          .values(
            Array.from({ length: count }, () => ({
              tenantId: tenant.id,
              purpose: 'farm_photo',
              status: 'attached' as const,
              variants: [],
              expiresAt: new Date(),
            })),
          )
          .returning();
        await tx.insert(farmMedia).values(
          uploads.map((upload, index) => ({
            tenantId: tenant.id,
            farmId,
            galleryId: gallery,
            kind: 'photo',
            uploadId: upload.id,
            filename: `seed-${index}.jpg`,
            contentType: 'image/jpeg',
            sizeBytes: 1,
            displayOrder: index,
          })),
        );
      });

    it('a 301ª foto é 400 com a mensagem do teto e o envio segue pending', async () => {
      const full = await createGallery(farmId, 'Cheia');
      await seed(full, FARM_PHOTOS_PER_GALLERY_LIMIT);
      const uploadId = await sendPhoto('301.jpg');
      const response = await attach(farmId, full, { uploadId, filename: '301.jpg' });
      expect(response.status).toBe(400);
      expect((await json(response)).error?.message).toBe(FARM_PHOTO_LIMIT_MESSAGE);
      expect((await uploadRow(uploadId))?.status).toBe('pending');
      expect((await galleries()).find((gallery) => gallery.id === full)?.photoCount).toBe(300);
    });

    it('com 299 fotos, dois anexos simultâneos: um 201 e um 400, nunca passa de 300', async () => {
      const almost = await createGallery(farmId, 'Quase cheia');
      await seed(almost, FARM_PHOTOS_PER_GALLERY_LIMIT - 1);
      const [a, b] = await Promise.all([sendPhoto('c-a.jpg'), sendPhoto('c-b.jpg')]);
      const results = await Promise.all([
        attach(farmId, almost, { uploadId: a, filename: 'c-a.jpg' }),
        attach(farmId, almost, { uploadId: b, filename: 'c-b.jpg' }),
      ]);
      expect(results.map((response) => response.status).sort()).toEqual([201, 400]);
      expect((await galleries()).find((gallery) => gallery.id === almost)?.photoCount).toBe(300);
    });
  });

  describe('apagar galeria com fotos (critério 5)', () => {
    it('fotos e galeria saem auditadas num change_id, envios em deleting, a limpeza apaga os objetos e o histórico guarda o nome', async () => {
      const doomed = await createGallery(farmId, 'Represa');
      const one = await attachPhoto('represa-1.jpg', doomed);
      const two = await attachPhoto('represa-2.png', doomed);
      const keys = await Promise.all([one, two].map(async (photo) => storageKey((await uploadRow(photo.uploadId))!, 'original')));
      for (const key of keys) expect(await objectExists(key)).toBe(true);

      const response = await app.request(farmUrl(farmId, `/galleries/${doomed}`), {
        method: 'DELETE',
        headers: { cookie: managerCookie },
      });
      expect(response.status).toBe(204);

      for (const photo of [one, two]) expect((await uploadRow(photo.uploadId))?.status).toBe('deleting');
      const { rows } = await db.withTenant(tenant.id, (tx) =>
        tx.execute<{ entity: string; change_id: string }>(
          sql`select entity, change_id from audit_log where new_value is null and field = 'id' and entity_id in (${one.id}, ${two.id}, ${doomed})`,
        ),
      );
      expect(rows.map((row) => row.entity).sort()).toEqual(['farm_galleries', 'farm_media', 'farm_media']);
      expect(new Set(rows.map((row) => row.change_id)).size).toBe(1);

      const titles = (await history()).entries
        .find((entry) => entry.changeId === rows[0]!.change_id)!
        .children.map((child) => child.title);
      // as duas fotos removidas pela exclusão da galeria viram uma linha só
      expect(titles).toEqual(expect.arrayContaining(['Galeria apagada: Represa', '2 fotos removidas de Represa']));
      // o histórico de adição também usa o nome que a galeria tinha, não "(registro excluído)"
      const added = (await history()).entries.flatMap((entry) => entry.children.map((child) => child.title));
      expect(added).toContain('Foto adicionada em Represa: represa-1.jpg');

      const executor = createPeriodicExecutor({
        tasks: [createStorageCleanupTask({ storage: { client: s3, bucket: env.R2_BUCKET }, logger: console })],
        listTenants: async () => [{ id: tenant.id, slug: tenant.slug }],
        withTenant: (tenantId, fn) => db.withTenant(tenantId, fn),
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      });
      await executor.runOnce(STORAGE_CLEANUP_TASK);
      for (const key of keys) expect(await objectExists(key)).toBe(false);
      for (const photo of [one, two]) expect(await uploadRow(photo.uploadId)).toBeUndefined();
    });
  });

  describe('fazenda desativada e exclusão da fazenda', () => {
    it('em fazenda desativada, anexar funciona; excluir a fazenda apaga fotos e galerias num change_id e libera os envios', async () => {
      const id = await createFarm('Fazenda a excluir', managerCookie);
      const gallery = await createGallery(id, 'Geral');
      const photo = await attachPhoto('geral-1.jpg', gallery, id);
      const patched = await app.request(farmUrl(id), jsonRequest('PATCH', { commercialStatusId: inactiveId }, managerCookie));
      expect(patched.status).toBe(200);
      const late = await attachPhoto('geral-2.jpg', gallery, id);

      const response = await app.request(farmUrl(id), { method: 'DELETE', headers: { cookie: managerCookie } });
      expect(response.status).toBe(204);

      for (const { uploadId } of [photo, late]) expect((await uploadRow(uploadId))?.status).toBe('deleting');
      const { rows } = await db.withTenant(tenant.id, (tx) =>
        tx.execute<{ entity: string; change_id: string }>(
          sql`select entity, change_id from audit_log where new_value is null and field = 'id' and entity_id in (${photo.id}, ${late.id}, ${gallery}, ${id})`,
        ),
      );
      expect(rows.map((row) => row.entity).sort()).toEqual(['farm_galleries', 'farm_media', 'farm_media', 'farms']);
      expect(new Set(rows.map((row) => row.change_id)).size).toBe(1);
      const left = await db.withTenant(tenant.id, (tx) => tx.select().from(farmGalleries).where(eq(farmGalleries.farmId, id)));
      expect(left).toEqual([]);
    });

    const VARIANTS = ['original', 'display', 'thumb'] as const;
    const keysOf = async (photoList: PhotoBody[]) =>
      Promise.all(
        photoList.flatMap((photo) => VARIANTS.map(async (variant) => storageKey((await uploadRow(photo.uploadId))!, variant))),
      );
    const inactiveFarmWithPhotos = async (name: string) => {
      const id = await createFarm(name, managerCookie);
      const first = await createGallery(id, 'Sede');
      const second = await createGallery(id, 'Represa');
      const uploaded = [await attachPhoto('sede-1.jpg', first, id), await attachPhoto('represa-1.png', second, id)];
      const patched = await app.request(farmUrl(id), jsonRequest('PATCH', { commercialStatusId: inactiveId }, managerCookie));
      expect(patched.status).toBe(200);
      return { id, galleryIds: [first, second], uploaded };
    };

    it('a limpeza apaga do storage as três variantes de cada foto da fazenda excluída, e as linhas dos envios', async () => {
      const { id, uploaded } = await inactiveFarmWithPhotos('Fazenda da limpeza');
      const keys = await keysOf(uploaded);
      expect(keys).toHaveLength(6);
      for (const key of keys) expect(await objectExists(key)).toBe(true);

      const response = await app.request(farmUrl(id), { method: 'DELETE', headers: { cookie: managerCookie } });
      expect(response.status).toBe(204);
      for (const photo of uploaded) expect((await uploadRow(photo.uploadId))?.status).toBe('deleting');

      const executor = createPeriodicExecutor({
        tasks: [createStorageCleanupTask({ storage: { client: s3, bucket: env.R2_BUCKET }, logger: console })],
        listTenants: async () => [{ id: tenant.id, slug: tenant.slug }],
        withTenant: (tenantId, fn) => db.withTenant(tenantId, fn),
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      });
      await executor.runOnce(STORAGE_CLEANUP_TASK);
      for (const key of keys) expect(await objectExists(key)).toBe(false);
      for (const photo of uploaded) expect(await uploadRow(photo.uploadId)).toBeUndefined();
    });

    it('rede: DELETE FROM farms direto, como crm_app na empresa, leva galerias e fotos pelo CASCADE e libera os envios', async () => {
      const { id, uploaded } = await inactiveFarmWithPhotos('Fazenda da rede');
      const before = await db.withTenant(tenant.id, async (tx) => ({
        galleries: (await tx.select().from(farmGalleries).where(eq(farmGalleries.farmId, id))).length,
        media: (await tx.select().from(farmMedia).where(eq(farmMedia.farmId, id))).length,
      }));
      expect(before).toEqual({ galleries: 2, media: 2 });

      await db.withTenant(tenant.id, (tx) => tx.execute(sql`delete from farms where id = ${id}`));

      const galleryRows = await db.withTenant(tenant.id, (tx) =>
        tx.select().from(farmGalleries).where(eq(farmGalleries.farmId, id)),
      );
      const mediaRows = await db.withTenant(tenant.id, (tx) => tx.select().from(farmMedia).where(eq(farmMedia.farmId, id)));
      expect(galleryRows).toEqual([]);
      expect(mediaRows).toEqual([]);
      for (const photo of uploaded) expect((await uploadRow(photo.uploadId))?.status).toBe('deleting');
    });
  });
  describe('lote de envio', () => {
    const BATCH = '0190a000-0000-7000-8000-00000000b001';
    /** As entradas do histórico que falam de fotos, com o `change_id` e as linhas filhas. */
    const photoEntries = async (farm: string) =>
      (await history(farm)).entries.filter((entry) => entry.children.some((child) => /oto/.test(child.title)));
    const attachBatched = async (farm: string, gallery: string, filename: string, batchId?: string, cookie = managerCookie) => {
      const uploadId = await sendPhoto(filename, { cookie });
      const response = await attach(farm, gallery, { uploadId, filename, ...(batchId ? { batchId } : {}) }, cookie);
      expect(response.status).toBe(201);
    };

    it('três anexos com o mesmo batchId viram uma entrada só: "3 fotos adicionadas em Sede"', async () => {
      const farm = await createFarm('Fazenda do lote', managerCookie);
      const gallery = await createGallery(farm, 'Sede');
      for (const name of ['a.jpg', 'b.jpg', 'c.jpg']) await attachBatched(farm, gallery, name, BATCH);

      const entries = await photoEntries(farm);
      expect(entries).toHaveLength(1);
      expect(entries[0]?.title).toBe('3 fotos adicionadas em Sede');
      expect(entries[0]?.children.map((child) => child.title)).toEqual(['3 fotos adicionadas em Sede']);
    });

    it('o mesmo batchId vindo de outro usuário gera outro change_id', async () => {
      const farm = await createFarm('Fazenda de dois', managerCookie);
      const gallery = await createGallery(farm, 'Sede');
      await attachBatched(farm, gallery, 'a.jpg', BATCH, managerCookie);
      await attachBatched(farm, gallery, 'b.jpg', BATCH, otherManagerCookie);

      const entries = await photoEntries(farm);
      expect(entries).toHaveLength(2);
      expect(new Set(entries.map((entry) => entry.changeId)).size).toBe(2);
      expect(entries.map((entry) => entry.title)).toEqual(['Foto adicionada', 'Foto adicionada']);
    });

    it('sem batchId, uma entrada por foto', async () => {
      const farm = await createFarm('Fazenda sem lote', managerCookie);
      const gallery = await createGallery(farm, 'Sede');
      for (const name of ['a.jpg', 'b.jpg']) await attachBatched(farm, gallery, name);

      expect(await photoEntries(farm)).toHaveLength(2);
    });

    it('recusa batchId que não é UUID', async () => {
      const uploadId = await sendPhoto('x.jpg');
      expect((await attach(farmId, galleryId, { uploadId, filename: 'x.jpg', batchId: 'lote-1' })).status).toBe(400);
    });
  });
});
