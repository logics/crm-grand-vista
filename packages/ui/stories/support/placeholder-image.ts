// Fotos de fazenda não existem no material da marca: as stories do visualizador usam um
// espaço em areia com o rótulo do que iria ali, nunca imagem genérica. Não é código de produção.

/** SVG em `data:` com as proporções pedidas: areia lisa e o rótulo ao centro. */
export function placeholderImage(width: number, height: number, label: string): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<rect width="100%" height="100%" fill="rgb(232,226,212)"/>` +
    `<text x="50%" y="50%" text-anchor="middle" dominant-baseline="middle" font-family="sans-serif" font-size="${Math.round(width / 28)}" fill="rgb(92,88,76)">${label}</text>` +
    `</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
