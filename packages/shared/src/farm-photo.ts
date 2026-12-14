// Fotos da fazenda: a tabela única de tipos do original por extensão
// (`docs/specs/fase-1-fazendas-galerias.md`, finalidade `farm_photo`). É usada pelo
// `accept` do seletor, pelo tipo declarado no envio e pela validação do nome.
import { z } from 'zod';
import {
  FARM_DOCUMENT_FILENAME_CHARACTERS_MESSAGE,
  FARM_DOCUMENT_FILENAME_MAX_LENGTH,
  FARM_DOCUMENT_FILENAME_REQUIRED_MESSAGE,
  FARM_DOCUMENT_FILENAME_TOO_LONG_MESSAGE,
  fileExtensionOf,
} from './farm-document.js';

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

/** Os `content-type` distintos do original, para a finalidade de envio. */
export const FARM_PHOTO_CONTENT_TYPES: readonly string[] = [...new Set(Object.values(FARM_PHOTO_TYPES))];

/** Tipos das variantes geradas no navegador: WebP, ou JPEG quando o navegador não codifica WebP. */
export const FARM_PHOTO_VARIANT_CONTENT_TYPES: readonly string[] = ['image/webp', 'image/jpeg'];

const MIB = 1024 ** 2;
export const FARM_PHOTO_ORIGINAL_MAX_BYTES = 50 * MIB;
export const FARM_PHOTO_DISPLAY_MAX_BYTES = 8 * MIB;
export const FARM_PHOTO_THUMB_MAX_BYTES = 1 * MIB;

/** Teto de fotos por galeria. */
export const FARM_PHOTOS_PER_GALLERY_LIMIT = 300;

/** Lado máximo, em pixels, aceito para `width` e `height` do original. */
export const FARM_PHOTO_MAX_SIDE = 100_000;

export const FARM_PHOTO_LIMIT_MESSAGE = `Esta galeria chegou a ${FARM_PHOTOS_PER_GALLERY_LIMIT} fotos.`;
export const FARM_PHOTO_ALREADY_ATTACHED_MESSAGE = 'Este arquivo já foi anexado.';
export const FARM_PHOTO_TYPE_NOT_ACCEPTED_MESSAGE = 'Este tipo de arquivo não é aceito como foto da fazenda.';
export const FARM_PHOTO_TYPE_MISMATCH_MESSAGE = 'A extensão do nome não corresponde ao tipo da foto enviada.';
export const FARM_GALLERY_NOT_FOUND_MESSAGE = 'Galeria não encontrada.';

// eslint-disable-next-line no-control-regex -- é exatamente o que se recusa
const FORBIDDEN_CHARACTERS = /[\u0000-\u001f\u007f-\u009f/\\]/;

/** Nome da foto: as regras do nome de documento, com as extensões da tabela de fotos. */
export const farmPhotoFilenameSchema = z
  .string()
  .trim()
  .min(1, FARM_DOCUMENT_FILENAME_REQUIRED_MESSAGE)
  .max(FARM_DOCUMENT_FILENAME_MAX_LENGTH, FARM_DOCUMENT_FILENAME_TOO_LONG_MESSAGE)
  .refine((name) => !FORBIDDEN_CHARACTERS.test(name), FARM_DOCUMENT_FILENAME_CHARACTERS_MESSAGE)
  .refine((name) => farmPhotoTypeOf(name) !== null, FARM_PHOTO_TYPE_NOT_ACCEPTED_MESSAGE);

/** Se a extensão do nome é a do tipo gravado no envio. */
export const farmPhotoMatchesType = (filename: string, contentType: string) => farmPhotoTypeOf(filename) === contentType;

const side = z.number().int().min(1).max(FARM_PHOTO_MAX_SIDE);

/** `POST /farms/:id/galleries/:galleryId/photos`: uma foto por pedido; as dimensões são as do original. */
export const attachFarmPhotoSchema = z.object({
  uploadId: z.uuid(),
  filename: farmPhotoFilenameSchema,
  width: side.nullish(),
  height: side.nullish(),
});

export type AttachFarmPhotoInput = z.output<typeof attachFarmPhotoSchema>;

/** Foto de uma galeria, com as URLs assinadas das variantes que a grade mostra. */
export interface FarmPhoto {
  id: string;
  galleryId: string;
  uploadId: string;
  filename: string;
  caption: string | null;
  contentType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  isCover: boolean;
  thumbUrl: string;
  displayUrl: string;
  /** Data do envio, ISO 8601. */
  uploadedAt: string;
}

export interface FarmPhotoList {
  items: FarmPhoto[];
}
