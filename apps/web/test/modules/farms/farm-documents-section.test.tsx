// @vitest-environment jsdom
import '../../support/dom.js';
import type { PermissionCode } from '@crm/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { session, stubFakeApi } from '../../support/fake-api.js';
import { farmDetail } from '../../support/farm-fixture.js';
import { renderApp } from '../../support/render-app.js';

const MATRICULAS = '0197c000-0000-7000-8000-0000000000d1';
const MAPAS = '0197c000-0000-7000-8000-0000000000d2';
const categories = {
  items: [
    { id: MATRICULAS, name: 'Matrículas', active: true },
    { id: MAPAS, name: 'Mapas', active: true },
  ],
};

const document = (overrides: Record<string, unknown> = {}) => ({
  id: 'd1',
  uploadId: 'u1',
  category: { id: MATRICULAS, name: 'Matrículas', active: true },
  filename: 'Matrícula 123.pdf',
  contentType: 'application/pdf',
  sizeBytes: 2048,
  notes: null,
  uploadedAt: '2026-07-24T14:30:00.000Z',
  ...overrides,
});

function open(documents: unknown, permissions: PermissionCode[] = ['fazendas.ver', 'fazendas.editar'], extra = {}) {
  return {
    api: stubFakeApi({
      session: session(),
      permissions,
      dataScopes: { fazendas: 'all' },
      records: {
        '/e/grand-vista/farms/f1': farmDetail(),
        '/e/grand-vista/farms/f1/history': { entries: [] },
        '/e/grand-vista/farms/f1/documents': documents,
        '/e/grand-vista/farms/f1/galleries': { items: [] },
        '/e/grand-vista/settings/vocabularies/document-categories/options?limit=100': categories,
        ...extra,
      },
    }),
    page: renderApp('/e/grand-vista/farms/f1'),
  };
}

afterEach(() => vi.unstubAllGlobals());

/** O toque: `(pointer: coarse)` casa, e o PDF segue para a aba nova (o modal não o mostra). */
const stubCoarsePointer = () =>
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('pointer: coarse'),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));

/** A aba que `window.open` devolve: só o que a seção toca (`opener`, `location.href`, `close`). */
function fakeTab() {
  const tab: Window = Object.create(window);
  const state = { opener: 'janela-pai', location: { href: '' }, close: vi.fn() };
  Object.defineProperties(tab, {
    opener: { get: () => state.opener, set: (value) => void (state.opener = value) },
    location: { value: state.location },
    close: { value: state.close },
  });
  return { tab, state };
}

