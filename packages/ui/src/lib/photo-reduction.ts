// Cálculo puro dos passos de redução de uma foto (`docs/specs/fase-1-fazendas-galerias.md`,
// "Geração das variantes no navegador"). Sem DOM: o teste cobre o cálculo, a codificação
// fica atrás de `PhotoEncoder` (`photo-variants.ts`).

export interface PhotoSize {
  width: number;
  height: number;
}

/** Limite de área de um canvas no Safari do iOS (~16,7 Mpx). */
export const MAX_CANVAS_PIXELS = 16_777_216;

const longEdge = ({ width, height }: PhotoSize) => Math.max(width, height);

/** O tamanho da foto `source` com o lado maior em `edge`, mantendo a proporção. */
function scaledTo(source: PhotoSize, edge: number): PhotoSize {
  const factor = edge / longEdge(source);
  return { width: Math.max(1, Math.round(source.width * factor)), height: Math.max(1, Math.round(source.height * factor)) };
}

/**
 * Os tamanhos pelos quais se passa de `source` até o lado maior `targetEdge`, o último já o destino.
 * Cada passo reduz no máximo à metade e todo canvas fica abaixo de `MAX_CANVAS_PIXELS`; só o
 * primeiro passo de uma foto acima de ~67 Mpx reduz mais, o necessário para caber no limite.
 * Foto menor que o destino não é ampliada: devolve um passo do próprio tamanho.
 */
export function reductionSteps(source: PhotoSize, targetEdge: number): PhotoSize[] {
  if (longEdge(source) <= targetEdge) return [{ width: source.width, height: source.height }];

  const steps: PhotoSize[] = [];
  let current = longEdge(source);
  while (current > targetEdge) {
    let next = Math.max(targetEdge, Math.ceil(current / 2));
    // Só o primeiro passo pode ficar acima do limite (a foto de origem é grande demais);
    // reduz de novo até caber, sem passar do destino.
    while (next > targetEdge && area(scaledTo(source, next)) > MAX_CANVAS_PIXELS)
      next = Math.max(targetEdge, Math.ceil(next / 2));
    steps.push(scaledTo(source, next));
    current = next;
  }
  return steps;
}

const area = ({ width, height }: PhotoSize) => width * height;
