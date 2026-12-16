// @vitest-environment jsdom
import '../../support/dom.js';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { session, stubFakeApi } from '../../support/fake-api.js';
import { farmDetail } from '../../support/farm-fixture.js';
import { renderApp } from '../../support/render-app.js';

// O visualizador do documento (#234): a API falsa responde a lista e as URLs; o resto (roteador,
// consulta, `DocumentManager`, `FileViewer`) é o código de produção.

const FARM = '/e/grand-vista/farms/f1';
const MATRICULAS = '0197c000-0000-7000-8000-0000000000d1';
const MAPAS = '0197c000-0000-7000-8000-0000000000d2';
const categories = {
  items: [
    { id: MATRICULAS, name: 'Matrículas', active: true },
    { id: MAPAS, name: 'Mapas', active: true },
  ],
};

const document = (id: string, filename: string, contentType: string, category = MATRICULAS) => ({
  id,
  uploadId: `u-${id}`,
  category: { id: category, name: category === MATRICULAS ? 'Matrículas' : 'Mapas', active: true },
  filename,
  contentType,
  sizeBytes: 2048,
  notes: null,
  uploadedAt: '2026-07-24T14:30:00.000Z',
});

// A API devolve o Mapa antes das Matrículas: a ordem exibida (categorias da empresa) é outra.
const DOCUMENTS = [
  document('d1', 'Mapa B.pdf', 'application/pdf', MAPAS),
  document('d2', 'Matrícula 1.pdf', 'application/pdf'),
  document('d3', 'Matrícula 2.png', 'image/png'),
  document('d4', 'Foto.heic', 'image/heic'),
  document('d5', 'Planta.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
  document('d6', 'Matrícula 3.jpg', 'image/jpeg'),
];

function open(path = FARM, documents: unknown[] = DOCUMENTS, extra: Record<string, unknown> = {}) {
  const records: Record<string, unknown> = {
    [FARM]: farmDetail(),
    [`${FARM}/history`]: { entries: [] },
    [`${FARM}/documents`]: { items: documents, truncated: false },
    [`${FARM}/galleries`]: { items: [] },
    '/e/grand-vista/settings/vocabularies/document-categories/options?limit=100': categories,
    ...extra,
  };
  for (const { uploadId } of documents as { uploadId: string }[]) {
    records[`/e/grand-vista/uploads/${uploadId}/url?disposition=inline`] ??= {
      url: `https://silo.exemplo/${uploadId}?inline`,
      expiresAt: '2030-01-01T00:00:00Z',
    };
    records[`/e/grand-vista/uploads/${uploadId}/url?disposition=attachment`] ??= {
      url: `https://silo.exemplo/${uploadId}?attachment`,
      expiresAt: '2030-01-01T00:00:00Z',
    };
  }
  const api = stubFakeApi({
    session: session(),
    permissions: ['fazendas.ver', 'fazendas.editar'],
    dataScopes: { fazendas: 'all' },
    records,
  });
  const app = renderApp(path);
  return { api, ...app, search: () => app.router.state.location.search };
}

/** O toque: `(pointer: coarse)` casa. */
const stubCoarsePointer = () =>
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('pointer: coarse'),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  cleanup();
});

const openRow = (name: string) => screen.findByRole('button', { name: `Abrir ${name}` });
const viewer = () => screen.findByRole('dialog');

