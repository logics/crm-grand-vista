// @vitest-environment jsdom
import '../../support/dom.js';
import type { PermissionCode } from '@crm/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { session, stubFakeApi } from '../../support/fake-api.js';
import { farmDetail } from '../../support/farm-fixture.js';
import { renderApp } from '../../support/render-app.js';

const TAKEN = 'Já existe uma galeria com este nome nesta fazenda.';
const GALLERIES = '/e/grand-vista/farms/f1/galleries';
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

interface Gallery {
  id: string;
  name: string;
  photoCount: number;
  preview: null;
}
const gallery = (id: string, name: string): Gallery => ({ id, name, photoCount: 0, preview: null });

/** Um servidor de galerias em memória: a API falsa atende o GET e este wrapper, as escritas. */
function open(
  initial: Gallery[],
  permissions: PermissionCode[] = ['fazendas.ver', 'fazendas.editar'],
  path = '/e/grand-vista/farms/f1',
) {
  const items = [...initial];
  const writes: { method: string; path: string; body: unknown }[] = [];
  const api = stubFakeApi({
    session: session(),
    permissions,
    dataScopes: { fazendas: 'all' },
    records: {
      '/e/grand-vista/farms/f1': farmDetail(),
      '/e/grand-vista/farms/f1/history': { entries: [] },
      '/e/grand-vista/farms/f1/documents': { items: [], truncated: false },
      '/e/grand-vista/settings/vocabularies/document-categories/options?limit=100': { items: [] },
      [GALLERIES]: () => json({ items }),
    },
  });
  const real = globalThis.fetch;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : null;
      const url = new URL(request?.url ?? String(input));
      const method = request?.method ?? init?.method ?? 'GET';
      if (method === 'GET' || !url.pathname.startsWith(GALLERIES)) return real(input, init);
      const raw = request ? await request.clone().text() : String(init?.body ?? '');
      const body = raw ? (JSON.parse(raw) as { name?: string; ids?: string[] }) : undefined;
      writes.push({ method, path: url.pathname, body });
      const id = url.pathname.split('/').at(-1)!;
      if (method === 'POST') {
        if (items.some((item) => item.name.toLowerCase() === body?.name?.toLowerCase())) {
          return json({ error: { code: 'conflict', message: TAKEN } }, 409);
        }
        const created = gallery(`g${items.length + 10}`, body!.name!);
        items.push(created);
        return json(created, 201);
      }
      if (method === 'PATCH') {
        const target = items.find((item) => item.id === id)!;
        if (items.some((item) => item.id !== id && item.name.toLowerCase() === body?.name?.toLowerCase())) {
          return json({ error: { code: 'conflict', message: TAKEN } }, 409);
        }
        target.name = body!.name!;
        return json(target);
      }
      if (method === 'PUT') {
        const ordered = body!.ids!.map((wanted) => items.find((item) => item.id === wanted)!);
        items.splice(0, items.length, ...ordered);
        return new Response(null, { status: 204 });
      }
      items.splice(
        items.findIndex((item) => item.id === id),
        1,
      );
      return new Response(null, { status: 204 });
    }),
  );
  renderApp(path);
  return { api, writes, items };
}

afterEach(() => vi.unstubAllGlobals());

const names = () =>
  within(screen.getByRole('list', { name: 'Galerias da fazenda' }))
    .getAllByRole('listitem')
    .map((item) => item.textContent ?? '');

