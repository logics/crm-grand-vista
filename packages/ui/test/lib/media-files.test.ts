import { describe, expect, it } from 'vitest';
import { matchesAccept, screenFiles, truncateFileName } from '../../src/lib/media-files.js';

const file = (name: string, type: string, size = 1) => new File([new Uint8Array(size)], name, { type });

describe('matchesAccept', () => {
  it('casa tipo exato, família com curinga e extensão, sem diferenciar caixa', () => {
    expect(matchesAccept(file('sede.jpg', 'image/jpeg'), 'image/*')).toBe(true);
    expect(matchesAccept(file('voo.mp4', 'video/mp4'), 'image/*,video/mp4')).toBe(true);
    expect(matchesAccept(file('MAPA.PNG', ''), '.png')).toBe(true);
    expect(matchesAccept(file('matricula.pdf', 'application/pdf'), 'image/*, video/*')).toBe(false);
  });

  it('accept vazio aceita tudo', () => {
    expect(matchesAccept(file('matricula.pdf', 'application/pdf'), '')).toBe(true);
  });
});

describe('truncateFileName', () => {
  it('nome que cabe fica intacto', () => {
    expect(truncateFileName('laudo.pdf')).toBe('laudo.pdf');
  });

  it('nome longo perde o meio e guarda começo, fim e extensão', () => {
    const name = 'paparazzifotografia_fotos-paparazzi-cana-brava_2025-12-19_1500.zip';
    const short = truncateFileName(name);
    expect(short).toBe('paparazzifotografi…a_2025-12-19_1500.zip');
  });

  it('sem extensão, com .tar.gz e com extensão longa demais', () => {
    expect(truncateFileName('a'.repeat(60))).toBe(`${'a'.repeat(20)}…${'a'.repeat(19)}`);
    expect(truncateFileName(`${'x'.repeat(60)}.tar.gz`).endsWith('.gz')).toBe(true);
    expect(truncateFileName(`${'x'.repeat(60)}.${'e'.repeat(20)}`).length).toBe(40);
  });
});

describe('screenFiles', () => {
  it('recusa pelo primeiro motivo — tipo, tamanho, quantidade — e aceita o resto na ordem', () => {
    const { accepted, rejected } = screenFiles(
      [
        file('matricula.pdf', 'application/pdf'),
        file('grande.jpg', 'image/jpeg', 2048),
        file('a.jpg', 'image/jpeg'),
        file('b.jpg', 'image/jpeg'),
      ],
      { accept: 'image/*', maxSize: 1024, maxFiles: 3, current: 2 },
    );
    expect(accepted.map((accepted) => accepted.name)).toEqual(['a.jpg']);
    expect(rejected.map(({ file, reason }) => `${file.name}: ${reason}`)).toEqual([
      'matricula.pdf: não é de um tipo aceito aqui. Escolha outro arquivo.',
      'grande.jpg: tem 2 KB e passa do limite de 1 KB por arquivo. Comprima ou divida em partes menores.',
      'b.jpg: ficou de fora: a lista aceita até 3 arquivos. Remova um arquivo da lista para incluir este.',
    ]);
  });

  it('o limite citado vem de maxSize, e o tamanho do arquivo arredonda para cima', () => {
    const mb = 1024 * 1024;
    const { rejected } = screenFiles(
      [file('a.zip', 'application/zip', 200 * mb + 1), file('b.zip', 'application/zip', 312 * mb)],
      {
        accept: '.zip',
        maxSize: 200 * mb,
      },
    );
    expect(rejected.map(({ reason }) => reason)).toEqual([
      'tem 200,1 MB e passa do limite de 200 MB por arquivo. Comprima ou divida em partes menores.',
      'tem 312 MB e passa do limite de 200 MB por arquivo. Comprima ou divida em partes menores.',
    ]);
    const other = screenFiles([file('c.zip', 'application/zip', 6 * mb)], { accept: '.zip', maxSize: 5 * mb });
    expect(other.rejected[0]!.reason).toContain('limite de 5 MB');
  });

  it('limite de um arquivo fala no singular', () => {
    const { rejected } = screenFiles([file('a.jpg', 'image/jpeg')], { accept: 'image/*', maxFiles: 1, current: 1 });
    expect(rejected[0]!.reason).toContain('aceita até 1 arquivo.');
  });

  it('sem limite de quantidade, aceita todos', () => {
    const files = [file('a.jpg', 'image/jpeg'), file('b.jpg', 'image/jpeg')];
    expect(screenFiles(files, { accept: 'image/*', current: 99 }).accepted).toHaveLength(2);
  });
});
