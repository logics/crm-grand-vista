import { describe, expect, it } from 'vitest';
import { contentDisposition, FALLBACK_FILENAME, MAX_FILENAME_LENGTH } from '../src/content-disposition.js';

describe('contentDisposition', () => {
  it('nome ASCII sai igual nos dois parâmetros, no formato da spec', () => {
    expect(contentDisposition('attachment', 'Matricula 123.pdf')).toBe(
      `attachment; filename="Matricula 123.pdf"; filename*=UTF-8''Matricula%20123.pdf`,
    );
  });

  it('acentos: o fallback tira o diacrítico e o filename* leva o nome exato em UTF-8', () => {
    expect(contentDisposition('attachment', 'Matrícula 123.pdf')).toBe(
      `attachment; filename="Matricula 123.pdf"; filename*=UTF-8''Matr%C3%ADcula%20123.pdf`,
    );
  });

  it('o tipo inline é o que vai no início', () => {
    expect(contentDisposition('inline', 'foto.jpg')).toMatch(/^inline; filename="foto\.jpg"; /);
  });

  it('caractere sem equivalente ASCII vira _ no fallback e fica íntegro no filename*', () => {
    expect(contentDisposition('attachment', 'Fazenda 日本.pdf')).toBe(
      `attachment; filename="Fazenda __.pdf"; filename*=UTF-8''Fazenda%20%E6%97%A5%E6%9C%AC.pdf`,
    );
  });

  it('aspas não fecham o parâmetro: viram _ no fallback e %22 no filename*', () => {
    const header = contentDisposition('attachment', 'a"b.pdf');
    expect(header).toBe(`attachment; filename="a_b.pdf"; filename*=UTF-8''a%22b.pdf`);
  });

  it('barra e contrassolidus não formam caminho: viram _ nos dois', () => {
    expect(contentDisposition('attachment', '../etc\\passwd')).toBe(
      `attachment; filename=".._etc_passwd"; filename*=UTF-8''.._etc_passwd`,
    );
  });

  it('CR e LF não abrem outro header', () => {
    const header = contentDisposition('attachment', 'a\r\nSet-Cookie: x=1.pdf');
    expect(header).not.toMatch(/[\r\n]/);
    expect(header).toContain('filename="aSet-Cookie: x=1.pdf"');
  });

  it.each(['', '   ', '\r\n', '/'])('nome vazio ou que some (%j) cai no nome padrão', (name) => {
    const expected = name === '/' ? '_' : FALLBACK_FILENAME;
    expect(contentDisposition('attachment', name)).toBe(
      `attachment; filename="${expected}"; filename*=UTF-8''${expected}`,
    );
  });

  it('apóstrofo, parênteses e asterisco são codificados no filename*', () => {
    expect(contentDisposition('attachment', "a'(b)*.pdf")).toContain("filename*=UTF-8''a%27%28b%29%2A.pdf");
  });

  it('nome longo é cortado em 200 caracteres e mantém a extensão', () => {
    const header = contentDisposition('attachment', `${'a'.repeat(500)}.pdf`);
    const fallback = /filename="([^"]*)"/.exec(header)![1]!;
    expect(fallback).toHaveLength(MAX_FILENAME_LENGTH);
    expect(fallback.endsWith('.pdf')).toBe(true);
  });

  it('o corte não parte um par substituto (emoji)', () => {
    const header = contentDisposition('attachment', `${'😀'.repeat(300)}.txt`);
    expect(decodeURIComponent(/filename\*=UTF-8''(.*)$/.exec(header)![1]!)).toBe(`${'😀'.repeat(MAX_FILENAME_LENGTH - 4)}.txt`);
  });
});
