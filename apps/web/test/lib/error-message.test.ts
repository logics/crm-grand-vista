import { describe, expect, it } from 'vitest';
import { messageOf } from '../../src/lib/error-message.js';

describe('messageOf', () => {
  it('usa a mensagem do erro', () => {
    expect(messageOf(new Error('Esta galeria chegou a 300 fotos.'), 'Falhou.')).toBe('Esta galeria chegou a 300 fotos.');
  });

  it('cai na mensagem de reserva quando o lançado não é um Error', () => {
    expect(messageOf('qualquer coisa', 'Não foi possível salvar.')).toBe('Não foi possível salvar.');
  });
});
