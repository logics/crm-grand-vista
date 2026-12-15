import { createBrowserPhotoEncoder, createPhotoVariantGenerator, type PhotoVariants } from '@crm/ui';

// A geração de `display` e `thumb` no navegador. Fica atrás deste módulo, com o gerador criado só
// no primeiro uso (uma foto por vez, na fila do gerador), para o teste, que roda sem
// `createImageBitmap` nem canvas, trocá-lo inteiro.

let generator: { generate(file: File): Promise<PhotoVariants> } | null = null;

/** As variantes `display` (2048 px) e `thumb` (640 px) da foto; recusa o que o navegador não processa. */
export function generatePhotoVariants(file: File): Promise<PhotoVariants> {
  generator ??= createPhotoVariantGenerator(createBrowserPhotoEncoder());
  return generator.generate(file);
}