describe('visualizador de documentos (?document=)', () => {
  it('no computador, "Abrir" de PDF abre o modal (sem aba nova) e põe ?document= na URL', async () => {
    const openWindow = vi.spyOn(window, 'open');
    const { search } = open();
    const user = userEvent.setup();

    await user.click(await openRow('Matrícula 1.pdf'));

    const dialog = await viewer();
    expect(dialog).toHaveAccessibleName('Matrícula 1.pdf');
    expect(dialog).toHaveAccessibleDescription('Matrículas');
    expect(within(dialog).getByTitle('Matrícula 1.pdf')).toHaveAttribute('src', 'https://silo.exemplo/u-d2?inline');
    expect(search()).toBe('?document=d2');
    expect(openWindow).not.toHaveBeenCalled();
  });

  it('← → percorrem os documentos visualizáveis na ordem exibida (não a da API), sem HEIC nem DOCX', async () => {
    const { search } = open();
    const user = userEvent.setup();

    await user.click(await openRow('Matrícula 1.pdf'));
    const dialog = await viewer();
    expect(within(dialog).getByText('1 de 4')).toBeInTheDocument();

    await user.keyboard('{ArrowRight}');
    expect(await within(dialog).findByText('2 de 4')).toBeInTheDocument();
    expect(within(dialog).getByRole('img', { name: 'Matrícula 2.png' })).toHaveAttribute(
      'src',
      'https://silo.exemplo/u-d3?inline',
    );
    expect(search()).toBe('?document=d3');

    await user.keyboard('{ArrowRight}');
    expect(await within(dialog).findByText('3 de 4')).toBeInTheDocument();
    expect(dialog).toHaveAccessibleName('Matrícula 3.jpg');

    await user.keyboard('{ArrowRight}');
    expect(await within(dialog).findByText('4 de 4')).toBeInTheDocument();
    expect(dialog).toHaveAccessibleName('Mapa B.pdf');

    await user.keyboard('{ArrowLeft}');
    expect(await within(dialog).findByText('3 de 4')).toBeInTheDocument();
  });

  it('com a busca ativa, ← → percorrem só os documentos que a busca deixa na tela', async () => {
    open();
    const user = userEvent.setup();

    await user.type(await screen.findByRole('searchbox', { name: 'Buscar documentos' }), 'Matrícula');
    await user.click(await openRow('Matrícula 1.pdf'));
    const dialog = await viewer();
    expect(within(dialog).getByText('1 de 3')).toBeInTheDocument();

    await user.keyboard('{ArrowRight}');
    expect(await within(dialog).findByText('2 de 3')).toBeInTheDocument();
    await user.keyboard('{ArrowRight}');
    expect(await within(dialog).findByText('3 de 3')).toBeInTheDocument();
    expect(dialog).toHaveAccessibleName('Matrícula 3.jpg');
    expect(within(dialog).queryByRole('button', { name: 'Próximo' })).not.toBeInTheDocument();
  });

  it('com (pointer: coarse), PDF vai à aba nova e imagem abre o modal, que não folheia PDF', async () => {
    stubCoarsePointer();
    const tab = { opener: 'x', location: { href: '' }, close: vi.fn() };
    const openWindow = vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    open();
    const user = userEvent.setup();

    await user.click(await openRow('Matrícula 1.pdf'));
    await waitFor(() => expect(tab.location.href).toBe('https://silo.exemplo/u-d2?inline'));
    expect(openWindow).toHaveBeenCalledWith('', '_blank');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await user.click(await openRow('Matrícula 2.png'));
    const dialog = await viewer();
    expect(within(dialog).getByText('1 de 2')).toBeInTheDocument();
    await user.keyboard('{ArrowRight}');
    expect(await within(dialog).findByText('2 de 2')).toBeInTheDocument();
    expect(dialog).toHaveAccessibleName('Matrícula 3.jpg');
  });

  it('o retrato da busca não sobrevive ao modal: aberto depois pela URL, valem todos os documentos', async () => {
    const { router } = open();
    const user = userEvent.setup();

    await user.type(await screen.findByRole('searchbox', { name: 'Buscar documentos' }), 'Matrícula');
    await user.click(await openRow('Matrícula 1.pdf'));
    expect(await within(await viewer()).findByText('1 de 3')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Fechar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await act(() => router.navigate(`${FARM}?document=d3`));
    expect(await within(await viewer()).findByText('2 de 4')).toBeInTheDocument();
  });

  it('HEIC continua só com "Baixar"', async () => {
    open();
    const row = await screen.findByRole('listitem', { name: 'Foto.heic' });
    expect(within(row).queryByRole('button', { name: /^Abrir/ })).not.toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Baixar Foto.heic' })).toBeInTheDocument();
  });

  it('?document= abre direto; id inexistente, HEIC e PDF no toque são removidos da URL sem abrir nada', async () => {
    const { search } = open(`${FARM}?document=d3`);
    expect(await viewer()).toHaveAccessibleName('Matrícula 2.png');
    expect(search()).toBe('?document=d3');
    cleanup();

    for (const id of ['nao-existe', 'd4']) {
      const second = open(`${FARM}?document=${id}`);
      await openRow('Matrícula 1.pdf');
      await waitFor(() => expect(second.search()).toBe(''));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      cleanup();
    }

    stubCoarsePointer();
    const coarse = open(`${FARM}?document=d2`);
    await openRow('Matrícula 2.png');
    await waitFor(() => expect(coarse.search()).toBe(''));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('o "voltar" do navegador fecha o modal; Fechar devolve o foco à linha do documento que estava na tela', async () => {
    const { router, search } = open();
    const user = userEvent.setup();

    await user.click(await openRow('Matrícula 1.pdf'));
    await viewer();
    await act(() => router.navigate(-1));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(search()).toBe('');

    await user.click(await openRow('Matrícula 1.pdf'));
    await viewer();
    await user.keyboard('{ArrowRight}');
    expect(await screen.findByText('2 de 4')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Fechar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(search()).toBe('');
    expect(router.state.historyAction).toBe('POP');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Abrir Matrícula 2.png' })).toHaveFocus());
  });

  it('aberto pela URL, Fechar tira só o parâmetro e fica na ficha', async () => {
    const { router, search } = open(`${FARM}?document=d2`);
    await viewer();
    await userEvent.click(screen.getByRole('button', { name: 'Fechar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(search()).toBe('');
    expect(router.state.location.pathname).toBe(FARM);
  });

  it('o cabeçalho tem "Baixar" (original, attachment) e "Abrir em nova aba" (a URL inline); sem editar nem remover', async () => {
    const openWindow = vi.spyOn(window, 'open').mockReturnValue(null);
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const { api } = open(`${FARM}?document=d3`);
    const user = userEvent.setup();

    const dialog = await viewer();
    expect(within(dialog).queryByRole('button', { name: /editar|remover/i })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Abrir em nova aba' }));
    expect(openWindow).toHaveBeenCalledWith('https://silo.exemplo/u-d3?inline', '_blank', 'noopener');

    await user.click(within(dialog).getByRole('button', { name: 'Baixar' }));
    await waitFor(() => expect(click).toHaveBeenCalled());
    expect(
      api.requests.some(({ path, search }) => path === '/e/grand-vista/uploads/u-d3/url' && search === '?disposition=attachment'),
    ).toBe(true);
  });

  it('falha de "Baixar" aparece no rodapé do modal e some junto com ele', async () => {
    open(`${FARM}?document=d3`, DOCUMENTS, {
      '/e/grand-vista/uploads/u-d3/url?disposition=attachment': () => new Response(null, { status: 500 }),
    });
    const user = userEvent.setup();

    const dialog = await viewer();
    await user.click(within(dialog).getByRole('button', { name: 'Baixar' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/baixar o arquivo/);

    await user.click(within(dialog).getByRole('button', { name: 'Fechar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('URL que não vem: o modal não abre, a seção avisa e a URL volta ao que era', async () => {
    const { search } = open(FARM, DOCUMENTS, {
      '/e/grand-vista/uploads/u-d2/url?disposition=inline': () => new Response(null, { status: 500 }),
    });
    await userEvent.click(await openRow('Matrícula 1.pdf'));

    expect(await screen.findByRole('alert')).toHaveTextContent(/abrir o arquivo/);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(search()).toBe('');
  });
});