describe('seção "Documentos" da ficha da fazenda', () => {
  it('estado vazio: contagem 0 no título, um vazio só (sem busca nem categorias) e "Adicionar documentos" para quem edita', async () => {
    open({ items: [], truncated: false });

    expect(await screen.findByRole('heading', { name: 'Documentos · 0' })).toBeInTheDocument();
    expect(await screen.findByText('Nenhum documento')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Matrículas' })).not.toBeInTheDocument();
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Adicionar documentos' })).toBeInTheDocument();
  });

  it('sem fazendas.editar: lista e baixa, mas não há "Adicionar", editar nem remover', async () => {
    open({ items: [document()], truncated: false }, ['fazendas.ver']);

    const row = await screen.findByRole('listitem', { name: 'Matrícula 123.pdf' });
    expect(screen.getByRole('heading', { name: 'Documentos · 1' })).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Baixar Matrícula 123.pdf' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Adicionar/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Editar|Remover/ })).not.toBeInTheDocument();
  });

  it('o aviso de teto aparece com truncated', async () => {
    open({ items: [document()], truncated: true });

    expect(await screen.findByText('Mostrando os primeiros 1.000 documentos.')).toBeInTheDocument();
  });

  it('arquivo com extensão fora da tabela é recusado antes de qualquer pedido de envio', async () => {
    const { api } = open({ items: [], truncated: false });
    const user = userEvent.setup({ applyAccept: false });

    const input = await screen.findByLabelText('Selecionar documentos');
    await user.upload(input, new File(['x'], 'programa.exe', { type: 'application/x-msdownload' }));

    expect(await screen.findByText(/programa\.exe/)).toBeInTheDocument();
    expect(screen.getByText(/não é de um tipo aceito aqui/)).toBeInTheDocument();
    await user.upload(input, new File(['x'], 'semextensao', { type: '' }));
    expect(await screen.findByText(/semextensao/)).toBeInTheDocument();
    expect(api.requests.filter(({ method }) => method === 'POST')).toEqual([]);
  });

  it('o tipo do envio sai da extensão, não do file.type: .kml vazio vai como KML', async () => {
    const { api } = open({ items: [], truncated: false });
    const real = globalThis.fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = input instanceof Request ? input : null;
        const url = new URL(request?.url ?? String(input));
        if ((request?.method ?? init?.method) === 'POST' && url.pathname === '/e/grand-vista/uploads') {
          posted.push(JSON.parse(await (request ? request.clone().text() : String(init?.body))));
          return new Response(JSON.stringify({ error: { code: 'x', message: 'Armazenamento indisponível.' } }), {
            status: 503,
            headers: { 'content-type': 'application/json' },
          });
        }
        return real(input, init);
      }),
    );
    const posted: { purpose: string; variants: { name: string; contentType: string; size: number }[] }[] = [];
    const user = userEvent.setup();

    await user.upload(await screen.findByLabelText('Selecionar documentos'), new File(['<kml/>'], 'Perímetro.KML', { type: '' }));
    await user.click(within(screen.getByRole('dialog', { name: 'Em qual categoria?' })).getByRole('button', { name: 'Mapas' }));

    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toEqual({
      purpose: 'farm_document',
      variants: [{ name: 'original', contentType: 'application/vnd.google-earth.kml+xml', size: 6 }],
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('Armazenamento indisponível.');
    // o pedido de envio falhou: nada foi anexado
    expect(api.requests.filter(({ method }) => method === 'POST')).toEqual([]);
  });

  it('"Baixar" pede a URL com attachment só no clique e baixa por ela', async () => {
    const { api } = open(
      { items: [document({ filename: 'Foto.heic', contentType: 'image/heic' })], truncated: false },
      undefined,
      {
        '/e/grand-vista/uploads/u1/url?disposition=attachment': {
          url: 'https://r2.test/arquivo?assinatura=1',
          expiresAt: '2026-07-25T00:00:00.000Z',
        },
      },
    );
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const user = userEvent.setup();

    const row = await screen.findByRole('listitem', { name: 'Foto.heic' });
    expect(api.requests.some(({ path }) => path.includes('/uploads/'))).toBe(false);
    expect(within(row).queryByRole('button', { name: /Abrir/ })).not.toBeInTheDocument();
    await user.click(within(row).getByRole('button', { name: 'Baixar Foto.heic' }));

    await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
    const call = api.requests.find(({ path }) => path === '/e/grand-vista/uploads/u1/url');
    expect(call?.search).toBe('?disposition=attachment');
    click.mockRestore();
  });

  /** Intercepta o PATCH do documento; o resto segue pela API falsa. */
  function stubPatch(status: number, body: unknown) {
    const patched: { path: string; json: unknown }[] = [];
    const real = globalThis.fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = input instanceof Request ? input : null;
        const url = new URL(request?.url ?? String(input));
        if ((request?.method ?? init?.method) === 'PATCH' && url.pathname.includes('/documents/')) {
          patched.push({ path: url.pathname, json: JSON.parse(await (request ? request.clone().text() : String(init?.body))) });
          return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
        }
        return real(input, init);
      }),
    );
    return patched;
  }

  it('PDF tem "Abrir" e "Baixar"; HEIC só "Baixar"', async () => {
    open({
      items: [
        document(),
        document({ id: 'd2', uploadId: 'u2', filename: 'Foto.heic', contentType: 'image/heic' }),
        document({ id: 'd3', uploadId: 'u3', filename: 'Imagem.png', contentType: 'image/png' }),
      ],
      truncated: false,
    });

    const pdf = await screen.findByRole('listitem', { name: 'Matrícula 123.pdf' });
    expect(within(pdf).getByRole('button', { name: 'Abrir Matrícula 123.pdf' })).toBeInTheDocument();
    expect(within(pdf).getByRole('button', { name: 'Baixar Matrícula 123.pdf' })).toBeInTheDocument();
    const png = screen.getByRole('listitem', { name: 'Imagem.png' });
    expect(within(png).getByRole('button', { name: 'Abrir Imagem.png' })).toBeInTheDocument();
    const heic = screen.getByRole('listitem', { name: 'Foto.heic' });
    expect(within(heic).queryByRole('button', { name: /^Abrir/ })).not.toBeInTheDocument();
    expect(within(heic).getByRole('button', { name: 'Baixar Foto.heic' })).toBeInTheDocument();
  });

  it('no toque, "Abrir" de PDF pede a URL com inline só no clique e a abre em aba nova', async () => {
    stubCoarsePointer();
    const { api } = open({ items: [document()], truncated: false }, undefined, {
      '/e/grand-vista/uploads/u1/url?disposition=inline': {
        url: 'https://r2.test/laudo.pdf?assinatura=1',
        expiresAt: '2026-07-25T00:00:00.000Z',
      },
    });
    const { tab, state } = fakeTab();
    const openWindow = vi.spyOn(window, 'open').mockReturnValue(tab);
    const user = userEvent.setup();

    const row = await screen.findByRole('listitem', { name: 'Matrícula 123.pdf' });
    expect(api.requests.some(({ path }) => path.includes('/uploads/'))).toBe(false);
    await user.click(within(row).getByRole('button', { name: 'Abrir Matrícula 123.pdf' }));

    await waitFor(() => expect(state.location.href).toBe('https://r2.test/laudo.pdf?assinatura=1'));
    expect(openWindow).toHaveBeenCalledWith('', '_blank');
    expect(state.opener).toBeNull();
    expect(state.close).not.toHaveBeenCalled();
    expect(api.requests.find(({ path }) => path === '/e/grand-vista/uploads/u1/url')?.search).toBe('?disposition=inline');
    openWindow.mockRestore();
  });

  it('no toque, "Abrir" de PDF que falha fecha a aba em branco e avisa', async () => {
    stubCoarsePointer();
    open({ items: [document()], truncated: false }, undefined, {
      '/e/grand-vista/uploads/u1/url?disposition=inline': () => new Response(null, { status: 500 }),
    });
    const { tab, state } = fakeTab();
    const openWindow = vi.spyOn(window, 'open').mockReturnValue(tab);

    await userEvent.click(await screen.findByRole('button', { name: 'Abrir Matrícula 123.pdf' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/abrir o arquivo/);
    expect(state.close).toHaveBeenCalled();
    expect(state.location.href).toBe('');
    openWindow.mockRestore();
  });

  it('com fazendas.editar, "Remover" confirma, chama o DELETE da fazenda e o documento some da lista', async () => {
    const items = [document(), document({ id: 'd2', uploadId: 'u2', filename: 'Mapa.pdf' })];
    open(undefined, undefined, {
      '/e/grand-vista/farms/f1/documents': () =>
        new Response(JSON.stringify({ items, truncated: false }), { headers: { 'content-type': 'application/json' } }),
    });
    const real = globalThis.fetch;
    const deleted: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = input instanceof Request ? input : null;
        const url = new URL(request?.url ?? String(input));
        if ((request?.method ?? init?.method) === 'DELETE') {
          deleted.push(url.pathname);
          items.splice(0, 1);
          return new Response(null, { status: 204 });
        }
        return real(input, init);
      }),
    );
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Remover Matrícula 123.pdf' }));
    expect(deleted).toEqual([]);
    await user.click(await screen.findByRole('button', { name: 'Remover' }));

    await waitFor(() => expect(screen.queryByRole('listitem', { name: 'Matrícula 123.pdf' })).not.toBeInTheDocument());
    expect(deleted).toEqual(['/e/grand-vista/farms/f1/documents/d1']);
    expect(screen.getByRole('listitem', { name: 'Mapa.pdf' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Documentos · 1' })).toBeInTheDocument();
  });

  it('a recusa da API ao remover aparece no alerta da seção e a lista é recarregada', async () => {
    const items = [document()];
    open(undefined, undefined, {
      '/e/grand-vista/farms/f1/documents': () =>
        new Response(JSON.stringify({ items, truncated: false }), { headers: { 'content-type': 'application/json' } }),
    });
    const real = globalThis.fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = input instanceof Request ? input : null;
        if ((request?.method ?? init?.method) === 'DELETE') {
          items.length = 0;
          return new Response(JSON.stringify({ error: { code: 'not_found', message: 'Fazenda não encontrada.' } }), {
            status: 404,
            headers: { 'content-type': 'application/json' },
          });
        }
        return real(input, init);
      }),
    );
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Remover Matrícula 123.pdf' }));
    await user.click(await screen.findByRole('button', { name: 'Remover' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Fazenda não encontrada.');
    await waitFor(() => expect(screen.queryByRole('listitem', { name: 'Matrícula 123.pdf' })).not.toBeInTheDocument());
  });

  it('editar manda ao PATCH só o que mudou: o nome completo e a categoria', async () => {
    open({ items: [document()], truncated: false });
    const patched = stubPatch(
      200,
      document({ filename: 'Matrícula nº 4.512.pdf', category: { id: MAPAS, name: 'Mapas', active: true } }),
    );
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Editar Matrícula 123.pdf' }));
    const dialog = screen.getByRole('dialog', { name: 'Editar documento' });
    const name = within(dialog).getByRole('textbox', { name: 'Nome' });
    expect(name).toHaveValue('Matrícula 123');
    await user.clear(name);
    await user.type(name, 'Matrícula nº 4.512');
    await user.click(within(dialog).getByRole('combobox', { name: 'Categoria' }));
    await user.click(await screen.findByRole('option', { name: 'Mapas' }));
    await user.click(within(dialog).getByRole('button', { name: 'Salvar' }));

    await waitFor(() => expect(patched).toHaveLength(1));
    expect(patched[0]).toEqual({
      path: '/e/grand-vista/farms/f1/documents/d1',
      json: { filename: 'Matrícula nº 4.512.pdf', categoryId: MAPAS },
    });
  });

  it('salvar sem mudar nada não chama a API; a recusa da API aparece no alerta da seção', async () => {
    open({ items: [document()], truncated: false });
    const patched = stubPatch(400, { error: { code: 'validation_error', message: 'A extensão do arquivo não pode mudar.' } });
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Editar Matrícula 123.pdf' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Salvar' }));
    expect(patched).toEqual([]);

    await user.click(await screen.findByRole('button', { name: 'Editar Matrícula 123.pdf' }));
    await user.type(within(screen.getByRole('dialog')).getByRole('textbox', { name: 'Nota' }), 'Registro');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Salvar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('A extensão do arquivo não pode mudar.');
    expect(patched).toEqual([{ path: '/e/grand-vista/farms/f1/documents/d1', json: { notes: 'Registro' } }]);
  });

  it('documento em categoria inativa aparece no grupo dela, sem "Adicionar", e a edição mantém a categoria', async () => {
    const old = document({ category: { id: 'antiga', name: 'Cartório antigo', active: false } });
    open({ items: [old], truncated: false });
    const patched = stubPatch(200, old);
    const user = userEvent.setup();

    const region = await screen.findByRole('region', { name: 'Cartório antigo' });
    expect(within(region).queryByRole('button', { name: /Adicionar/ })).not.toBeInTheDocument();
    await user.click(within(region).getByRole('button', { name: 'Editar Matrícula 123.pdf' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('combobox', { name: 'Categoria' }));
    expect((await screen.findAllByRole('option')).map((option) => option.textContent)).toEqual([
      'Matrículas',
      'Mapas',
      'Cartório antigo',
    ]);
    await user.keyboard('{Escape}');
    await user.type(within(screen.getByRole('dialog')).getByRole('textbox', { name: 'Nota' }), 'ok');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(patched).toHaveLength(1));
    expect(patched[0]!.json).toEqual({ notes: 'ok' });
  });

  it('não aparece no formulário de nova fazenda', async () => {
    stubFakeApi({ session: session(), permissions: ['fazendas.ver', 'fazendas.criar'], dataScopes: { fazendas: 'all' } });
    renderApp('/e/grand-vista/farms/new');

    await screen.findByRole('heading', { name: /Nova fazenda|Cadastrar fazenda/ });
    expect(screen.queryByText(/Documentos/)).not.toBeInTheDocument();
  });
});
