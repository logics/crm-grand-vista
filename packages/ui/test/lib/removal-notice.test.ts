import { describe, expect, it } from 'vitest';
import { removalNotice } from '../../src/index.js';

describe('removalNotice', () => {
  it('diz que a remoção não tem volta, no singular e no plural', () => {
    expect(removalNotice(1)).toBe('O arquivo será apagado, sem possibilidade de recuperação.');
    expect(removalNotice(8)).toBe('Os 8 arquivos serão apagados, sem possibilidade de recuperação.');
  });
});
