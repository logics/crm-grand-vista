// Fotos da fazenda: a tabela única de tipos do original por extensão
// (`docs/specs/fase-1-fazendas-galerias.md`, finalidade `farm_photo`). É usada pelo
// `accept` do seletor, pelo tipo declarado no envio e pela validação do nome.
import { fileExtensionOf } from './farm-document.js';

/** Extensão (sem ponto, minúscula) → `content-type` exato do original. HEIC não entra. */
export const FARM_PHOTO_TYPES: Readonly<Record<string, string>> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  jxl: 'image/jxl',
};

/** O `accept` do seletor: sem HEIC, o Safari do iPhone converte para JPEG ao escolher da fototeca. */
export const FARM_PHOTO_ACCEPT = Object.keys(FARM_PHOTO_TYPES)
  .map((extension) => `.${extension}`)
  .join(',');

/** Lado maior, em pixels, de cada variante gerada no navegador. */
export const FARM_PHOTO_VARIANT_EDGES = { display: 2048, thumb: 640 } as const;

export const FARM_PHOTO_HEIC_MESSAGE = 'Fotos HEIC não são aceitas; exporte como JPEG.';

/** O `content-type` do original pela extensão do nome, sem distinguir caixa; nulo fora da tabela. Nunca `file.type`. */
export function farmPhotoTypeOf(filename: string): string | null {
  const extension = fileExtensionOf(filename);
  return extension !== null && Object.hasOwn(FARM_PHOTO_TYPES, extension) ? FARM_PHOTO_TYPES[extension]! : null;
}

/** Se o nome é de uma foto HEIC/HEIF, recusada no computador com a mensagem própria. */
export const isHeicFilename = (filename: string) => ['heic', 'heif'].includes(fileExtensionOf(filename) ?? '');
