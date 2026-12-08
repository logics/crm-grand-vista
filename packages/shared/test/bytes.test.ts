import { describe, expect, it } from 'vitest';
import { formatBytes } from '../src/bytes.js';

describe('formatBytes', () => {
  it('usa a maior unidade que cabe, com vírgula decimal', () => {
    expect(formatBytes(800)).toBe('800 bytes');
    expect(formatBytes(800 * 1024)).toBe('800 KB');
    expect(formatBytes(2 * 1024 * 1024)).toBe('2 MB');
    expect(formatBytes(1.5 * 1024 ** 3)).toBe('1,5 GB');
  });

  it('roundUp arredonda o decimal para cima; sem ele, para o mais próximo', () => {
    const mb = 1024 * 1024;
    expect(formatBytes(200 * mb + 1)).toBe('200 MB');
    expect(formatBytes(200 * mb + 1, { roundUp: true })).toBe('200,1 MB');
    expect(formatBytes(200 * mb, { roundUp: true })).toBe('200 MB');
  });
});
