// @vitest-environment jsdom
import '../../support/dom.js';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { session, stubFakeApi } from '../../support/fake-api.js';
import { farmDetail } from '../../support/farm-fixture.js';
import { renderApp } from '../../support/render-app.js';
import { disposeFarmUploads } from '../../../src/modules/farms/gallery-uploads.js';

// O visualizador da galeria (#233): a API falsa responde as listas e a URL do original; o resto
// (roteador, consulta, grade, `FileViewer`) é o código de produção.

const FARM = '/e/grand-vista/farms/f1';
const json = (body: unknown) => () =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

const photoOf = (galleryId: string, n: number, caption: string | null = null) => ({
  id: `${galleryId}-p${n}`,
  galleryId,
  uploadId: `${galleryId}-u${n}`,
  filename: `${galleryId}-IMG_${n}.jpg`,
  caption,
  thumbUrl: `https://silo.exemplo/${galleryId}-u${n}/thumb`,
  displayUrl: `https://silo.exemplo/${galleryId}-u${n}/display`,
});
const galleryOf = (id: string, name: string, photoCount: number) => ({ id, name, photoCount, preview: null });

interface Setup {
  galleries?: ReturnType<typeof galleryOf>[];
  photos?: Record<string, ReturnType<typeof photoOf>[]>;
  path?: string;
}

const DEFAULT_GALLERIES = [galleryOf('g1', 'Sede', 3), galleryOf('g2', 'Lavoura', 2)];
const DEFAULT_PHOTOS = {
  g1: [photoOf('g1', 1), photoOf('g1', 2, 'Curral novo'), photoOf('g1', 3)],
  g2: [photoOf('g2', 1), photoOf('g2', 2)],
};

function open({ galleries = DEFAULT_GALLERIES, photos = DEFAULT_PHOTOS, path = `${FARM}?gallery=g1` }: Setup = {}) {
  const records: Record<string, unknown> = {
    [FARM]: farmDetail(),
    [`${FARM}/history`]: { entries: [] },
    [`${FARM}/documents`]: { items: [], truncated: false },
    '/e/grand-vista/settings/vocabularies/document-categories/options?limit=100': { items: [] },
    [`${FARM}/galleries`]: json({ items: galleries }),
  };
  for (const [galleryId, items] of Object.entries(photos)) {
    records[`${FARM}/galleries/${galleryId}/photos`] = json({ items });
    for (const photo of items) {
      records[`/e/grand-vista/uploads/${photo.uploadId}/url?disposition=attachment`] = {
        url: `https://silo.exemplo/${photo.uploadId}/original?attachment`,
        expiresAt: '2030-01-01T00:00:00Z',
      };
    }
  }
  const api = stubFakeApi({
    session: session(),
    permissions: ['fazendas.ver'],
    dataScopes: { fazendas: 'all' },
    records,
  });
  const app = renderApp(path);
  return { api, ...app, search: () => app.router.state.location.search };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  cleanup();
  disposeFarmUploads('grand-vista', 'f1');
});

const viewer = () => screen.findByRole('dialog');

