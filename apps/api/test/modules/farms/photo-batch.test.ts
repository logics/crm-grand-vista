import { describe, expect, it } from 'vitest';
import { GALLERY_BATCH_NAMESPACE, batchChangeId, uuidv5 } from '../../../src/modules/farms/photo-batch.js';

const ids = {
  tenantId: '0190a000-0000-7000-8000-000000000001',
  userId: '0190a000-0000-7000-8000-000000000002',
  farmId: '0190a000-0000-7000-8000-000000000003',
  galleryId: '0190a000-0000-7000-8000-000000000004',
  batchId: '0190a000-0000-7000-8000-000000000005',
};

describe('uuidv5', () => {
  it('bate com o vetor conhecido do RFC 4122 (namespace DNS, "python.org")', () => {
    expect(uuidv5('python.org', '6ba7b810-9dad-11d1-80b4-00c04fd430c8')).toBe('886313e1-3b8a-5372-9b90-0c9aee199e5d');
  });
});

describe('batchChangeId', () => {
  it('é estável para as mesmas entradas e tem a forma de um UUID versão 5', () => {
    const first = batchChangeId(ids);
    expect(batchChangeId({ ...ids })).toBe(first);
    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('usa o namespace do módulo sobre o array serializado', () => {
    expect(batchChangeId(ids)).toBe(uuidv5(JSON.stringify(Object.values(ids)), GALLERY_BATCH_NAMESPACE));
  });

  it('distingue as fronteiras entre os ids: [a, bc] não colide com [ab, c]', () => {
    const left = batchChangeId({ ...ids, tenantId: 'a', userId: 'bc' });
    const right = batchChangeId({ ...ids, tenantId: 'ab', userId: 'c' });
    expect(left).not.toBe(right);
  });

  it.each(['tenantId', 'userId', 'farmId', 'galleryId', 'batchId'] as const)('muda quando %s muda', (key) => {
    expect(batchChangeId({ ...ids, [key]: 'outro' })).not.toBe(batchChangeId(ids));
  });
});
