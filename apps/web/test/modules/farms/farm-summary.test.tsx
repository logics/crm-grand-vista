// @vitest-environment jsdom
import '../../support/dom.js';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { session, stubFakeApi } from '../../support/fake-api.js';
import { farmDetail } from '../../support/farm-fixture.js';
import { renderApp } from '../../support/render-app.js';
import { disposeFarmUploads } from '../../../src/modules/farms/gallery-uploads.js';

// O resumo no topo da ficha: a capa grande ao lado de preço, área, município e corretor, e a capa que abre o
// visualizador da galeria dela. A API falsa responde a ficha, as galerias e as fotos; o resto é produção.

const FARM = '/e/grand-vista/farms/f1';
const json = (body: unknown) => () =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

const photoOf = (n: number, caption: string | null = null) => ({
  id: `p${n}`,
  galleryId: 'g1',
  uploadId: `u${n}`,
  filename: `IMG_${n}.jpg`,
  caption,
  thumbUrl: `https://silo.exemplo/u${n}/thumb`,
  displayUrl: `https://silo.exemplo/u${n}/display`,
});
const PHOTOS = [photoOf(1), photoOf(2, 'Pivô central'), photoOf(3)];
const coverOf = (photo: ReturnType<typeof photoOf>) => ({
  photoId: photo.id,
  galleryId: photo.galleryId,
  caption: photo.caption,
  thumbUrl: photo.thumbUrl,
  displayUrl: photo.displayUrl,
});

function open({
  cover = null as ReturnType<typeof coverOf> | null,
  photoCount = cover ? PHOTOS.length : 0,
  permissions = ['fazendas.ver'],
}: { cover?: ReturnType<typeof coverOf> | null; photoCount?: number; permissions?: string[] } = {}) {
  stubFakeApi({
    session: session(),
    permissions: permissions as never,
    dataScopes: { fazendas: 'all' },
    records: {
      [FARM]: farmDetail([], { cover, photoCount, pricingMode: 'brl', askingPrice: '42000000.00' }),
      [`${FARM}/history`]: { entries: [] },
      [`${FARM}/documents`]: { items: [], truncated: false },
      '/e/grand-vista/settings/vocabularies/document-categories/options?limit=100': { items: [] },
      [`${FARM}/galleries`]: json({ items: cover ? [{ id: 'g1', name: 'Sede', photoCount, preview: null }] : [] }),
      [`${FARM}/galleries/g1/photos`]: json({ items: PHOTOS }),
    },
  });
  const app = renderApp(FARM);
  return { ...app, search: () => app.router.state.location.search };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  cleanup();
  disposeFarmUploads('grand-vista', 'f1');
});

const summary = () => screen.findByRole('region', { name: 'Resumo da fazenda' });

describe('resumo no topo da ficha', () => {
  it('mostra preço e área em destaque, município e corretor, antes de Dados', async () => {
    open();
    const region = await summary();
    const values = within(region)
      .getAllByRole('definition')
      .map((value) => value.textContent);
    expect(values[0]).toBe('R$ 42.000.000,00');
    expect(values.slice(2)).toEqual(['Rio Verde — GO', 'Marina Duarte']);
    expect(within(region).getByText('R$ 42.000.000,00')).toHaveClass('text-lg');
    expect(within(region).getByText('Rio Verde — GO')).not.toHaveClass('text-lg');
    // O resumo vem antes da seção Dados.
    const data = screen.getByRole('heading', { name: 'Dados' });
    expect(region.compareDocumentPosition(data) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('sem foto não reserva moldura; quem edita ganha o atalho para as Galerias, quem só lê não', async () => {
    open({ permissions: ['fazendas.ver', 'fazendas.editar'] });
    const region = await summary();
    expect(within(region).queryByRole('img')).not.toBeInTheDocument();
    expect(within(region).getByRole('button', { name: 'Ir para Galerias' })).toBeInTheDocument();
    cleanup();

    open();
    expect(within(await summary()).queryByRole('button', { name: 'Ir para Galerias' })).not.toBeInTheDocument();
  });

  it('a capa aparece grande, na display, com a legenda como texto alternativo', async () => {
    open({ cover: coverOf(PHOTOS[1]!) });
    const region = await summary();
    const image = within(region).getByRole('img', { name: 'Pivô central' });
    expect(image).toHaveAttribute('src', 'https://silo.exemplo/u2/display');
    expect(within(region).getByRole('button', { name: 'Ver as 3 fotos' })).toBeInTheDocument();
  });

  it('sem legenda, o texto alternativo diz de quem é a capa, sem supor o gênero do nome; com uma foto só, sem "Ver as fotos"', async () => {
    open({ cover: coverOf(PHOTOS[0]!), photoCount: 1 });
    const region = await summary();
    expect(within(region).getByRole('img', { name: 'Foto de capa: Fazenda Boa Vista' })).toBeInTheDocument();
    expect(within(region).queryByRole('button', { name: /^Ver as/ })).not.toBeInTheDocument();
  });

  it('"Ver as 3 fotos" leva à seção Galerias e põe o foco no título dela', async () => {
    open({ cover: coverOf(PHOTOS[1]!) });
    const user = userEvent.setup();
    await user.click(within(await summary()).getByRole('button', { name: 'Ver as 3 fotos' }));
    expect(screen.getByRole('heading', { name: /^Galerias/ })).toHaveFocus();
  });

  it('clicar na capa abre o visualizador nela; Fechar volta à ficha como estava e devolve o foco à capa', async () => {
    const { search } = open({ cover: coverOf(PHOTOS[1]!) });
    const user = userEvent.setup();

    const trigger = within(await summary()).getByRole('button', { name: 'Abrir a foto de capa: Pivô central' });
    await user.click(trigger);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveAccessibleName('Pivô central');
    expect(within(dialog).getByText('2 de 3')).toBeInTheDocument();
    expect(search()).toContain('gallery=g1');
    expect(search()).toContain('media=p2');

    await user.click(within(dialog).getByRole('button', { name: 'Fechar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(search()).toBe('');
    await waitFor(() => expect(trigger).toHaveFocus());
  });
});
