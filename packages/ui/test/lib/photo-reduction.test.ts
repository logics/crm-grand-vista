import { describe, expect, it } from 'vitest';
import { MAX_CANVAS_PIXELS, reductionSteps } from '../../src/lib/photo-reduction.js';

const longEdge = (size: { width: number; height: number }) => Math.max(size.width, size.height);
const area = (size: { width: number; height: number }) => size.width * size.height;

describe('reductionSteps', () => {
  it('de 8064 × 6048 para o display começa em 4032 × 3024 e termina em 2048 × 1536', () => {
    expect(reductionSteps({ width: 8064, height: 6048 }, 2048)).toEqual([
      { width: 4032, height: 3024 },
      { width: 2048, height: 1536 },
    ]);
  });

  it('do display para o thumb: 1024 × 768 e 640 × 480', () => {
    expect(reductionSteps({ width: 2048, height: 1536 }, 640)).toEqual([
      { width: 1024, height: 768 },
      { width: 640, height: 480 },
    ]);
  });

  it('de 8064 × 6048 direto para o thumb reduz pela metade a cada passo', () => {
    const steps = reductionSteps({ width: 8064, height: 6048 }, 640);
    expect(steps.map((s) => s.width)).toEqual([4032, 2016, 1008, 640]);
    expect(steps.at(-1)).toEqual({ width: 640, height: 480 });
  });

  it('retrato continua retrato', () => {
    expect(reductionSteps({ width: 6048, height: 8064 }, 2048)).toEqual([
      { width: 3024, height: 4032 },
      { width: 1536, height: 2048 },
    ]);
  });

  it('nenhum passo reduz mais que pela metade nem passa do limite de área (exceto o primeiro de foto enorme)', () => {
    for (const source of [
      { width: 8064, height: 6048 },
      { width: 5000, height: 4000 },
      { width: 4032, height: 3024 },
      { width: 3000, height: 1000 },
    ]) {
      for (const target of [2048, 640]) {
        const steps = reductionSteps(source, target);
        let previous = source;
        for (const step of steps) {
          expect(longEdge(step)).toBeGreaterThanOrEqual(Math.floor(longEdge(previous) / 2));
          expect(area(step)).toBeLessThanOrEqual(MAX_CANVAS_PIXELS);
          previous = step;
        }
        expect(longEdge(steps.at(-1)!)).toBe(target);
      }
    }
    expect(MAX_CANVAS_PIXELS).toBe(16_777_216);
  });

  it('foto acima de ~67 Mpx: o primeiro passo cabe no limite (decisão 1) e os demais seguem a metade', () => {
    const steps = reductionSteps({ width: 12000, height: 9000 }, 2048);
    expect(area(steps[0]!)).toBeLessThanOrEqual(MAX_CANVAS_PIXELS);
    expect(steps.at(-1)).toEqual({ width: 2048, height: 1536 });
    for (let i = 1; i < steps.length; i++)
      expect(longEdge(steps[i]!)).toBeGreaterThanOrEqual(Math.floor(longEdge(steps[i - 1]!) / 2));
  });

  it('não amplia: foto menor que o destino tem um passo do próprio tamanho', () => {
    expect(reductionSteps({ width: 1200, height: 800 }, 2048)).toEqual([{ width: 1200, height: 800 }]);
    expect(reductionSteps({ width: 2048, height: 1000 }, 2048)).toEqual([{ width: 2048, height: 1000 }]);
  });

  it('nunca devolve lado zero em foto muito alongada', () => {
    const steps = reductionSteps({ width: 20000, height: 10 }, 640);
    for (const step of steps) expect(step.height).toBeGreaterThanOrEqual(1);
    expect(steps.at(-1)!.width).toBe(640);
  });
});
