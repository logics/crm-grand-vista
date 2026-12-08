// Guarda do registro de finalidades: o registro com qualquer invariante quebrado
// não é criado, então vale para toda finalidade que um app registre.
import { describe, expect, it } from 'vitest';
import { createPurposeRegistry, findVariantProblem, MAX_VARIANT_BYTES, type UploadPurpose } from '../../src/storage/purposes.js';
import { TEST_PURPOSE } from '../support/upload-purposes.js';

const GIB = 1024 ** 3;

/** A finalidade de teste com a `original` alterada. */
const withOriginal = (changes: Partial<UploadPurpose['variants'][string]>): UploadPurpose => ({
  ...TEST_PURPOSE,
  variants: { ...TEST_PURPOSE.variants, original: { ...TEST_PURPOSE.variants.original!, ...changes } },
});

describe('registro de finalidades de envio', () => {
  it('aceita a finalidade válida e a encontra pelo nome', () => {
    const registry = createPurposeRegistry([TEST_PURPOSE]);

    expect(registry.find('test_photo')).toBe(TEST_PURPOSE);
    expect(registry.find('constructor')).toBeUndefined();
  });

  it('o teto por variante é 5 GiB, o limite do PUT único do R2', () => {
    expect(MAX_VARIANT_BYTES).toBe(5 * GIB);
    expect(() => createPurposeRegistry([withOriginal({ maxBytes: 5 * GIB })])).not.toThrow();
    expect(() => createPurposeRegistry([withOriginal({ maxBytes: 5 * GIB + 1 })])).toThrow(/test_photo\.original: .*5 GiB/);
  });

  it.each([
    'text/html',
    'application/xhtml+xml',
    'image/svg+xml',
    'text/javascript',
    'application/javascript',
    'Text/HTML; charset=utf-8',
  ])('recusa o tipo %s, que o navegador executaria', (contentType) => {
    expect(() => createPurposeRegistry([withOriginal({ contentTypes: ['image/webp', contentType] })])).toThrow(
      /test_photo\.original: tipo proibido/,
    );
  });

  it('a regra vale para toda variante, não só a original', () => {
    const purpose: UploadPurpose = {
      ...TEST_PURPOSE,
      variants: { ...TEST_PURPOSE.variants, thumb: { required: false, contentTypes: ['image/svg+xml'], maxBytes: 1 } },
    };

    expect(() => createPurposeRegistry([purpose])).toThrow(/test_photo\.thumb: tipo proibido/);
  });

  it('exige a variante original, e obrigatória', () => {
    const { thumb } = TEST_PURPOSE.variants;

    expect(() => createPurposeRegistry([{ ...TEST_PURPOSE, variants: { thumb: thumb! } }])).toThrow(/test_photo: .*original/);
    expect(() => createPurposeRegistry([withOriginal({ required: false })])).toThrow(/test_photo: .*original/);
  });

  it('recusa duas finalidades com o mesmo nome', () => {
    expect(() => createPurposeRegistry([TEST_PURPOSE, TEST_PURPOSE])).toThrow(/test_photo: registrada mais de uma vez/);
  });
});

describe('variantes declaradas no pedido', () => {
  const original = { name: 'original', contentType: 'image/jpeg', size: 1024 };
  const thumb = { name: 'thumb', contentType: 'image/webp', size: 1 };

  it('aceita a obrigatória sozinha ou com a opcional, até o tamanho máximo', () => {
    expect(findVariantProblem(TEST_PURPOSE, [original])).toBeNull();
    expect(findVariantProblem(TEST_PURPOSE, [thumb, original])).toBeNull();
  });

  it.each([
    [[], 'original', 'obrigatória, mas não informada'],
    [[original, { ...thumb, name: 'toString' }], 'toString', 'não existe nesta finalidade'],
    [[original, original], 'original', 'repetida'],
    [[{ ...original, contentType: 'IMAGE/JPEG' }], 'original', 'tipo "IMAGE/JPEG" não aceito'],
    [[{ ...original, size: 0 }], 'original', 'tamanho deve ser maior que zero'],
  ])('recusa %j', (declared, variant, reason) => {
    expect(findVariantProblem(TEST_PURPOSE, declared)).toEqual({ variant, reason });
  });

  it('variante derivada acima do máximo fica com o texto técnico, sem a mensagem humana', () => {
    expect(findVariantProblem(TEST_PURPOSE, [original, { ...thumb, size: 2048 }])).toEqual({
      variant: 'thumb',
      reason: 'tamanho acima do máximo de 256 bytes',
    });
  });

  it('tamanho acima do máximo traz a mensagem humana, com tamanho, limite e o que fazer', () => {
    expect(findVariantProblem(TEST_PURPOSE, [{ ...original, size: 2048 }])).toEqual({
      variant: 'original',
      reason: 'tamanho acima do máximo de 1 KB',
      message: 'O arquivo tem 2 KB e passa do limite de 1 KB por arquivo. Comprima ou divida em partes menores.',
    });
  });
});
