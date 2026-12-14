// Geração das variantes `display` (2048 px) e `thumb` (640 px) de uma foto no navegador
// (`docs/specs/fase-1-fazendas-galerias.md`, "Geração das variantes no navegador").
// A decodificação e o canvas ficam atrás de `PhotoEncoder`, para o teste trocar o codificador;
// os passos de redução são o cálculo puro de `photo-reduction.ts`. O original nunca é tocado.
import { FARM_PHOTO_HEIC_MESSAGE, FARM_PHOTO_VARIANT_EDGES, farmPhotoTypeOf, isHeicFilename } from '@crm/shared';
import { reductionSteps, type PhotoSize } from './photo-reduction.js';

export const PHOTO_NOT_PROCESSED_MESSAGE = 'Não foi possível processar esta foto.';
export const PHOTO_JXL_UNSUPPORTED_MESSAGE =
  'Este navegador não abre fotos JXL. Envie pelo Chrome ou Safari, ou exporte como JPEG.';

export const WEBP_QUALITY = 0.82;
export const JPEG_QUALITY = 0.85;

export type PhotoVariantType = 'image/webp' | 'image/jpeg';

export interface PhotoVariant extends PhotoSize {
  blob: Blob;
  /** O tipo do blob final, que é o declarado no envio. */
  type: PhotoVariantType;
}

export interface PhotoVariants {
  display: PhotoVariant;
  thumb: PhotoVariant;
}

/**
 * A superfície de pixels (bitmap ou canvas) e as operações sobre ela. `release` libera a memória
 * de uma superfície; o gerador chama `release` em tudo o que `decode` e `resize` devolveram.
 */
export interface PhotoEncoder<Surface extends PhotoSize> {
  decode(file: File): Promise<Surface>;
  /** Uma superfície nova do tamanho pedido, com a de origem desenhada nela. */
  resize(source: Surface, size: PhotoSize): Surface;
  /** `null` quando o navegador não consegue codificar (canvas grande demais). */
  encode(source: Surface, type: string, quality: number): Promise<Blob | null>;
  release(source: Surface): void;
}

export type PhotoRejection = 'decode' | 'jxl' | 'heic' | 'type' | 'encode';

export class PhotoProcessingError extends Error {
  constructor(
    message: string,
    readonly reason: PhotoRejection,
  ) {
    super(message);
    this.name = 'PhotoProcessingError';
  }
}

const isVariantType = (type: string): type is PhotoVariantType => type === 'image/webp' || type === 'image/jpeg';

/** WebP primeiro; o Safari costuma devolver PNG a esse pedido, e então vai JPEG. */
async function encodeVariant<Surface extends PhotoSize>(encoder: PhotoEncoder<Surface>, surface: Surface): Promise<PhotoVariant> {
  const webp = await encoder.encode(surface, 'image/webp', WEBP_QUALITY);
  if (webp === null) throw new PhotoProcessingError(PHOTO_NOT_PROCESSED_MESSAGE, 'encode');
  let blob = webp;
  if (webp.type !== 'image/webp') {
    const jpeg = await encoder.encode(surface, 'image/jpeg', JPEG_QUALITY);
    if (jpeg === null || jpeg.type !== 'image/jpeg') throw new PhotoProcessingError(PHOTO_NOT_PROCESSED_MESSAGE, 'encode');
    blob = jpeg;
  }
  if (!isVariantType(blob.type)) throw new PhotoProcessingError(PHOTO_NOT_PROCESSED_MESSAGE, 'encode');
  return { blob, type: blob.type, width: surface.width, height: surface.height };
}

/** Reduz por passos; cada superfície intermediária é liberada assim que a seguinte existe. A de origem não. */
function reduce<Surface extends PhotoSize>(encoder: PhotoEncoder<Surface>, source: Surface, edge: number): Surface {
  let current = source;
  try {
    for (const size of reductionSteps(source, edge)) {
      const next = encoder.resize(current, size);
      if (current !== source) encoder.release(current);
      current = next;
    }
  } catch (error) {
    if (current !== source) encoder.release(current);
    throw error;
  }
  return current;
}

async function process<Surface extends PhotoSize>(encoder: PhotoEncoder<Surface>, file: File): Promise<PhotoVariants> {
  if (isHeicFilename(file.name)) throw new PhotoProcessingError(FARM_PHOTO_HEIC_MESSAGE, 'heic');
  // O tipo sai da extensão, nunca de `file.type`.
  const type = farmPhotoTypeOf(file.name);
  if (type === null) throw new PhotoProcessingError(PHOTO_NOT_PROCESSED_MESSAGE, 'type');

  let source: Surface;
  try {
    source = await encoder.decode(file);
  } catch {
    throw type === 'image/jxl'
      ? new PhotoProcessingError(PHOTO_JXL_UNSUPPORTED_MESSAGE, 'jxl')
      : new PhotoProcessingError(PHOTO_NOT_PROCESSED_MESSAGE, 'decode');
  }

  let original: Surface | undefined = source;
  let displaySurface: Surface | undefined;
  let thumbSurface: Surface | undefined;
  try {
    displaySurface = reduce(encoder, source, FARM_PHOTO_VARIANT_EDGES.display);
    // O original cheio sai da memória antes da codificação e do thumb.
    encoder.release(source);
    original = undefined;
    const display = await encodeVariant(encoder, displaySurface);
    thumbSurface = reduce(encoder, displaySurface, FARM_PHOTO_VARIANT_EDGES.thumb);
    const thumb = await encodeVariant(encoder, thumbSurface);
    return { display, thumb };
  } catch (error) {
    throw error instanceof PhotoProcessingError ? error : new PhotoProcessingError(PHOTO_NOT_PROCESSED_MESSAGE, 'encode');
  } finally {
    if (original !== undefined) encoder.release(original);
    if (displaySurface !== undefined) encoder.release(displaySurface);
    if (thumbSurface !== undefined) encoder.release(thumbSurface);
  }
}

/**
 * O gerador de variantes. `generate` pode ser chamado em paralelo pela fila de envio: as fotos
 * são processadas uma por vez, na ordem, para 40 fotos de 48 MP não estourarem a memória do
 * celular. Recebe o próprio `File` (referência, não cópia); uma recusa não trava as seguintes.
 */
export function createPhotoVariantGenerator<Surface extends PhotoSize>(encoder: PhotoEncoder<Surface>) {
  let tail: Promise<unknown> = Promise.resolve();
  return {
    generate(file: File): Promise<PhotoVariants> {
      const run = tail.then(() => process(encoder, file));
      tail = run.catch(() => undefined);
      return run;
    },
  };
}
