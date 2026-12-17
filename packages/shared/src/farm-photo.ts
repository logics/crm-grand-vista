// Fotos da fazenda: a tabela única de tipos do original por extensão
// (`docs/specs/fase-1-fazendas-galerias.md`, finalidade `farm_photo`). É usada pelo
// `accept` do seletor, pelo tipo declarado no envio e pela validação do nome.
import { z } from 'zod';
import { attachedFilenameSchema, fileExtensionOf } from './farm-document.js';
import { optionalText } from './text.js';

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

/** Nome da foto: as regras do nome de documento, com as extensões da tabela de fotos. */
export const farmPhotoFilenameSchema = attachedFilenameSchema(farmPhotoTypeOf, FARM_PHOTO_TYPE_NOT_ACCEPTED_MESSAGE);

/** Se a extensão do nome é a do tipo gravado no envio. */
export const farmPhotoMatchesType = (filename: string, contentType: string) => farmPhotoTypeOf(filename) === contentType;

const side = z.number().int().min(1).max(FARM_PHOTO_MAX_SIDE);

/** `POST /farms/:id/galleries/:galleryId/photos`: uma foto por pedido; as dimensões são as do original. */
export const attachFarmPhotoSchema = z.object({
  uploadId: z.uuid(),
  filename: farmPhotoFilenameSchema,
  width: side.nullish(),
  height: side.nullish(),
  /**
   * O lote de envio: a fila de cada galeria gera um UUID ao nascer e o manda em cada foto. O servidor
   * deriva o `change_id` dele (com o usuário e a galeria); sem ele, a foto grava com o `change_id` normal.
   */
  batchId: z.uuid().optional(),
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

/** Tamanho máximo da legenda da foto, em caracteres. */
export const FARM_PHOTO_CAPTION_MAX_LENGTH = 200;

/** `PATCH /farms/:id/photos/:photoId`: a legenda, com até 200 caracteres; vazia vira nula. */
export const updateFarmPhotoSchema = z.object({
  caption: optionalText(FARM_PHOTO_CAPTION_MAX_LENGTH, 'A legenda'),
});
export type UpdateFarmPhotoInput = z.output<typeof updateFarmPhotoSchema>;

/** `PUT /farms/:id/cover`: a foto escolhida como capa da fazenda. */
export const setFarmCoverSchema = z.object({ photoId: z.uuid() });
export type SetFarmCoverInput = z.output<typeof setFarmCoverSchema>;

export const FARM_PHOTO_ORDER_MISMATCH_MESSAGE = 'A lista de fotos mudou. Recarregue a galeria e tente de novo.';
export const FARM_PHOTO_IDS_MESSAGE = `Escolha de 1 a ${FARM_PHOTOS_PER_GALLERY_LIMIT} fotos.`;

/** "A galeria Represa comporta mais 12 fotos.": a margem do destino do mover, com o número que cabe. */
export const farmGalleryRoomMessage = (galleryName: string, room: number) =>
  `A galeria ${galleryName} comporta mais ${room} ${room === 1 ? 'foto' : 'fotos'}.`;

/** `PUT …/galleries/:galleryId/photos/order`: a lista completa dos ids da galeria na nova ordem. */
export const reorderFarmPhotosSchema = z.object({ ids: z.array(z.uuid()).max(FARM_PHOTOS_PER_GALLERY_LIMIT) });
export type ReorderFarmPhotosInput = z.output<typeof reorderFarmPhotosSchema>;

/** Ids de um pedido em lote: deduplicados, de 1 a 300 depois disso (a deduplicação vem antes do limite). */
const photoIds = z
  .array(z.uuid({ error: FARM_PHOTO_IDS_MESSAGE }), { error: FARM_PHOTO_IDS_MESSAGE })
  .transform((ids) => [...new Set(ids)])
  .pipe(z.array(z.uuid()).min(1, FARM_PHOTO_IDS_MESSAGE).max(FARM_PHOTOS_PER_GALLERY_LIMIT, FARM_PHOTO_IDS_MESSAGE));

/** `POST /farms/:id/photos/move`: as fotos e a galeria de destino. */
export const moveFarmPhotosSchema = z.object({ ids: photoIds, galleryId: z.uuid() });
export type MoveFarmPhotosInput = z.output<typeof moveFarmPhotosSchema>;

/** `POST /farms/:id/photos/remove`: as fotos a remover. */
export const removeFarmPhotosSchema = z.object({ ids: photoIds });
export type RemoveFarmPhotosInput = z.output<typeof removeFarmPhotosSchema>;
