import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

describe('quem inicia o executor', () => {
  it('só o ponto de entrada do processo chama start(); o createApp não conhece o executor', () => {
    const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
    expect(read('../../src/app.ts')).not.toMatch(/periodic-tasks|storage\/cleanup/);
    expect(read('../../src/index.ts')).toMatch(/executor\.start\(\)/);
  });
});
