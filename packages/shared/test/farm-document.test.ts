import { describe, expect, it } from 'vitest';
import {
  FARM_DOCUMENT_ACCEPT,
  FARM_DOCUMENT_CONTENT_TYPES,
  FARM_DOCUMENT_FILENAME_CHARACTERS_MESSAGE,
  FARM_DOCUMENT_FILENAME_REQUIRED_MESSAGE,
  FARM_DOCUMENT_TYPES,
  FARM_DOCUMENT_NOTES_MAX_LENGTH,
  farmDocumentExtensionKept,
  farmDocumentFilenameSchema,
  updateFarmDocumentSchema,
  farmDocumentMatchesType,
  farmDocumentTypeOf,
} from '../src/farm-document.js';

const FORBIDDEN_BY_REGISTRY = [
  'text/html',
  'application/xhtml+xml',
  'image/svg+xml',
  'text/javascript',
  'application/javascript',
];

describe('FARM_DOCUMENT_TYPES', () => {
  it('dá um tipo a toda extensão da tabela', () => {
    for (const extension of Object.keys(FARM_DOCUMENT_TYPES)) {
      expect(farmDocumentTypeOf(`arquivo.${extension}`)).toBe(FARM_DOCUMENT_TYPES[extension]);
    }
    expect(Object.keys(FARM_DOCUMENT_TYPES)).toHaveLength(19);
  });

  it('não tem nenhum tipo que o navegador executaria', () => {
    for (const forbidden of FORBIDDEN_BY_REGISTRY) expect(FARM_DOCUMENT_CONTENT_TYPES).not.toContain(forbidden);
  });

  it('procura a extensão sem distinguir caixa', () => {
    expect(farmDocumentTypeOf('Matrícula.PDF')).toBe('application/pdf');
    expect(farmDocumentTypeOf('mapa.KmL')).toBe('application/vnd.google-earth.kml+xml');
  });

  it('recusa extensão fora da tabela e nome sem extensão', () => {
    for (const name of [
      'virus.exe',
      'pagina.html',
      'imagem.svg',
      'semextensao',
      '.pdf',
      'termina.',
      'toString',
      'a.constructor',
    ]) {
      expect(farmDocumentTypeOf(name)).toBeNull();
    }
  });

  it('o accept lista as extensões, não os tipos MIME', () => {
    expect(FARM_DOCUMENT_ACCEPT.split(',')).toContain('.kml');
    expect(FARM_DOCUMENT_ACCEPT).not.toContain('/');
  });

  it('confere a extensão do nome com o tipo do envio', () => {
    expect(farmDocumentMatchesType('a.pdf', 'application/pdf')).toBe(true);
    expect(farmDocumentMatchesType('a.png', 'application/pdf')).toBe(false);
  });
});

describe('farmDocumentFilenameSchema', () => {
  const parse = (value: string) => farmDocumentFilenameSchema.safeParse(value);
  const message = (value: string) => parse(value).error?.issues[0]?.message;

  it('tira os espaços das pontas', () => {
    expect(parse('  Matrícula 123.pdf  ').data).toBe('Matrícula 123.pdf');
  });

  it('recusa vazio depois de tirar os espaços', () => {
    expect(message('   ')).toBe(FARM_DOCUMENT_FILENAME_REQUIRED_MESSAGE);
    expect(message('')).toBe(FARM_DOCUMENT_FILENAME_REQUIRED_MESSAGE);
  });

  it('aceita 255 caracteres e recusa 256', () => {
    expect(parse(`${'a'.repeat(251)}.pdf`).success).toBe(true);
    expect(parse(`${'a'.repeat(252)}.pdf`).success).toBe(false);
  });

  it('recusa caractere de controle, barra e barra invertida', () => {
    for (const name of ['a\u0000.pdf', 'a\nb.pdf', 'a\tb.pdf', 'a/b.pdf', 'a\\b.pdf', '..\\a.pdf']) {
      expect(message(name)).toBe(FARM_DOCUMENT_FILENAME_CHARACTERS_MESSAGE);
    }
  });

  it('aceita acento e caracteres especiais', () => {
    for (const name of ['Matrícula nº 4.512.pdf', 'São José (gleba 2) - 100% & cia.docx', 'ação #1 [v2].kml']) {
      expect(parse(name).success).toBe(true);
    }
  });

  it('recusa extensão fora da tabela', () => {
    expect(parse('malicioso.exe').success).toBe(false);
  });
});

describe('farmDocumentExtensionKept', () => {
  it('compara a extensão sem distinguir caixa e recusa outra', () => {
    expect(farmDocumentExtensionKept('a.pdf', 'Matrícula nº 4.512.PDF')).toBe(true);
    expect(farmDocumentExtensionKept('a.pdf', 'a.png')).toBe(false);
  });
});

describe('updateFarmDocumentSchema', () => {
  const uuid = '0190a000-0000-7000-8000-000000000000';

  it('aceita qualquer subconjunto, inclusive o corpo vazio', () => {
    expect(updateFarmDocumentSchema.parse({})).toEqual({});
    expect(updateFarmDocumentSchema.parse({ categoryId: uuid })).toEqual({ categoryId: uuid });
  });

  it('nota vazia ou só com espaços vira nula; a nula passa', () => {
    expect(updateFarmDocumentSchema.parse({ notes: '   ' }).notes).toBeNull();
    expect(updateFarmDocumentSchema.parse({ notes: null }).notes).toBeNull();
    expect(updateFarmDocumentSchema.parse({ notes: ' Registro ' }).notes).toBe('Registro');
  });

  it('a nota vai até 2.000 caracteres', () => {
    expect(updateFarmDocumentSchema.safeParse({ notes: 'a'.repeat(FARM_DOCUMENT_NOTES_MAX_LENGTH) }).success).toBe(true);
    expect(updateFarmDocumentSchema.safeParse({ notes: 'a'.repeat(FARM_DOCUMENT_NOTES_MAX_LENGTH + 1) }).success).toBe(false);
  });

  it('o nome segue a regra do anexar e a categoria tem de ser uuid', () => {
    expect(updateFarmDocumentSchema.safeParse({ filename: 'a/b.pdf' }).success).toBe(false);
    expect(updateFarmDocumentSchema.safeParse({ filename: 'x.exe' }).success).toBe(false);
    expect(updateFarmDocumentSchema.safeParse({ categoryId: 'nao-uuid' }).success).toBe(false);
  });
});
