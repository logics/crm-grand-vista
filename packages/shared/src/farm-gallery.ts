// Galerias da fazenda (`docs/specs/fase-1-fazendas-galerias.md`): o schema do nome,
// as mensagens e os contratos de listar, criar, renomear e reordenar.
import { z } from 'zod';

export const FARM_GALLERY_NAME_MAX_LENGTH = 80;

/** Teto de galerias por fazenda. */
export const FARM_GALLERIES_LIMIT = 50;

export const FARM_GALLERY_NAME_REQUIRED_MESSAGE = 'Informe o nome da galeria.';
export const FARM_GALLERY_NAME_TOO_LONG_MESSAGE = `O nome da galeria pode ter no máximo ${FARM_GALLERY_NAME_MAX_LENGTH} caracteres.`;
export const FARM_GALLERY_NAME_CHARACTERS_MESSAGE = 'O nome da galeria não pode conter barras nem caracteres de controle.';
export const FARM_GALLERY_NAME_TAKEN_MESSAGE = 'Já existe uma galeria com este nome nesta fazenda.';
export const FARM_GALLERY_LIMIT_MESSAGE = `Esta fazenda chegou a ${FARM_GALLERIES_LIMIT} galerias.`;
export const FARM_GALLERY_ORDER_MISMATCH_MESSAGE = 'A lista de galerias mudou. Recarregue a página e tente de novo.';
export const FARM_GALLERY_NOT_FOUND_MESSAGE = 'Galeria não encontrada.';

// eslint-disable-next-line no-control-regex -- é exatamente o que se recusa
const FORBIDDEN_CHARACTERS = /[\u0000-\u001f\u007f-\u009f/\\]/;

/** Nome da galeria, igual no front e na API: sem espaços nas pontas, 1 a 80 caracteres, sem barras nem controle. */
export const farmGalleryNameSchema = z
  .string()
  .trim()
  .min(1, FARM_GALLERY_NAME_REQUIRED_MESSAGE)
  .max(FARM_GALLERY_NAME_MAX_LENGTH, FARM_GALLERY_NAME_TOO_LONG_MESSAGE)
  .refine((name) => !FORBIDDEN_CHARACTERS.test(name), FARM_GALLERY_NAME_CHARACTERS_MESSAGE);

/** `POST /farms/:id/galleries` e `PATCH …/galleries/:galleryId`. */
export const farmGalleryInputSchema = z.object({ name: farmGalleryNameSchema });
export type FarmGalleryInput = z.output<typeof farmGalleryInputSchema>;

/** `PUT /farms/:id/galleries/order`: a lista completa na nova ordem. */
export const reorderFarmGalleriesSchema = z.object({ ids: z.array(z.uuid()).max(FARM_GALLERIES_LIMIT) });
export type ReorderFarmGalleriesInput = z.output<typeof reorderFarmGalleriesSchema>;

/** Galeria da fazenda; as fotos (contagem e prévia) chegam com a fatia das fotos. */
export interface FarmGallery {
  id: string;
  name: string;
  photoCount: number;
  preview: { thumbUrl: string } | null;
}

export interface FarmGalleryList {
  items: FarmGallery[];
}
