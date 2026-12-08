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
        '/e/grand-vista/settings/vocabularies/document-categories/options?limit=100': categories,
        ...extra,
      },
    }),
    page: renderApp('/e/grand-vista/farms/f1'),
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('seção "Documentos" da ficha da fazenda', () => {
  it('estado vazio: contagem 0 no título, um grupo por categoria ativa e "Adicionar" para quem edita', async () => {
    open({ items: [], truncated: false });

    expect(await screen.findByRole('heading', { name: 'Documentos · 0' })).toBeInTheDocument();
    expect(await screen.findByRole('region', { name: 'Matrículas' })).toHaveTextContent('Nenhum documento nesta categoria.');
    expect(screen.getByRole('region', { name: 'Mapas' })).toHaveTextContent('Nenhum documento nesta categoria.');
    expect(screen.getByRole('button', { name: 'Adicionar em Matrículas' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Adicionar em Mapas' })).toBeInTheDocument();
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

    const input = await screen.findByLabelText('Selecionar arquivos para Matrículas');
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

    await user.upload(
      await screen.findByLabelText('Selecionar arquivos para Mapas'),
      new File(['<kml/>'], 'Perímetro.KML', { type: '' }),
    );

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
