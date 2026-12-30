import { describe, expect, it } from 'vitest';
import { FIELD_REGISTRY } from '../src/field-registry.js';
import { createVocabularyEntrySchema, updateVocabularyEntrySchema } from '../src/vocabulary.js';

describe('peso da saca no corpo da cultura', () => {
  it('é opcional na criação e na edição', () => {
    expect(createVocabularyEntrySchema.parse({ name: 'Soja' })).not.toHaveProperty('bagWeightKg');
    expect(updateVocabularyEntrySchema.parse({ name: 'Soja' })).not.toHaveProperty('bagWeightKg');
  });

  it.each(['60', '62.5', '0.01', '9999.99'])('aceita %s', (bagWeightKg) => {
    expect(createVocabularyEntrySchema.parse({ name: 'Arroz', bagWeightKg }).bagWeightKg).toBe(bagWeightKg);
    expect(updateVocabularyEntrySchema.parse({ bagWeightKg }).bagWeightKg).toBe(bagWeightKg);
  });

  it.each([
    ['0', 'O peso da saca deve ser maior que zero.'],
    ['0.00', 'O peso da saca deve ser maior que zero.'],
    ['-50', 'Peso da saca inválido.'],
    ['50.123', 'Peso da saca inválido.'],
    ['10000', 'Peso da saca inválido.'],
    ['50,5', 'Peso da saca inválido.'],
    ['', 'Informe o peso da saca.'],
    [null, 'Informe o peso da saca.'],
    [50, 'Informe o peso da saca.'],
  ])('recusa %j', (bagWeightKg, message) => {
    for (const schema of [createVocabularyEntrySchema, updateVocabularyEntrySchema]) {
      const result = schema.safeParse({ name: 'Arroz', bagWeightKg });
      // o campo mostra a primeira mensagem
      expect(result.error?.issues[0]).toMatchObject({ path: ['bagWeightKg'], message });
    }
  });

  it('tem rótulo nos metadados de campo', () => {
    expect(FIELD_REGISTRY.crops.fields.bag_weight_kg).toEqual({ type: 'number', label: 'Peso da saca' });
  });
});