describe('visualizador da galeria (?media=)', () => {
  it('?media= abre o modal direto na foto, com as fotos da galeria em display, o nome da galeria e a legenda', async () => {
    open({ path: `${FARM}?gallery=g1&media=g1-p2` });

    const dialog = await viewer();
    // a foto é chamada pela legenda; a galeria e o arquivo ficam no subtítulo, como metadado
    expect(dialog).toHaveAccessibleName('Curral novo');
    expect(dialog).toHaveAccessibleDescription('Sede · g1-IMG_2.jpg');
    expect(within(dialog).getByText('2 de 3')).toBeInTheDocument();
    expect(within(dialog).getByRole('img', { name: 'Curral novo' })).toHaveAttribute('src', 'https://silo.exemplo/g1-u2/display');
    expect(within(dialog).getByText('Curral novo', { selector: 'figcaption' })).toBeInTheDocument();
  });

  it('clicar na miniatura abre a foto e põe ?media= na URL; o "voltar" do navegador fecha', async () => {
    const { router, search } = open();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Abrir Sede, foto 1' }));
    const dialog = await viewer();
    expect(dialog).toHaveAccessibleName('Sede, foto 1');
    expect(search()).toContain('media=g1-p1');
    expect(search()).toContain('gallery=g1');

    await act(() => router.navigate(-1));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(search()).toBe('?gallery=g1');
  });

  it('folhear troca ?media= sem empilhar entradas: Fechar volta ao estado anterior e devolve o foco à miniatura', async () => {
    const { router, search } = open();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Abrir Sede, foto 1' }));
    await viewer();
    await user.keyboard('{ArrowRight}');
    expect(search()).toContain('media=g1-p2');
    expect(await screen.findByText('2 de 3')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Fechar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(search()).toBe('?gallery=g1');
    expect(router.state.historyAction).toBe('POP');
    // o foco vai à miniatura da foto que estava na tela (a 2), não à que abriu
    await waitFor(() => expect(screen.getByRole('button', { name: 'Abrir Curral novo' })).toHaveFocus());
  });

  it('aberto direto pela URL, Fechar tira ?media= sem sair da ficha', async () => {
    const { router, search } = open({ path: `${FARM}?gallery=g1&media=g1-p1` });
    const user = userEvent.setup();

    await viewer();
    await user.click(screen.getByRole('button', { name: 'Fechar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(search()).toBe('?gallery=g1');
    expect(router.state.location.pathname).toBe(FARM);
  });

  it('?media= de uma foto que não existe na galeria é removido e nada abre', async () => {
    const { search } = open({ path: `${FARM}?gallery=g1&media=nao-existe` });
    await screen.findByRole('button', { name: 'Abrir Sede, foto 1' });
    await waitFor(() => expect(search()).toBe('?gallery=g1'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('"Baixar" pede o original com disposition=attachment e baixa pela URL devolvida', async () => {
    const { api } = open({ path: `${FARM}?gallery=g1&media=g1-p2` });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.href).toBe('https://silo.exemplo/g1-u2/original?attachment');
    });
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Baixar' }));

    await waitFor(() => expect(click).toHaveBeenCalledOnce());
    const request = api.requests.find(({ path }) => path === '/e/grand-vista/uploads/g1-u2/url');
    expect(request?.search).toContain('disposition=attachment');
  });

  it('"Abrir em nova aba" abre a display, sem pedir URL nenhuma', async () => {
    const { api } = open({ path: `${FARM}?gallery=g1&media=g1-p2` });
    const windowOpen = vi.spyOn(window, 'open').mockReturnValue(null);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Abrir em nova aba' }));

    expect(windowOpen).toHaveBeenCalledWith('https://silo.exemplo/g1-u2/display', '_blank', 'noopener');
    expect(api.requests.some(({ path }) => path.includes('/uploads/'))).toBe(false);
  });

  it('no último item, "Próxima galeria: Lavoura" carrega a seguinte e abre na primeira foto', async () => {
    const { api, search } = open({ path: `${FARM}?gallery=g1&media=g1-p3` });
    const user = userEvent.setup();

    const next = await screen.findByRole('button', { name: 'Próxima galeria: Lavoura' });
    expect(screen.queryByRole('button', { name: 'Próximo' })).not.toBeInTheDocument();
    await user.click(next);

    await waitFor(() => expect(screen.getByRole('dialog')).toHaveAccessibleName('Lavoura, foto 1'));
    // sem legenda, o título já diz a galeria: o subtítulo é só o arquivo
    expect(screen.getByRole('dialog')).toHaveAccessibleDescription('g2-IMG_1.jpg');
    expect(within(screen.getByRole('dialog')).getByText('1 de 2')).toBeInTheDocument();
    expect(search()).toContain('gallery=g2');
    expect(search()).toContain('media=g2-p1');
    expect(api.requests.some(({ path }) => path.endsWith('/galleries/g2/photos'))).toBe(true);
    // sem "Próxima galeria" depois da última
    await user.keyboard('{ArrowRight}');
    expect(await screen.findByText('2 de 2')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Próxima galeria/ })).not.toBeInTheDocument();
  });

  it('depois de cruzar para a Lavoura, Fechar e o "voltar" param na grade da Lavoura, não na da Sede', async () => {
    const { router, search } = open({ path: `${FARM}?gallery=g1&media=g1-p3` });
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Próxima galeria: Lavoura' }));
    await waitFor(() => expect(screen.getByRole('dialog')).toHaveAccessibleName('Lavoura, foto 1'));
    await user.click(screen.getByRole('button', { name: 'Fechar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(search()).toBe('?gallery=g2');
    expect(await screen.findByRole('button', { name: 'Abrir Lavoura, foto 1' })).toBeInTheDocument();

    // o "voltar" de um novo ciclo: abre, cruza e volta com o navegador
    await user.click(screen.getByRole('button', { name: 'Abrir Lavoura, foto 2' }));
    await viewer();
    await act(() => router.navigate(-1));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(search()).toBe('?gallery=g2');
  });

  it('Fechar depois de cruzar de galeria põe o foco na miniatura da foto que estava na tela', async () => {
    open({ path: `${FARM}?gallery=g1&media=g1-p3` });
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Próxima galeria: Lavoura' }));
    await waitFor(() => expect(screen.getByRole('dialog')).toHaveAccessibleName('Lavoura, foto 1'));
    await user.click(screen.getByRole('button', { name: 'Fechar' }));

    await waitFor(() => expect(screen.getByRole('button', { name: 'Abrir Lavoura, foto 1' })).toHaveFocus());
  });

  it('o "voltar" depois de cruzar de galeria fecha o visualizador e deixa a grade da Lavoura', async () => {
    const { router, search } = open({ path: `${FARM}?gallery=g1&media=g1-p3` });
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Próxima galeria: Lavoura' }));
    await waitFor(() => expect(search()).toContain('media=g2-p1'));
    await act(() => router.navigate(-1));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(search()).toBe('?gallery=g2');
  });

  it('a última galeria não oferece "Próxima galeria"', async () => {
    open({ path: `${FARM}?gallery=g2&media=g2-p2` });
    expect(await viewer()).toHaveAccessibleName('Lavoura, foto 2');
    expect(screen.queryByRole('button', { name: /Próxima galeria/ })).not.toBeInTheDocument();
  });

  it('a galeria seguinte sem fotos abre a grade dela, sem visualizador', async () => {
    const { search } = open({
      galleries: [galleryOf('g1', 'Sede', 3), galleryOf('g3', 'Represa', 0)],
      photos: { g1: DEFAULT_PHOTOS.g1, g3: [] },
      path: `${FARM}?gallery=g1&media=g1-p3`,
    });
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Próxima galeria: Represa' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(search()).toBe('?gallery=g3');
  });

  it('a imagem que não carrega pede a lista de novo uma vez só (URL vencida)', async () => {
    const { api } = open({ path: `${FARM}?gallery=g1&media=g1-p1` });
    const reads = () => api.requests.filter(({ path }) => path.endsWith('/galleries/g1/photos')).length;
    const dialog = await viewer();
    const before = reads();

    fireEvent.error(within(dialog).getByRole('img', { name: 'Sede, foto 1' }));
    await waitFor(() => expect(reads()).toBe(before + 1));
    fireEvent.error(await within(await viewer()).findByRole('img', { name: 'Sede, foto 1' }));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(reads()).toBe(before + 1);
  });
});
