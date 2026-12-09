// Tipos de arquivo que o navegador abre sem baixar (regra de `inline` da `fase-1-r2`).
// Uma lista só, com dois consumidores: a API rebaixa `inline` para `attachment`
// fora dela, e o front decide com ela se mostra "Abrir". Função pura, no
// navegador e no Node.

/** Imagem raster, vídeo e PDF. Qualquer outro tipo só baixa. */
const BROWSER_VIEWABLE_CONTENT_TYPES: ReadonlySet<string> = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'application/pdf',
]);

/** Sem parâmetros nem caixa: `Image/JPEG; q=1` é `image/jpeg`. */
const mediaTypeOf = (contentType: string) => contentType.split(';', 1)[0]!.trim().toLowerCase();

export const isBrowserViewable = (contentType: string): boolean => BROWSER_VIEWABLE_CONTENT_TYPES.has(mediaTypeOf(contentType));
