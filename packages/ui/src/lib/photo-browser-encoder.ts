// O `PhotoEncoder` do navegador: decodificação e canvas reais. O cálculo dos passos e a regra
// de codificação estão em `photo-reduction.ts` e `photo-variants.ts`, testados com codificador
// falso; aqui ficam só as chamadas às APIs do navegador, com as dependências injetáveis.
import type { PhotoSize } from './photo-reduction.js';
import type { PhotoEncoder } from './photo-variants.js';

/** Uma imagem decodificada, pronta para `drawImage`. `close` existe só no `ImageBitmap`. */
export interface DrawableSource extends PhotoSize {
  image: CanvasImageSource;
  close?: () => void;
}

export interface BrowserPhotoDeps {
  createBitmap(file: File, options: ImageBitmapOptions): Promise<DrawableSource>;
  /** O caminho de reserva: `<img>` com `decode()`. */
  loadImage(file: File): Promise<DrawableSource>;
  createCanvas(): HTMLCanvasElement;
}

export interface PhotoSurface extends DrawableSource {
  /** Presente nas superfícies de redução; é o que o `toBlob` codifica. */
  canvas?: HTMLCanvasElement;
}

async function loadImageWithDecode(file: File): Promise<DrawableSource> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return { image, width: image.naturalWidth, height: image.naturalHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}

const browserDeps = (): BrowserPhotoDeps => ({
  createBitmap: async (file, options) => {
    const bitmap = await createImageBitmap(file, options);
    return { image: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
  },
  loadImage: loadImageWithDecode,
  createCanvas: () => document.createElement('canvas'),
});

/**
 * Decodifica com `createImageBitmap(file, { imageOrientation: 'from-image' })`, sem as opções
 * de redimensionar (irregulares no Safari); onde falhar, cai para o `<img>` com `decode()`.
 */
export function createBrowserPhotoEncoder(deps: BrowserPhotoDeps = browserDeps()): PhotoEncoder<PhotoSurface> {
  return {
    async decode(file) {
      let source: DrawableSource;
      try {
        source = await deps.createBitmap(file, { imageOrientation: 'from-image' });
      } catch {
        source = await deps.loadImage(file);
      }
      if (!(source.width > 0 && source.height > 0)) {
        source.close?.();
        throw new Error('Imagem sem dimensões.');
      }
      return source;
    },
    resize(source, size) {
      const canvas = deps.createCanvas();
      canvas.width = size.width;
      canvas.height = size.height;
      const context = canvas.getContext('2d');
      if (context === null) throw new Error('Canvas indisponível.');
      context.imageSmoothingQuality = 'high';
      context.drawImage(source.image, 0, 0, size.width, size.height);
      return { image: canvas, canvas, width: size.width, height: size.height };
    },
    encode(source, type, quality) {
      const canvas = source.canvas;
      if (canvas === undefined) return Promise.resolve(null);
      return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
    },
    release(source) {
      source.close?.();
      if (source.canvas !== undefined) {
        // Zera o canvas: o Safari só devolve a memória dele depois disso.
        source.canvas.width = 0;
        source.canvas.height = 0;
      }
    },
  };
}
