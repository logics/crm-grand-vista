import { describe, expect, it } from 'vitest';
import {
  FARM_PHOTO_ACCEPT,
  FARM_PHOTO_HEIC_MESSAGE,
  FARM_PHOTO_TYPES,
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
    for (const name of ['foto.heic', 'foto.HEIF', 'foto.svg', 'foto', '.jpg', 'foto.'])
      expect(farmPhotoTypeOf(name)).toBeNull();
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
