// Garantias de `farm_media` que ficam no banco: a galeria é da mesma fazenda, uma capa só por
// fazenda, o gatilho que libera o envio e o `CASCADE` da galeria.
import { loadApiEnv } from '@crm/shared/env';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase } from '../src/database.js';
import { createPool } from '../src/pool.js';
import { farmGalleries, farmMedia, farms, storageUploads } from '../src/schema/index.js';
import { createTenantWithBusinessData } from './support/fixtures.js';

const FOREIGN_KEY_VIOLATION = '23503';
const UNIQUE_VIOLATION = '23505';
const CHECK_VIOLATION = '23514';

describe('farm_media', () => {
  const pool = createPool(loadApiEnv().DATABASE_URL);
  const db = createDatabase(pool);
  let tenantId: string;
  let farmId: string;
  let otherFarmId: string;
  let galleryId: string;
  let otherGalleryId: string;

  const upload = (tx: Parameters<Parameters<typeof db.withTenant>[1]>[0]) =>
    tx
      .insert(storageUploads)
      .values({ tenantId, purpose: 'farm_photo', status: 'attached', variants: [], expiresAt: new Date() })
      .returning()
      .then(([row]) => row!.id);

  const photo = async (
    tx: Parameters<Parameters<typeof db.withTenant>[1]>[0],
    values: Partial<typeof farmMedia.$inferInsert> = {},
  ) =>
    tx.insert(farmMedia).values({
      tenantId,
      farmId,
      galleryId,
      kind: 'photo',
      uploadId: await upload(tx),
      filename: 'IMG_1.jpg',
      contentType: 'image/jpeg',
      sizeBytes: 10,
      ...values,
    });

  beforeAll(async () => {
    tenantId = await createTenantWithBusinessData(db, 'farm-media');
    await db.withTenant(tenantId, async (tx) => {
      const [farm] = await tx.select().from(farms);
      farmId = farm!.id;
      const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = farm!;
      const [second] = await tx
        .insert(farms)
        .values({ ...rest, name: 'Segunda' })
        .returning();
      otherFarmId = second!.id;
      const [first] = await tx.select().from(farmGalleries).where(eq(farmGalleries.farmId, farmId));
      galleryId = first!.id;
      const [other] = await tx.insert(farmGalleries).values({ tenantId, farmId: otherFarmId, name: 'Outra' }).returning();
      otherGalleryId = other!.id;
    });
  });

  afterAll(() => pool.end());

  it('recusa foto cuja galeria é de outra fazenda (FK composta)', async () => {
    await expect(db.withTenant(tenantId, (tx) => photo(tx, { galleryId: otherGalleryId }))).rejects.toMatchObject({
      cause: { code: FOREIGN_KEY_VIOLATION, constraint: 'farm_media_farm_id_gallery_id_farm_galleries_fk' },
    });
  });

  it('um UPDATE direto de gallery_id para galeria de outra fazenda falha pela FK composta', async () => {
    const id = await db.withTenant(tenantId, async (tx) => {
      await photo(tx, { filename: 'mover.jpg' });
      const [row] = await tx.select({ id: farmMedia.id }).from(farmMedia).where(eq(farmMedia.filename, 'mover.jpg'));
      return row!.id;
    });
    await expect(
      db.withTenant(tenantId, (tx) => tx.update(farmMedia).set({ galleryId: otherGalleryId }).where(eq(farmMedia.id, id))),
    ).rejects.toMatchObject({ cause: { code: FOREIGN_KEY_VIOLATION } });
  });

  it('permite uma capa só por fazenda', async () => {
    await db.withTenant(tenantId, (tx) => photo(tx, { isCover: true, filename: 'capa-1.jpg' }));
    await expect(db.withTenant(tenantId, (tx) => photo(tx, { isCover: true, filename: 'capa-2.jpg' }))).rejects.toMatchObject({
      cause: { code: UNIQUE_VIOLATION, constraint: 'farm_media_farm_id_cover_unique' },
    });
  });

  it('recusa o mesmo envio em duas fotos', async () => {
    await db.withTenant(tenantId, async (tx) => {
      await photo(tx, { filename: 'a.jpg' });
    });
    const [{ uploadId }] = (await db.withTenant(tenantId, (tx) =>
      tx.select({ uploadId: farmMedia.uploadId }).from(farmMedia).where(eq(farmMedia.filename, 'a.jpg')),
    )) as [{ uploadId: string }];
    await expect(db.withTenant(tenantId, (tx) => photo(tx, { uploadId }))).rejects.toMatchObject({
      cause: { code: UNIQUE_VIOLATION, constraint: 'farm_media_upload_id_unique' },
    });
  });

  it('recusa capa que não é foto', async () => {
    await expect(
      db.withTenant(tenantId, (tx) => photo(tx, { kind: 'video', isCover: true, filename: 'v.mp4' })),
    ).rejects.toMatchObject({ cause: { code: CHECK_VIOLATION, constraint: 'farm_media_cover_is_photo_check' } });
  });

  it('apagar a galeria apaga as fotos e o gatilho passa o envio a deleting', async () => {
    const { uploadId, gallery } = await db.withTenant(tenantId, async (tx) => {
      const [g] = await tx.insert(farmGalleries).values({ tenantId, farmId, name: 'Efêmera' }).returning();
      await photo(tx, { galleryId: g!.id, filename: 'efemera.jpg' });
      const [row] = await tx
        .select({ uploadId: farmMedia.uploadId })
        .from(farmMedia)
        .where(eq(farmMedia.filename, 'efemera.jpg'));
      return { uploadId: row!.uploadId, gallery: g!.id };
    });
    await db.withTenant(tenantId, (tx) => tx.delete(farmGalleries).where(eq(farmGalleries.id, gallery)));
    const after = await db.withTenant(tenantId, async (tx) => ({
      photos: await tx.select().from(farmMedia).where(eq(farmMedia.galleryId, gallery)),
      status: (await tx.select({ status: storageUploads.status }).from(storageUploads).where(eq(storageUploads.id, uploadId)))[0]
        ?.status,
    }));
    expect(after).toEqual({ photos: [], status: 'deleting' });
  });
});
