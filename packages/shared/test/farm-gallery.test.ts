import { describe, expect, it } from 'vitest';
import {
  FARM_GALLERY_NAME_CHARACTERS_MESSAGE,
  FARM_GALLERY_NAME_REQUIRED_MESSAGE,
  FARM_GALLERY_NAME_TOO_LONG_MESSAGE,
  farmGalleryInputSchema,
  reorderFarmGalleriesSchema,
} from '../src/farm-gallery.js';

const message = (name: unknown) => {
  const result = farmGalleryInputSchema.safeParse({ name });
  return result.success ? null : result.error.issues[0]?.message;
};

describe('nome da galeria', () => {
  it('apara as pontas e aceita 1 a 80 caracteres', () => {
    expect(farmGalleryInputSchema.parse({ name: '  Sede  ' })).toEqual({ name: 'Sede' });
    expect(farmGalleryInputSchema.parse({ name: 'a'.repeat(80) }).name).toHaveLength(80);
  });

  it('recusa vazio, só espaços e mais de 80', () => {
    expect(message('')).toBe(FARM_GALLERY_NAME_REQUIRED_MESSAGE);
    expect(message('   ')).toBe(FARM_GALLERY_NAME_REQUIRED_MESSAGE);
    expect(message('a'.repeat(81))).toBe(FARM_GALLERY_NAME_TOO_LONG_MESSAGE);
  });

  it('recusa barras e caracteres de controle', () => {
    for (const name of ['a/b', 'a\\b', 'a\nb', 'a\u0000b', 'a\u007fb']) {
      expect(message(name)).toBe(FARM_GALLERY_NAME_CHARACTERS_MESSAGE);
    }
  });
});

describe('ordem das galerias', () => {
  it('exige uuids e no máximo 50', () => {
    const id = '0190a000-0000-7000-8000-0000000000f1';
    expect(reorderFarmGalleriesSchema.safeParse({ ids: [id] }).success).toBe(true);
    expect(reorderFarmGalleriesSchema.safeParse({ ids: ['x'] }).success).toBe(false);
    expect(reorderFarmGalleriesSchema.safeParse({ ids: Array.from({ length: 51 }, () => id) }).success).toBe(false);
  });
});
