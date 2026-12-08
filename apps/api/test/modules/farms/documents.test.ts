import { FARM_DOCUMENT_MAX_BYTES } from '@crm/shared';
import { describe, expect, it } from 'vitest';
import { FARM_DOCUMENT_PURPOSE } from '../../../src/modules/farms/documents.js';
import { createPurposeRegistry, findVariantProblem } from '../../../src/storage/purposes.js';

describe('finalidade farm_document', () => {
  it('passa pela guarda do registro: nenhum tipo proibido, só a original, até 200 MiB', () => {
    expect(() => createPurposeRegistry([FARM_DOCUMENT_PURPOSE])).not.toThrow();
    expect(Object.keys(FARM_DOCUMENT_PURPOSE.variants)).toEqual(['original']);
    expect(FARM_DOCUMENT_PURPOSE.variants.original?.maxBytes).toBe(200 * 1024 ** 2);
    expect(FARM_DOCUMENT_PURPOSE.variants.original?.maxBytes).toBe(FARM_DOCUMENT_MAX_BYTES);
  });

  it('exige fazendas.editar para enviar', () => {
    expect(FARM_DOCUMENT_PURPOSE.permission).toBe('fazendas.editar');
  });

  it('recusa variante que a finalidade não tem e tipo fora da tabela', () => {
    expect(findVariantProblem(FARM_DOCUMENT_PURPOSE, [{ name: 'thumb', contentType: 'image/webp', size: 1 }])).not.toBeNull();
    expect(findVariantProblem(FARM_DOCUMENT_PURPOSE, [{ name: 'original', contentType: 'text/html', size: 1 }])).not.toBeNull();
    expect(findVariantProblem(FARM_DOCUMENT_PURPOSE, [{ name: 'original', contentType: 'application/pdf', size: 1 }])).toBeNull();
  });
});