describe('seção "Galerias" da ficha da fazenda', () => {
  it('índice em cartões: nome e contagem, título com a contagem de fotos e a seção antes de "Documentos"', async () => {
    open([gallery('g1', 'Sede'), gallery('g2', 'Lavoura')]);

    expect(await screen.findByRole('heading', { name: 'Galerias · 0' })).toBeInTheDocument();
    const list = await screen.findByRole('list', { name: 'Galerias da fazenda' });
    const cards = within(list).getAllByRole('listitem');
    expect(cards).toHaveLength(2);
    expect(within(cards[0]!).getByText('Sede', { selector: 'span.font-semibold' })).toBeInTheDocument();
    expect(cards[0]).toHaveTextContent('· 0');
    const headings = screen.getAllByRole('heading').map((heading) => heading.textContent);
    expect(headings.indexOf('Galerias · 0')).toBeGreaterThanOrEqual(0);
    expect(headings.indexOf('Galerias · 0')).toBeLessThan(headings.findIndex((text) => text?.startsWith('Documentos')));
  });

  it('reordena pelo teclado e grava a lista completa de ids no PUT', async () => {
    const { writes } = open([gallery('g1', 'Sede'), gallery('g2', 'Lavoura'), gallery('g3', 'Represa')]);
    const user = userEvent.setup();

    (await screen.findByRole('button', { name: 'Mover Represa' })).focus();
    await user.keyboard(' ');
    await user.keyboard('{ArrowUp}{ArrowUp}');
    await user.keyboard(' ');

    await waitFor(() => expect(writes.map(({ method }) => method)).toEqual(['PUT']));
    expect(writes[0]).toMatchObject({ path: `${GALLERIES}/order`, body: { ids: ['g3', 'g1', 'g2'] } });
    await waitFor(() => expect(names()[0]).toContain('Represa'));
  });

  it('cria: "Nova galeria" abre o campo, o 409 aparece no campo e o nome corrigido entra na lista', async () => {
    const { writes } = open([gallery('g1', 'Sede')]);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Nova galeria' }));
    await user.type(screen.getByRole('textbox', { name: 'Nome da galeria' }), 'sede');
    await user.click(screen.getByRole('button', { name: 'Criar galeria' }));

    expect(await screen.findByText(TAKEN)).toBeInTheDocument();
    const rejected = screen.getByRole('textbox', { name: 'Nome da galeria' });
    expect(rejected).toHaveValue('sede');
    expect(rejected).toHaveAttribute('aria-invalid', 'true');
    expect(rejected).toHaveAccessibleDescription(TAKEN);

    await user.clear(screen.getByRole('textbox', { name: 'Nome da galeria' }));
    await user.type(screen.getByRole('textbox', { name: 'Nome da galeria' }), 'Curral');
    await user.click(screen.getByRole('button', { name: 'Criar galeria' }));

    await waitFor(() => expect(names().join('|')).toContain('Curral'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Nova galeria' })).toHaveFocus());
    expect(writes.map(({ method, body }) => [method, body])).toEqual([
      ['POST', { name: 'sede' }],
      ['POST', { name: 'Curral' }],
    ]);
  });

  it('renomeia pelo menu "⋯": o 409 fica no campo; o nome novo troca o cartão', async () => {
    const { writes } = open([gallery('g1', 'Sede'), gallery('g2', 'Lavoura')]);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Ações de Lavoura' }));
    await user.click(await screen.findByRole('button', { name: 'Renomear' }));
    const field = screen.getByRole('textbox', { name: 'Nome da galeria' });
    expect(field).toHaveValue('Lavoura');
    await user.clear(field);
    await user.type(field, 'SEDE');
    await user.click(screen.getByRole('button', { name: 'Salvar' }));
    expect(await screen.findByText(TAKEN)).toBeInTheDocument();
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveAccessibleDescription(TAKEN);

    await user.clear(field);
    await user.type(field, 'Plantio');
    await user.click(screen.getByRole('button', { name: 'Salvar' }));

    await waitFor(() => expect(names().join('|')).toContain('Plantio'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Ações de Plantio' })).toHaveFocus());
    expect(writes.at(-1)).toMatchObject({ method: 'PATCH', path: `${GALLERIES}/g2`, body: { name: 'Plantio' } });
  });

  it('apaga pelo menu "⋯" só depois de confirmar no diálogo', async () => {
    const { writes } = open([gallery('g1', 'Sede'), gallery('g2', 'Lavoura')]);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Ações de Sede' }));
    await user.click(await screen.findByRole('button', { name: 'Apagar galeria' }));
    expect(await screen.findByRole('dialog', { name: 'Apagar a galeria Sede?' })).toBeInTheDocument();
    expect(writes).toEqual([]);
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Apagar galeria' }));

    await waitFor(() => expect(names()).toHaveLength(1));
    expect(names()[0]).toContain('Lavoura');
    expect(writes).toEqual([{ method: 'DELETE', path: `${GALLERIES}/g1`, body: undefined }]);
  });

  it('sem fazendas.editar: lista, mas sem "Nova galeria", menu "⋯" nem reordenação', async () => {
    open([gallery('g1', 'Sede'), gallery('g2', 'Lavoura')], ['fazendas.ver']);

    await screen.findByRole('list', { name: 'Galerias da fazenda' });
    expect(screen.queryByRole('button', { name: 'Nova galeria' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Ações de/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Mover / })).not.toBeInTheDocument();
  });

  it('vazio: com editar convida a criar a primeira; sem editar diz "Nenhuma foto cadastrada."', async () => {
    open([]);
    expect(await screen.findByText(/Nenhuma galeria ainda/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Nova galeria' })).toBeInTheDocument();
  });

  it('vazio sem fazendas.editar', async () => {
    open([], ['fazendas.ver']);
    expect(await screen.findByText('Nenhuma foto cadastrada.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Nova galeria' })).not.toBeInTheDocument();
  });

  it('não aparece em "nova fazenda"', async () => {
    open([gallery('g1', 'Sede')], ['fazendas.ver', 'fazendas.criar', 'fazendas.editar'], '/e/grand-vista/farms/new');
    await screen.findByRole('heading', { name: /Cadastrar fazenda|Nova fazenda/ });
    expect(screen.queryByRole('heading', { name: /^Galerias/ })).not.toBeInTheDocument();
  });
});
