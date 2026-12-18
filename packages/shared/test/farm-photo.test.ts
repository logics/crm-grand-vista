import { describe, expect, it } from 'vitest';
import {
  FARM_PHOTO_ACCEPT,
  FARM_PHOTO_HEIC_MESSAGE,
  FARM_PHOTO_TYPES,
  FARM_PHOTO_ORDER_MISMATCH_MESSAGE,
  attachFarmPhotoSchema,
  farmGalleryRoomMessage,
  farmPhotoMatchesType,
  moveFarmPhotosSchema,
  removeFarmPhotosSchema,
  reorderFarmPhotosSchema,
  farmPhotoTypeOf,
  isHeicFilename,
} from '../src/farm-photo.js';

// Mesma lista da guarda do registro de finalidades (`apps/api/src/storage/purposes.ts`).
const FORBIDDEN_BY_REGISTRY = [
  'text/html',
  'application/xhtml+xml',
  'image/svg+xml',
  'text/javascript',
  'application/javascript',
];

describe('FARM_PHOTO_TYPES', () => {
  it('mapeia extensão para tipo: JPEG, PNG, WebP e JXL', () => {
    expect(FARM_PHOTO_TYPES).toEqual({
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      png: 'image/png',
      webp: 'image/webp',
      jxl: 'image/jxl',
    });
  });

  it('procura a extensão sem distinguir caixa', () => {
    expect(farmPhotoTypeOf('IMG_0001.JPG')).toBe('image/jpeg');
    expect(farmPhotoTypeOf('foto.Jxl')).toBe('image/jxl');
    expect(farmPhotoTypeOf('foto.PnG')).toBe('image/png');
  });

  it('não contém HEIC e recusa extensão fora da tabela', () => {
    expect(Object.keys(FARM_PHOTO_TYPES)).not.toContain('heic');
    expect(Object.values(FARM_PHOTO_TYPES)).not.toContain('image/heic');
    for (const name of ['foto.heic', 'foto.HEIF', 'foto.svg', 'foto', '.jpg', 'foto.']) expect(farmPhotoTypeOf(name)).toBeNull();
    expect(FARM_PHOTO_ACCEPT).toBe('.jpg,.jpeg,.png,.webp,.jxl');
    expect(FARM_PHOTO_ACCEPT.toLowerCase()).not.toContain('heic');
  });

  it('não tem nenhum tipo proibido pela guarda do registro', () => {
    for (const forbidden of FORBIDDEN_BY_REGISTRY) expect(Object.values(FARM_PHOTO_TYPES)).not.toContain(forbidden);
  });

  it('tira o tipo da extensão, não de outra fonte', () => {
    expect(farmPhotoTypeOf('foto.png')).toBe('image/png');
    expect(farmPhotoTypeOf('foto.png.exe')).toBeNull();
  });
});

describe('HEIC', () => {
  it('reconhece HEIC e HEIF pelo nome, sem distinguir caixa', () => {
    expect(isHeicFilename('IMG_1.HEIC')).toBe(true);
    expect(isHeicFilename('IMG_1.heif')).toBe(true);
    expect(isHeicFilename('IMG_1.jpg')).toBe(false);
    expect(FARM_PHOTO_HEIC_MESSAGE).toBe('Fotos HEIC não são aceitas; exporte como JPEG.');
  });
});

describe('attachFarmPhotoSchema', () => {
  const uploadId = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';

  it('aceita nome com extensão da tabela de fotos e dimensões opcionais', () => {
    expect(attachFarmPhotoSchema.safeParse({ uploadId, filename: ' IMG_4821.JPG ', width: 4032, height: 3024 })).toMatchObject({
      success: true,
      data: { filename: 'IMG_4821.JPG', width: 4032, height: 3024 },
    });
    expect(attachFarmPhotoSchema.safeParse({ uploadId, filename: 'a.jxl' }).success).toBe(true);
  });

  it('recusa PDF, HEIC, barras e dimensão fora de 1 a 100.000', () => {
    for (const filename of ['a.pdf', 'a.heic', 'a/b.jpg', 'sem-extensao']) {
      expect(attachFarmPhotoSchema.safeParse({ uploadId, filename }).success).toBe(false);
    }
    expect(attachFarmPhotoSchema.safeParse({ uploadId, filename: 'a.jpg', width: 0 }).success).toBe(false);
    expect(attachFarmPhotoSchema.safeParse({ uploadId, filename: 'a.jpg', height: 100_001 }).success).toBe(false);
  });

  it('confere a extensão contra o tipo gravado', () => {
    expect(farmPhotoMatchesType('a.jpg', 'image/jpeg')).toBe(true);
    expect(farmPhotoMatchesType('a.png', 'image/jpeg')).toBe(false);
  });
});

describe('reordenar, mover e remover fotos', () => {
  const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const ids = (count: number) => Array.from({ length: count }, (_, n) => id(n + 1));
  const gallery = id(999);

  it('mover e remover deduplicam os ids', () => {
    expect(moveFarmPhotosSchema.parse({ ids: [id(1), id(2), id(1)], galleryId: gallery }).ids).toEqual([id(1), id(2)]);
    expect(removeFarmPhotosSchema.parse({ ids: [id(1), id(1)] }).ids).toEqual([id(1)]);
  });

  it('aceita de 1 a 300 ids depois da deduplicação', () => {
    expect(removeFarmPhotosSchema.safeParse({ ids: ids(300) }).success).toBe(true);
    expect(removeFarmPhotosSchema.safeParse({ ids: [...ids(300), id(1), id(2)] }).success).toBe(true);
    expect(removeFarmPhotosSchema.safeParse({ ids: ids(301) }).success).toBe(false);
    expect(removeFarmPhotosSchema.safeParse({ ids: [] }).success).toBe(false);
    expect(moveFarmPhotosSchema.safeParse({ ids: [], galleryId: gallery }).success).toBe(false);
    expect(moveFarmPhotosSchema.safeParse({ ids: [id(1)], galleryId: 'x' }).success).toBe(false);
  });

  it('reordenar pede a lista de ids, até 300', () => {
    expect(reorderFarmPhotosSchema.safeParse({ ids: ids(300) }).success).toBe(true);
    expect(reorderFarmPhotosSchema.safeParse({ ids: ids(301) }).success).toBe(false);
    expect(FARM_PHOTO_ORDER_MISMATCH_MESSAGE).toMatch(/fotos/);
  });

  it('a mensagem da margem leva o nome da galeria e o número que cabe', () => {
    expect(farmGalleryRoomMessage('Represa', 12)).toBe('A galeria Represa comporta mais 12 fotos.');
    expect(farmGalleryRoomMessage('Represa', 1)).toBe('A galeria Represa comporta mais 1 foto.');
    expect(farmGalleryRoomMessage('Represa', 0)).toBe('A galeria Represa comporta mais 0 fotos.');
  });
});
