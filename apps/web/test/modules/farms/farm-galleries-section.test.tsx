// @vitest-environment jsdom
import '../../support/dom.js';
import type { PermissionCode } from '@crm/shared';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { session, stubFakeApi } from '../../support/fake-api.js';
import { farmDetail } from '../../support/farm-fixture.js';
import { renderApp } from '../../support/render-app.js';
import { disposeFarmUploads } from '../../../src/modules/farms/gallery-uploads.js';

// O teste roda sem `createImageBitmap` nem canvas, e o envio ao R2 tem teste próprio (`upload-file.test.ts`):
// aqui as duas costuras são trocadas, e o que se prova é o que a seção faz com elas.
const generatePhotoVariants = vi.hoisted(() => vi.fn());
const uploadFile = vi.hoisted(() => vi.fn());
vi.mock('../../../src/modules/farms/photo-variants.js', () => ({ generatePhotoVariants }));
vi.mock('../../../src/storage/upload-file.js', () => ({ uploadFile }));

/** Quando definida, o POST de anexar foto espera por ela: a gravação fica em voo o tempo que o teste quiser. */
let attachGate: Promise<void> | null = null;
/** Segura a leitura da lista de fotos: o que a tela mostra enquanto a releitura não chega. */
let photosGate: Promise<void> | null = null;
const photoWrites: { photoId: string; caption: string | null }[] = [];
const coverWrites: string[] = [];
/** Quando definida, o PATCH da legenda é recusado com esta mensagem. */
let captionRefusal: string | null = null;
/** As escritas de reordenar, mover e remover fotos, na ordem em que chegaram. */
const batchWrites: { kind: 'order' | 'move' | 'remove'; galleryId?: string; body: Record<string, unknown> }[] = [];
/** Quando definida, mover e remover são recusados (400) com esta mensagem. */
let batchRefusal: string | null = null;

const TAKEN = 'Já existe uma galeria com este nome nesta fazenda.';
const GALLERIES = '/e/grand-vista/farms/f1/galleries';
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

interface Gallery {
  id: string;
  name: string;
  photoCount: number;
  preview: { thumbUrl: string } | null;
}
const gallery = (id: string, name: string, photoCount = 0): Gallery => ({ id, name, photoCount, preview: null });

interface Photo {
  id: string;
  filename: string;
  caption: string | null;
  isCover: boolean;
  thumbUrl: string;
  displayUrl: string;
}
const photo = (id: string, filename: string, caption: string | null = null, isCover = false): Photo => ({
  id,
  filename,
  caption,
  isCover,
  thumbUrl: `https://silo.exemplo/${id}/thumb`,
  displayUrl: `https://silo.exemplo/${id}/display`,
});

/** Um servidor de galerias em memória: a API falsa atende o GET e este wrapper, as escritas. */
function open(
  initial: Gallery[],
  permissions: PermissionCode[] = ['fazendas.ver', 'fazendas.editar'],
  path = '/e/grand-vista/farms/f1',
  photosOf: Record<string, Photo[]> = {},
) {
  const items = [...initial];
  const attached: { galleryId: string; body: Record<string, unknown> }[] = [];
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
      const photosPath = url.pathname.match(/\/galleries\/([^/]+)\/photos$/);
      if (method === 'GET' && photosPath) {
        await photosGate;
        return json({ items: photosOf[photosPath[1]!] ?? [] });
      }
      const photoPatch = url.pathname.match(/\/farms\/f1\/photos\/([^/]+)$/);
      if (method === 'PATCH' && photoPatch) {
        const sent = JSON.parse(request ? await request.clone().text() : String(init?.body)) as { caption: string | null };
        photoWrites.push({ photoId: photoPatch[1]!, caption: sent.caption });
        if (captionRefusal) return json({ error: { code: 'validation', message: captionRefusal, field: 'caption' } }, 400);
        const target = Object.values(photosOf)
          .flat()
          .find((candidate) => candidate.id === photoPatch[1])!;
        target.caption = sent.caption;
        return json(target);
      }
      const batch = url.pathname.match(/\/farms\/f1\/photos\/(move|remove)$/);
      const order = url.pathname.match(/\/galleries\/([^/]+)\/photos\/order$/);
      if ((method === 'POST' && batch) || (method === 'PUT' && order)) {
        const sent = JSON.parse(request ? await request.clone().text() : String(init?.body)) as {
          ids: string[];
          galleryId?: string;
        };
        const kind = batch ? (batch[1] as 'move' | 'remove') : 'order';
        batchWrites.push({ kind, ...(order ? { galleryId: order[1]! } : {}), body: sent });
        if (batchRefusal && kind !== 'order') {
          return json({ error: { code: 'validation', message: batchRefusal, field: 'galleryId' } }, 400);
        }
        const everyPhoto = Object.entries(photosOf);
        if (kind === 'order') {
          const list = photosOf[order![1]!]!;
          photosOf[order![1]!] = sent.ids.map((id) => list.find((candidate) => candidate.id === id)!);
          return new Response(null, { status: 204 });
        }
        const found = everyPhoto.flatMap(([galleryId, list]) =>
          list.filter((candidate) => sent.ids.includes(candidate.id)).map((candidate) => ({ galleryId, candidate })),
        );
        for (const { galleryId, candidate } of found) {
          photosOf[galleryId] = photosOf[galleryId]!.filter((other) => other !== candidate);
          if (kind === 'move') (photosOf[sent.galleryId!] ??= []).push(candidate);
        }
        return kind === 'move' ? json({ moved: found.length }) : new Response(null, { status: 204 });
      }
      if (method === 'PUT' && url.pathname === '/e/grand-vista/farms/f1/cover') {
        const sent = JSON.parse(request ? await request.clone().text() : String(init?.body)) as { photoId: string };
        coverWrites.push(sent.photoId);
        for (const each of Object.values(photosOf).flat()) each.isCover = each.id === sent.photoId;
        return new Response(null, { status: 204 });
      }
      if (method === 'GET' || !url.pathname.startsWith(GALLERIES)) return real(input, init);
      const raw = request ? await request.clone().text() : String(init?.body ?? '');
      const body = raw ? (JSON.parse(raw) as { name?: string; ids?: string[] }) : undefined;
      writes.push({ method, path: url.pathname, body });
      if (method === 'POST' && url.pathname.endsWith('/photos')) {
        await attachGate;
        const galleryId = url.pathname.split('/').at(-2)!;
        attached.push({ galleryId, body: body as Record<string, unknown> });
        const created = photo(`p${attached.length}`, String((body as Record<string, unknown>).filename));
        (photosOf[galleryId] ??= []).push(created);
        return json(created, 201);
      }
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
  const { router } = renderApp(path);
  return { api, writes, items, attached, router };
}

beforeEach(() => {
  photoWrites.length = 0;
  coverWrites.length = 0;
  captionRefusal = null;
  batchWrites.length = 0;
  batchRefusal = null;
  let sent = 0;
  const variant = (type: string) => ({ blob: new Blob(['v'], { type }), type, width: 2, height: 2 });
  generatePhotoVariants
    .mockReset()
    .mockImplementation(async () => ({ display: variant('image/webp'), thumb: variant('image/webp') }));
  uploadFile.mockReset().mockImplementation(async () => ({ uploadId: `u${(sent += 1)}` }));
  // o jsdom não implementa URLs de objeto
  URL.createObjectURL = vi.fn(() => 'blob:previa');
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  vi.unstubAllGlobals();
  attachGate = null;
  photosGate = null;
  // a fila de envio mora fora da árvore: um teste não herda a do anterior
  disposeFarmUploads('grand-vista', 'f1');
});

const jpeg = (name: string) => new File(['x'], name, { type: 'image/jpeg' });
/**
 * Escolhe os arquivos e libera a leitura da prévia (o jsdom não dispara o `load` da imagem): um
 * observador dispara o `load` de cada prévia assim que ela entra na tela, sem esperar o prazo de 5 s.
 */
async function choose(_user: ReturnType<typeof userEvent.setup>, ...files: File[]) {
  // `applyAccept: false`: o filtro do `accept` do seletor é do navegador, e a recusa de HEIC é a da seção
  const user = userEvent.setup({ applyAccept: false });
  const release = () => document.querySelectorAll('img[data-preview]').forEach((preview) => fireEvent.load(preview));
  const observer = new MutationObserver(release);
  observer.observe(document.body, { childList: true, subtree: true });
  try {
    await user.upload(screen.getByLabelText('Selecionar arquivos', { selector: 'input' }), files);
    release();
  } finally {
    // as prévias seguintes (envios que ainda não começaram) continuam sendo liberadas por um instante
    setTimeout(() => observer.disconnect(), 1500);
  }
}

const names = (list = 'Galerias da fazenda') =>
  within(screen.getByRole('list', { name: list }))
    .getAllByRole('listitem')
    .map((item) => item.textContent ?? '');

describe('seção "Galerias" da ficha da fazenda', () => {
  it('índice em cartões: nome e contagem, título com galerias e fotos e a seção antes de "Documentos"', async () => {
    open([gallery('g1', 'Sede', 3), gallery('g2', 'Lavoura', 1)]);

    const title = 'Galerias · 2 · 4 fotos';
    expect(await screen.findByRole('heading', { name: title })).toBeInTheDocument();
    const list = await screen.findByRole('list', { name: 'Galerias da fazenda' });
    const cards = within(list).getAllByRole('listitem');
    expect(cards).toHaveLength(2);
    expect(within(cards[0]!).getByText('Sede', { selector: 'span.font-semibold' })).toBeInTheDocument();
    expect(cards[0]).toHaveTextContent('· 3');
    const headings = screen.getAllByRole('heading').map((heading) => heading.textContent);
    expect(headings.indexOf(title)).toBeGreaterThanOrEqual(0);
    expect(headings.indexOf(title)).toBeLessThan(headings.findIndex((text) => text?.startsWith('Documentos')));
  });

  it('título no singular e sem fotos', async () => {
    open([gallery('g1', 'Sede', 1), gallery('g2', 'Lavoura')]);
    expect(await screen.findByRole('heading', { name: 'Galerias · 2 · 1 foto' })).toBeInTheDocument();
  });

  it('o cartão mostra a prévia da galeria; sem prévia, o espaço em areia com o nome, nunca imagem inventada', async () => {
    open([{ ...gallery('g1', 'Sede', 1), preview: { thumbUrl: 'https://silo.exemplo/g1/preview' } }, gallery('g2', 'Lavoura')]);
    const list = await screen.findByRole('list', { name: 'Galerias da fazenda' });
    const [sede, lavoura] = within(list).getAllByRole('listitem');
    expect(sede!.querySelector('img')).toHaveAttribute('src', 'https://silo.exemplo/g1/preview');
    expect(lavoura!.querySelector('img')).toBeNull();
  });

  it('fora do modo "Organizar", os cartões não têm alça nem setas de mover', async () => {
    open([gallery('g1', 'Sede'), gallery('g2', 'Lavoura')]);
    await screen.findByRole('list', { name: 'Galerias da fazenda' });
    expect(screen.queryByRole('button', { name: /^Mover / })).not.toBeInTheDocument();
  });

  it('"Organizar" troca os cartões pela lista de ordem; "Concluir" volta aos cartões', async () => {
    open([gallery('g1', 'Sede'), gallery('g2', 'Lavoura')]);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Organizar' }));
    expect(screen.getByRole('list', { name: 'Ordem das galerias' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mover Sede' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Nova galeria' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Concluir' }));
    expect(screen.getByRole('list', { name: 'Galerias da fazenda' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Organizar' })).toHaveFocus();
  });

  it('com uma galeria no índice, não há "Organizar"', async () => {
    open([gallery('g1', 'Sede', 1)], undefined, '/e/grand-vista/farms/f1?view=index');
    await screen.findByRole('list', { name: 'Galerias da fazenda' });
    expect(screen.queryByRole('button', { name: 'Organizar' })).not.toBeInTheDocument();
  });

  it('reordena pelo teclado e grava a lista completa de ids no PUT', async () => {
    const { writes } = open([gallery('g1', 'Sede'), gallery('g2', 'Lavoura'), gallery('g3', 'Represa')]);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Organizar' }));
    (await screen.findByRole('button', { name: 'Mover Represa' })).focus();
    await user.keyboard(' ');
    await user.keyboard('{ArrowUp}{ArrowUp}');
    await user.keyboard(' ');

    await waitFor(() => expect(writes.map(({ method }) => method)).toEqual(['PUT']));
    expect(writes[0]).toMatchObject({ path: `${GALLERIES}/order`, body: { ids: ['g3', 'g1', 'g2'] } });
    await waitFor(() => expect(names('Ordem das galerias')[0]).toContain('Represa'));
  });

  it('cria: "Nova galeria" abre o campo, o 409 aparece no campo e o nome corrigido abre a galeria nova', async () => {
    const { writes, router } = open([gallery('g1', 'Sede'), gallery('g2', 'Lavoura')]);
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

    // a galeria criada abre no lugar, pronta para receber as fotos
    expect(await screen.findByRole('heading', { name: /^Curral/ })).toBeInTheDocument();
    expect(router.state.location.search).toBe('?gallery=g12');
    expect(screen.getByRole('button', { name: 'Adicionar fotos' })).toBeInTheDocument();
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
    expect(
      within(screen.getByRole('dialog')).getByText('A galeria será apagada, sem possibilidade de recuperação.'),
    ).toBeInTheDocument();
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Apagar galeria' }));

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Abrir Sede' })).not.toBeInTheDocument());
    expect(writes).toEqual([{ method: 'DELETE', path: `${GALLERIES}/g1`, body: undefined }]);
  });

  it('sem fazendas.editar: lista, mas sem "Nova galeria", "Organizar", menu "⋯" nem reordenação', async () => {
    open([gallery('g1', 'Sede'), gallery('g2', 'Lavoura')], ['fazendas.ver']);

    await screen.findByRole('list', { name: 'Galerias da fazenda' });
    expect(screen.queryByRole('button', { name: 'Nova galeria' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Organizar' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Ações de/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Mover / })).not.toBeInTheDocument();
  });

  it('o diálogo de apagar avisa quantas fotos saem junto, no singular e no plural', async () => {
    open([gallery('g1', 'Sede', 23), gallery('g2', 'Lavoura', 1)]);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Ações de Sede' }));
    await user.click(await screen.findByRole('button', { name: 'Apagar galeria' }));
    expect(
      within(await screen.findByRole('dialog')).getByText(
        'As 23 fotos desta galeria também serão apagadas, sem possibilidade de recuperação.',
      ),
    ).toBeInTheDocument();
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancelar' }));
    await user.click(await screen.findByRole('button', { name: 'Ações de Lavoura' }));
    await user.click(await screen.findByRole('button', { name: 'Apagar galeria' }));
    expect(
      within(await screen.findByRole('dialog')).getByText(
        'A foto desta galeria também será apagada, sem possibilidade de recuperação.',
      ),
    ).toBeInTheDocument();
  });

  it('com uma galeria só, o índice é pulado e a grade aparece direto, com as fotos da galeria', async () => {
    open([gallery('g1', 'Sede', 2)], undefined, undefined, { g1: [photo('p1', 'IMG_1.jpg'), photo('p2', 'IMG_2.jpg')] });

    const list = await screen.findByRole('list', { name: 'Mídia enviada' });
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((item) => item.getAttribute('aria-label')),
    ).toEqual(['Sede, foto 1', 'Sede, foto 2']);
    const thumb = within(list).getByRole('img', { name: 'Sede, foto 1' });
    expect(thumb).toHaveAttribute('src', 'https://silo.exemplo/p1/thumb');
    expect(thumb).toHaveAttribute('loading', 'lazy');
    expect(screen.queryByRole('list', { name: 'Galerias da fazenda' })).not.toBeInTheDocument();
  });

  it('a foto é chamada pela legenda ou pela galeria e a posição; embaixo da miniatura só a legenda, nunca o arquivo', async () => {
    open([gallery('g1', 'Sede', 3)], undefined, undefined, {
      g1: [photo('p1', 'IMG_1.jpg'), photo('p2', 'IMG_2.jpg'), photo('p3', 'IMG_3.jpg', 'Curral de manejo')],
    });

    const list = await screen.findByRole('list', { name: 'Mídia enviada' });
    expect(within(list).getByRole('img', { name: 'Sede, foto 1' })).toHaveAttribute('src', 'https://silo.exemplo/p1/thumb');
    expect(within(list).getByRole('img', { name: 'Sede, foto 2' })).toHaveAttribute('src', 'https://silo.exemplo/p2/thumb');
    expect(within(list).getByRole('img', { name: 'Curral de manejo' })).toHaveAttribute('src', 'https://silo.exemplo/p3/thumb');
    // O nome do arquivo não é rótulo: embaixo da miniatura vai só a legenda.
    expect(within(list).getByRole('listitem', { name: 'Sede, foto 2' })).not.toHaveTextContent('IMG_2.jpg');
    expect(within(list).getByRole('listitem', { name: 'Curral de manejo' })).toHaveTextContent('Curral de manejo');
    expect(screen.getByRole('button', { name: 'Ações de Curral de manejo' })).toBeInTheDocument();
  });

  it('com várias galerias abre a grade pelo cartão, com "← Todas as galerias" e ?gallery= na URL', async () => {
    const { router } = open([gallery('g1', 'Sede', 1), gallery('g2', 'Lavoura', 1)], undefined, undefined, {
      g2: [photo('p9', 'LAVOURA_9.jpg')],
    });
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Abrir Lavoura' }));
    expect(await screen.findByRole('img', { name: 'Lavoura, foto 1' })).toBeInTheDocument();
    expect(router.state.location.search).toBe('?gallery=g2');

    await user.click(screen.getByRole('button', { name: 'Todas as galerias' }));
    expect(await screen.findByRole('list', { name: 'Galerias da fazenda' })).toBeInTheDocument();
    expect(router.state.location.search).toBe('?view=index');
  });

  it('com uma galeria só, "← Todas as galerias" leva ao índice, que tem o cartão com o menu "⋯"; o cartão volta à grade', async () => {
    open([gallery('g1', 'Sede', 1)], undefined, undefined, { g1: [photo('p1', 'IMG_1.jpg')] });
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Todas as galerias' }));
    expect(await screen.findByRole('list', { name: 'Galerias da fazenda' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ações de Sede' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Abrir Sede' }));
    expect(await screen.findByRole('img', { name: 'Sede, foto 1' })).toBeInTheDocument();
  });

  it('vazio num gesto: o campo vem como "Geral", soltar as fotos cria a galeria e cada foto é gravada ao subir', async () => {
    const { writes, attached } = open([]);
    const user = userEvent.setup();

    const field = await screen.findByRole('textbox', { name: 'Nome da galeria' });
    expect(field).toHaveValue('Geral');
    expect(screen.queryByRole('button', { name: 'Nova galeria' })).not.toBeInTheDocument();
    await user.clear(field);
    await user.type(field, 'Sede');

    await choose(user, jpeg('IMG_1.jpg'), jpeg('IMG_2.jpg'));

    await waitFor(() => expect(attached).toHaveLength(2));
    expect(writes.filter(({ method, path }) => method === 'POST' && path === GALLERIES).map(({ body }) => body)).toEqual([
      { name: 'Sede' },
    ]);
    expect(attached.map(({ galleryId }) => galleryId)).toEqual(['g10', 'g10']);
    expect(attached.map(({ body }) => body.filename)).toEqual(['IMG_1.jpg', 'IMG_2.jpg']);
    expect(attached[0]!.body.uploadId).toMatch(/^u\d$/);
    // as três variantes, com o tipo do original saído da extensão
    const request = uploadFile.mock.calls[0]![1] as { purpose: string; variants: Record<string, Blob> };
    expect(request.purpose).toBe('farm_photo');
    expect(Object.keys(request.variants).sort()).toEqual(['display', 'original', 'thumb']);
    expect(request.variants.original!.type).toBe('image/jpeg');
    // a mesma grade segue depois da criação, já com a galeria na lista
    expect(await screen.findByRole('heading', { name: /^Sede/ })).toBeInTheDocument();
  });

  it('a foto enviada na grade de uma galeria aberta pelo cartão entra nela', async () => {
    const { attached } = open([gallery('g1', 'Sede'), gallery('g2', 'Lavoura')]);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Abrir Sede' }));
    await choose(user, jpeg('IMG_7.jpg'));
    await waitFor(() => expect(attached).toHaveLength(1));
    expect(attached[0]!.galleryId).toBe('g1');
  });

  it('enquanto as fotos da galeria carregam, molduras no lugar do falso vazio', async () => {
    open([gallery('g1', 'Sede', 2), gallery('g2', 'Lavoura', 0)], undefined, undefined, {
      g1: [photo('p1', 'IMG_1.jpg'), photo('p2', 'IMG_2.jpg')],
    });
    let release!: () => void;
    photosGate = new Promise<void>((resolve) => (release = resolve));
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Abrir Sede' }));

    expect(await screen.findByRole('status', { name: 'Carregando mídia' })).toBeInTheDocument();
    expect(screen.queryByText('Arraste fotos para cá')).not.toBeInTheDocument();
    release();
    expect(await screen.findByRole('listitem', { name: 'Sede, foto 2' })).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Carregando mídia' })).not.toBeInTheDocument();
  });

  it('o teto de 300 fotos é anunciado antes do envio; perto dele, o cabeçalho diz quantas ainda cabem', async () => {
    const full = Array.from({ length: 295 }, (_, n) => photo(`p${n}`, `IMG_${n}.jpg`));
    open([gallery('g1', 'Sede', 0), gallery('g2', 'Lavoura', 295)], undefined, undefined, { g2: full });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Abrir Sede' }));
    expect(await screen.findByText(/até 300 arquivos/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Todas as galerias/ }));
    await user.click(await screen.findByRole('button', { name: 'Abrir Lavoura' }));
    expect(await screen.findByText('Cabem mais 5 arquivos')).toBeInTheDocument();
  });

  it('o ladrilho do envio só sai da fila quando a foto já está na grade: nada some e reaparece', async () => {
    const { attached } = open([gallery('g1', 'Sede', 1)], undefined, undefined, { g1: [photo('p0', 'IMG_0.jpg')] });
    const user = userEvent.setup();
    expect(await screen.findByRole('listitem', { name: 'Sede, foto 1' })).toBeInTheDocument();
    let release!: () => void;
    photosGate = new Promise<void>((resolve) => (release = resolve));

    await choose(user, jpeg('IMG_1.jpg'));
    await waitFor(() => expect(attached).toHaveLength(1));
    // gravada, mas a lista ainda não voltou: o ladrilho continua na fila
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(within(screen.getByRole('list', { name: 'Envios em andamento' })).getAllByRole('listitem')).toHaveLength(1);

    release();
    expect(await screen.findByRole('listitem', { name: 'Sede, foto 2' })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Envios em andamento' })).not.toBeInTheDocument());
  });

  it('vazio com ?view=index na URL (depois de apagar a última galeria): a grade não sai da tela no meio do lote', async () => {
    const { attached, router } = open([], undefined, '/e/grand-vista/farms/f1?view=index');
    const user = userEvent.setup();
    const field = await screen.findByRole('textbox', { name: 'Nome da galeria' });
    await user.clear(field);
    await user.type(field, 'Sede');

    await choose(user, jpeg('IMG_1.jpg'), jpeg('IMG_2.jpg'));

    await waitFor(() => expect(attached).toHaveLength(2), { timeout: 8000 });
    expect(await screen.findByRole('heading', { name: /^Sede/ })).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Galerias da fazenda' })).not.toBeInTheDocument();
    expect(router.state.location.search).toContain('gallery=');
  });

  it('HEIC é recusado antes do envio, com a mensagem própria, e o JPEG segue', async () => {
    const { attached } = open([gallery('g1', 'Sede')]);
    const user = userEvent.setup();
    await screen.findByRole('list', { name: 'Mídia enviada' }).catch(() => undefined);

    const heic = new File(['x'], 'IMG_9.HEIC', { type: 'image/heic' });
    await choose(user, heic, jpeg('IMG_9.jpg'));

    expect(await screen.findByText(/Fotos HEIC não são aceitas; exporte como JPEG\./)).toBeInTheDocument();
    await waitFor(() => expect(attached).toHaveLength(1));
    expect(attached[0]!.body.filename).toBe('IMG_9.jpg');
    expect(generatePhotoVariants).toHaveBeenCalledTimes(1);
  });

  it('a recusa do servidor ao gravar a foto (teto) aparece na seção', async () => {
    const { api } = open([gallery('g1', 'Sede')]);
    void api;
    const real = globalThis.fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = input instanceof Request ? input : null;
        const method = request?.method ?? init?.method ?? 'GET';
        if (method === 'POST' && (request?.url ?? String(input)).endsWith('/photos')) {
          return json({ error: { code: 'validation_error', message: 'Esta galeria chegou a 300 fotos.' } }, 400);
        }
        return real(input, init);
      }),
    );
    const user = userEvent.setup();
    await screen.findByRole('list', { name: 'Mídia enviada' }).catch(() => undefined);
    await choose(user, jpeg('IMG_301.jpg'));

    expect(await screen.findByText(/IMG_301\.jpg.*Esta galeria chegou a 300 fotos\./)).toBeInTheDocument();
  });

  it('miniatura que não carrega pede as URLs de novo uma vez só (URL vencida)', async () => {
    open([gallery('g1', 'Sede', 1)], undefined, undefined, { g1: [photo('p1', 'IMG_1.jpg')] });
    const photoReads = () =>
      vi
        .mocked(globalThis.fetch)
        .mock.calls.filter(([input]) => String(input instanceof Request ? input.url : input).endsWith('/g1/photos'));
    const thumb = await screen.findByRole('img', { name: 'Sede, foto 1' });
    const before = photoReads().length;

    fireEvent.error(thumb);
    await waitFor(() => expect(photoReads().length).toBe(before + 1));
    fireEvent.error(await screen.findByRole('img', { name: 'Sede, foto 1' }));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(photoReads().length).toBe(before + 1);
  });

  it('sem fazendas.editar e sem galeria, o vazio diz "Nenhuma foto cadastrada" e não oferece envio', async () => {
    open([], ['fazendas.ver']);
    expect(await screen.findByRole('heading', { name: 'Nenhuma foto cadastrada' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Adicionar fotos' })).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Nome da galeria' })).not.toBeInTheDocument();
  });

  it('sem fazendas.editar, a grade lista as fotos sem nenhum controle de envio', async () => {
    open([gallery('g1', 'Sede', 1)], ['fazendas.ver'], undefined, { g1: [photo('p1', 'IMG_1.jpg')] });
    expect(await screen.findByRole('img', { name: 'Sede, foto 1' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Adicionar fotos' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Área de envio' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Ações de/ })).not.toBeInTheDocument();
  });

  it('com fotos, "Adicionar fotos" fica no cabeçalho da grade, com o título e o "Selecionar", e a área tracejada sai', async () => {
    open([gallery('g1', 'Sede', 1)], undefined, undefined, { g1: [photo('p1', 'IMG_1.jpg')] });
    await screen.findByRole('img', { name: 'Sede, foto 1' });
    const header = screen.getByRole('heading', { name: /^Sede/ }).closest<HTMLElement>('[data-slot="media-uploader-header"]');
    expect(header).not.toBeNull();
    expect(within(header!).getByRole('button', { name: 'Adicionar fotos' })).toBeInTheDocument();
    expect(within(header!).getByRole('button', { name: 'Selecionar' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Área de envio' })).not.toBeInTheDocument();
  });

  it('não aparece em "nova fazenda"', async () => {
    open([gallery('g1', 'Sede')], ['fazendas.ver', 'fazendas.criar', 'fazendas.editar'], '/e/grand-vista/farms/new');
    await screen.findByRole('heading', { name: /Cadastrar fazenda|Nova fazenda/ });
    expect(screen.queryByRole('heading', { name: /^Galerias/ })).not.toBeInTheDocument();
  });
});

/** O navegador carrega o elemento solto da prévia e lê o tamanho; o jsdom não, então um `Image` falso o faz. */
class LoadingImage {
  naturalWidth = 4032;
  naturalHeight = 3024;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  removeAttribute(_name: string) {}
  set src(_value: string) {
    queueMicrotask(() => this.onload?.());
  }
}

describe('fila de envio fora da grade (lote)', () => {
  /** Cada `uploadFile` espera `finish(n)`: o envio fica em curso o tempo que o teste quiser. */
  function holdUploads() {
    const waiting: (() => void)[] = [];
    uploadFile.mockReset().mockImplementation(
      () =>
        new Promise((resolve) => {
          const id = `u${waiting.length + 1}`;
          waiting.push(() => resolve({ uploadId: id }));
        }),
    );
    return { finish: (index: number) => act(async () => waiting[index]!()), started: () => waiting.length };
  }
  const status = () => screen.queryByText(/^Enviando \d+ de \d+$/)?.textContent ?? null;

  beforeEach(() => {
    vi.stubGlobal('Image', LoadingImage);
  });

  it('trocar de galeria no meio do envio não o interrompe: o cartão mostra "Enviando 1 de 3", sem aviso, e todas entram num lote só', async () => {
    const { attached, router } = open([gallery('g1', 'Sede'), gallery('g2', 'Lavoura')]);
    const user = userEvent.setup();
    const uploads = holdUploads();

    await user.click(await screen.findByRole('button', { name: 'Abrir Sede' }));
    await choose(user, jpeg('IMG_1.jpg'), jpeg('IMG_2.jpg'), jpeg('IMG_3.jpg'));
    await waitFor(() => expect(uploads.started()).toBe(3));
    await uploads.finish(0);
    await waitFor(() => expect(attached).toHaveLength(1));

    // volta ao índice: a grade desmonta, a fila segue
    await user.click(screen.getByRole('button', { name: 'Todas as galerias' }));
    await waitFor(() => expect(status()).toBe('Enviando 1 de 3'));
    expect(screen.queryByRole('dialog', { name: 'Sair sem salvar?' })).not.toBeInTheDocument();

    // abre a outra galeria: ainda sem aviso, e a fila da Sede continua
    await user.click(screen.getByRole('button', { name: 'Abrir Lavoura' }));
    await screen.findByRole('button', { name: 'Todas as galerias' });
    expect(screen.queryByRole('dialog', { name: 'Sair sem salvar?' })).not.toBeInTheDocument();
    expect(router.state.location.search).toBe('?gallery=g2');
    await uploads.finish(1);
    await uploads.finish(2);

    await waitFor(() => expect(attached).toHaveLength(3));
    expect(attached.map(({ galleryId }) => galleryId)).toEqual(['g1', 'g1', 'g1']);
    expect(attached.map(({ body }) => body.filename)).toEqual(['IMG_1.jpg', 'IMG_2.jpg', 'IMG_3.jpg']);
    // as três fotos levam o mesmo lote, e o lote é um UUID
    const batches = new Set(attached.map(({ body }) => body.batchId));
    expect(batches.size).toBe(1);
    expect([...batches][0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    // as dimensões lidas fora da tela chegam ao servidor
    expect(attached[0]!.body).toMatchObject({ width: 4032, height: 3024 });
    await user.click(screen.getByRole('button', { name: 'Todas as galerias' }));
    await waitFor(() => expect(status()).toBeNull());
  });

  it('com a grade aberta, o cabeçalho dela mostra "Enviando 1 de 3" ao lado do título', async () => {
    open([gallery('g1', 'Sede', 1)], undefined, undefined, { g1: [photo('p1', 'IMG_0.jpg')] });
    const user = userEvent.setup();
    const uploads = holdUploads();

    await screen.findByRole('img', { name: 'Sede, foto 1' });
    await choose(user, jpeg('IMG_1.jpg'), jpeg('IMG_2.jpg'), jpeg('IMG_3.jpg'));
    await waitFor(() => expect(uploads.started()).toBe(3));
    await uploads.finish(0);

    const header = screen.getByRole('heading', { name: /^Sede/ }).closest<HTMLElement>('[data-slot="media-uploader-header"]');
    await waitFor(() => expect(within(header!).getByRole('status')).toHaveTextContent('Enviando 1 de 3'));
  });

  it('galerias diferentes têm lotes diferentes', async () => {
    const { attached } = open([gallery('g1', 'Sede'), gallery('g2', 'Lavoura')]);
    const user = userEvent.setup();
    const uploads = holdUploads();

    await user.click(await screen.findByRole('button', { name: 'Abrir Sede' }));
    await choose(user, jpeg('IMG_1.jpg'));
    await user.click(screen.getByRole('button', { name: 'Todas as galerias' }));
    await user.click(await screen.findByRole('button', { name: 'Abrir Lavoura' }));
    await choose(user, jpeg('IMG_2.jpg'));
    await waitFor(() => expect(uploads.started()).toBe(2));
    await uploads.finish(0);
    await uploads.finish(1);

    await waitFor(() => expect(attached).toHaveLength(2));
    expect(new Set(attached.map(({ body }) => body.batchId)).size).toBe(2);
  });

  it('sair da ficha com envio em curso abre "Sair sem salvar?"; ficar mantém o envio e sair o cancela', async () => {
    const { router } = open([gallery('g1', 'Sede')]);
    const user = userEvent.setup();
    const uploads = holdUploads();

    await screen.findByRole('button', { name: 'Adicionar fotos' });
    await choose(user, jpeg('IMG_1.jpg'));
    await waitFor(() => expect(uploads.started()).toBe(1));

    await act(() => void router.navigate('/e/grand-vista/farms'));
    expect(await screen.findByRole('dialog', { name: 'Sair sem salvar?' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Continuar editando' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(router.state.location.pathname).toBe('/e/grand-vista/farms/f1');
    expect(screen.getByRole('progressbar', { name: 'Enviando IMG_1.jpg' })).toBeInTheDocument();

    await act(() => void router.navigate('/e/grand-vista/farms'));
    await user.click(await screen.findByRole('button', { name: 'Sair sem salvar' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/e/grand-vista/farms'));
  });

  it('sem envio em curso, sair da ficha não pergunta', async () => {
    const { router } = open([gallery('g1', 'Sede')]);
    await screen.findByRole('button', { name: 'Adicionar fotos' });

    await act(() => void router.navigate('/e/grand-vista/farms'));

    await waitFor(() => expect(router.state.location.pathname).toBe('/e/grand-vista/farms'));
    expect(screen.queryByRole('dialog', { name: 'Sair sem salvar?' })).not.toBeInTheDocument();
  });

  it('recarregar ou fechar a aba com envio em curso dispara o beforeunload; sem envio, não', async () => {
    open([gallery('g1', 'Sede')]);
    const user = userEvent.setup();
    const uploads = holdUploads();
    const unload = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    await screen.findByRole('button', { name: 'Adicionar fotos' });
    expect(unload()).toBe(false);

    await choose(user, jpeg('IMG_1.jpg'));
    await waitFor(() => expect(uploads.started()).toBe(1));
    expect(unload()).toBe(true);

    await uploads.finish(0);
    await waitFor(() => expect(unload()).toBe(false));
  });

  it('a gravação em voo conta como envio em curso: o aviso e o beforeunload valem até o POST terminar', async () => {
    const { attached, router } = open([gallery('g1', 'Sede')]);
    const user = userEvent.setup();
    const uploads = holdUploads();
    let release!: () => void;
    attachGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const unload = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };

    await screen.findByRole('button', { name: 'Adicionar fotos' });
    await choose(user, jpeg('IMG_1.jpg'));
    await waitFor(() => expect(uploads.started()).toBe(1));
    await uploads.finish(0);

    // o arquivo já subiu ao R2, mas a foto ainda não foi gravada
    await waitFor(() => expect(screen.getByRole('progressbar', { name: 'Enviando IMG_1.jpg' })).toBeInTheDocument());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(attached).toHaveLength(0);
    expect(screen.getByRole('progressbar', { name: 'Enviando IMG_1.jpg' })).toBeInTheDocument();
    expect(unload()).toBe(true);
    await act(() => void router.navigate('/e/grand-vista/farms'));
    expect(await screen.findByRole('dialog', { name: 'Sair sem salvar?' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Continuar editando' }));

    release();
    await waitFor(() => expect(attached).toHaveLength(1));
    await waitFor(() => expect(unload()).toBe(false));
  });

  it('o lote vale enquanto a ficha está aberta (esvaziar a fila e enviar mais mantém o mesmo), e outra visita à ficha gera outro', async () => {
    const visit = open([gallery('g1', 'Sede')]);
    const user = userEvent.setup();

    await screen.findByRole('button', { name: 'Adicionar fotos' });
    await choose(user, jpeg('IMG_1.jpg'));
    await waitFor(() => expect(visit.attached).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole('progressbar')).not.toBeInTheDocument());
    await choose(user, jpeg('IMG_2.jpg'));
    await waitFor(() => expect(visit.attached).toHaveLength(2));
    expect(visit.attached[1]!.body.batchId).toBe(visit.attached[0]!.body.batchId);

    // sai da ficha e volta: a fila é outra, com outro lote
    cleanup();
    disposeFarmUploads('grand-vista', 'f1');
    const next = open([gallery('g1', 'Sede')]);
    await screen.findByRole('button', { name: 'Adicionar fotos' });
    await choose(user, jpeg('IMG_3.jpg'));
    await waitFor(() => expect(next.attached).toHaveLength(1));
    expect(next.attached[0]!.body.batchId).not.toBe(visit.attached[0]!.body.batchId);
  });
});

describe('galerias da fazenda: legenda e capa pelo menu "⋯"', () => {
  const sede = () => [photo('p1', 'IMG_1.jpg', null, true), photo('p2', 'IMG_2.jpg')];
  const menuOf = async (user: ReturnType<typeof userEvent.setup>, label: string) =>
    user.click(await screen.findByRole('button', { name: `Ações de ${label}` }));

  it('o selo "Capa" marca só a foto escolhida', async () => {
    open([gallery('g1', 'Sede', 2)], undefined, undefined, { g1: sede() });
    const list = await screen.findByRole('list', { name: 'Mídia enviada' });
    expect(within(within(list).getByRole('listitem', { name: 'Sede, foto 1' })).getByText('Capa')).toBeInTheDocument();
    expect(within(within(list).getByRole('listitem', { name: 'Sede, foto 2' })).queryByText('Capa')).not.toBeInTheDocument();
  });

  it('o menu da foto tem "Editar legenda" e "Usar como capa"; a que já é a capa não oferece o segundo', async () => {
    open([gallery('g1', 'Sede', 2)], undefined, undefined, { g1: sede() });
    const user = userEvent.setup();

    await menuOf(user, 'Sede, foto 2');
    expect(screen.getByRole('button', { name: 'Editar legenda' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Usar como capa' })).toBeInTheDocument();
    await user.keyboard('{Escape}');

    await menuOf(user, 'Sede, foto 1');
    expect(screen.getByRole('button', { name: 'Editar legenda' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Usar como capa' })).not.toBeInTheDocument();
  });

  it('"Usar como capa" grava a escolha e move o selo para a outra foto', async () => {
    open([gallery('g1', 'Sede', 2)], undefined, undefined, { g1: sede() });
    const user = userEvent.setup();

    await menuOf(user, 'Sede, foto 2');
    await user.click(screen.getByRole('button', { name: 'Usar como capa' }));

    expect(coverWrites).toEqual(['p2']);
    const list = screen.getByRole('list', { name: 'Mídia enviada' });
    await waitFor(() =>
      expect(within(within(list).getByRole('listitem', { name: 'Sede, foto 2' })).getByText('Capa')).toBeInTheDocument(),
    );
    expect(within(within(list).getByRole('listitem', { name: 'Sede, foto 1' })).queryByText('Capa')).not.toBeInTheDocument();
  });

  it('a capa escolhida em outra galeria também sai do selo desta, que relê as fotos', async () => {
    open([gallery('g1', 'Sede', 1), gallery('g2', 'Lavoura', 1)], undefined, undefined, {
      g1: [photo('p1', 'IMG_1.jpg', null, true)],
      g2: [photo('p9', 'LAVOURA_9.jpg')],
    });
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Abrir Lavoura' }));
    await menuOf(user, 'Lavoura, foto 1');
    await user.click(screen.getByRole('button', { name: 'Usar como capa' }));
    await waitFor(() => expect(coverWrites).toEqual(['p9']));

    await user.click(screen.getByRole('button', { name: 'Todas as galerias' }));
    await user.click(await screen.findByRole('button', { name: 'Abrir Sede' }));
    const list = await screen.findByRole('list', { name: 'Mídia enviada' });
    expect(within(list).queryByText('Capa')).not.toBeInTheDocument();
  });

  it('"Editar legenda" abre o diálogo com a atual, grava e a miniatura passa a ter a legenda como texto alternativo', async () => {
    open([gallery('g1', 'Sede', 2)], undefined, undefined, { g1: [photo('p1', 'IMG_1.jpg'), photo('p2', 'IMG_2.jpg', 'Antes')] });
    const user = userEvent.setup();

    await menuOf(user, 'Antes');
    await user.click(screen.getByRole('button', { name: 'Editar legenda' }));
    const field = await screen.findByRole('textbox', { name: 'Legenda' });
    expect(field).toHaveValue('Antes');
    expect(field).toHaveAttribute('maxlength', '200');
    await user.clear(field);
    await user.type(field, '  Curral de manejo  {Enter}');

    expect(photoWrites).toEqual([{ photoId: 'p2', caption: 'Curral de manejo' }]);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    // o foco volta ao "⋯" da foto (não fica no corpo da página), que agora leva a legenda nova no rótulo
    await waitFor(() => expect(screen.getByRole('button', { name: 'Ações de Curral de manejo' })).toHaveFocus());
    expect(await screen.findByRole('img', { name: 'Curral de manejo' })).toHaveAttribute('src', 'https://silo.exemplo/p2/thumb');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('legenda apagada vai como nula e a miniatura volta ao nome da galeria com a posição', async () => {
    open([gallery('g1', 'Sede', 1)], undefined, undefined, { g1: [photo('p1', 'IMG_1.jpg', 'Antes')] });
    const user = userEvent.setup();

    await menuOf(user, 'Antes');
    await user.click(screen.getByRole('button', { name: 'Editar legenda' }));
    await user.clear(await screen.findByRole('textbox', { name: 'Legenda' }));
    await user.click(screen.getByRole('button', { name: 'Salvar' }));

    expect(photoWrites).toEqual([{ photoId: 'p1', caption: null }]);
    expect(await screen.findByRole('img', { name: 'Sede, foto 1' })).toBeInTheDocument();
  });

  it('a recusa da API fica no campo e o diálogo continua aberto', async () => {
    open([gallery('g1', 'Sede', 1)], undefined, undefined, { g1: [photo('p1', 'IMG_1.jpg')] });
    captionRefusal = 'A legenda aceita até 200 caracteres.';
    const user = userEvent.setup();

    await menuOf(user, 'Sede, foto 1');
    await user.click(screen.getByRole('button', { name: 'Editar legenda' }));
    await user.type(await screen.findByRole('textbox', { name: 'Legenda' }), 'x{Enter}');

    expect(await screen.findByText('A legenda aceita até 200 caracteres.')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('sem fazendas.editar não há menu "⋯"', async () => {
    open([gallery('g1', 'Sede', 1)], ['fazendas.ver'], undefined, { g1: [photo('p1', 'IMG_1.jpg')] });
    await screen.findByRole('list', { name: 'Mídia enviada' });
    expect(screen.queryByRole('button', { name: /^Ações de Sede/ })).not.toBeInTheDocument();
  });
});

describe('galerias da fazenda: reordenar, mover e remover fotos', () => {
  const eight = () => Array.from({ length: 8 }, (_, n) => photo(`p${n + 1}`, `IMG_${n + 1}.jpg`));
  const twoGalleries = () => [gallery('g1', 'Sede', 8), gallery('g2', 'Represa', 12)];
  const tile = (label: string) =>
    within(screen.getByRole('list', { name: 'Mídia enviada' })).getByRole('listitem', { name: label });
  /** O ladrilho pela foto, não pelo rótulo: sem legenda, o rótulo é a posição, que muda ao mover ou remover. */
  const tileOf = (photoId: string) => document.querySelector(`li[data-media-id="${photoId}"]`);
  const shownIds = () =>
    within(screen.getByRole('list', { name: 'Mídia enviada', hidden: true }))
      .getAllByRole('listitem', { hidden: true })
      .map((item) => item.getAttribute('data-media-id'));
  const menuOf = async (user: ReturnType<typeof userEvent.setup>, label: string) =>
    user.click(await screen.findByRole('button', { name: `Ações de ${label}` }));
  /** Abre a galeria Sede (a primeira de duas) e espera as fotos. */
  const openSede = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(await screen.findByRole('button', { name: 'Abrir Sede' }));
    await screen.findByRole('list', { name: 'Mídia enviada' });
  };

  describe('reordenar', () => {
    it('arrastar pelo teclado grava a lista completa dos ids e mostra a nova ordem sem esperar', async () => {
      open([gallery('g1', 'Sede', 3)], undefined, undefined, {
        g1: [photo('p1', 'IMG_1.jpg'), photo('p2', 'IMG_2.jpg'), photo('p3', 'IMG_3.jpg')],
      });
      const user = userEvent.setup();
      const handle = await screen.findByRole('button', { name: 'Mover Sede, foto 1' });
      handle.focus();
      await user.keyboard(' {ArrowRight} ');

      await waitFor(() => expect(batchWrites).toEqual([{ kind: 'order', galleryId: 'g1', body: { ids: ['p2', 'p1', 'p3'] } }]));
      expect(shownIds()).toEqual(['p2', 'p1', 'p3']);
    });

    it('sem fazendas.editar, a grade não reordena', async () => {
      open([gallery('g1', 'Sede', 1)], ['fazendas.ver'], undefined, { g1: [photo('p1', 'IMG_1.jpg')] });
      await screen.findByRole('list', { name: 'Mídia enviada' });
      expect(screen.queryByRole('button', { name: 'Mover Sede, foto 1' })).not.toBeInTheDocument();
    });
  });

  describe('mover pelo "⋯"', () => {
    it('lista as outras galerias, grava o pedido com um id e tira a foto da grade', async () => {
      open(twoGalleries(), undefined, undefined, { g1: eight(), g2: [] });
      const user = userEvent.setup();
      await openSede(user);

      await menuOf(user, 'Sede, foto 2');
      await user.click(screen.getByRole('button', { name: 'Mover para…' }));
      const dialog = await screen.findByRole('dialog', { name: 'Mover Sede, foto 2 para…' });
      expect(within(dialog).queryByRole('button', { name: /^Sede/ })).not.toBeInTheDocument();
      await user.click(within(dialog).getByRole('button', { name: /^Represa/ }));

      await waitFor(() => expect(batchWrites).toEqual([{ kind: 'move', body: { ids: ['p2'], galleryId: 'g2' } }]));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      await waitFor(() => expect(tileOf('p2')).toBeNull());
      expect(screen.getAllByRole('listitem', { name: /^Sede, foto/ })).toHaveLength(7);
    });

    it('com uma galeria só, o diálogo explica que falta um destino', async () => {
      open([gallery('g1', 'Sede', 1)], undefined, undefined, { g1: [photo('p1', 'IMG_1.jpg')] });
      const user = userEvent.setup();
      await menuOf(user, 'Sede, foto 1');
      await user.click(screen.getByRole('button', { name: 'Mover para…' }));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText('Crie outra galeria para ter para onde mover as fotos.')).toBeInTheDocument();
      expect(batchWrites).toEqual([]);
    });

    it('a margem recusada (400) aparece no diálogo, que continua aberto, e nada sai da grade', async () => {
      open(twoGalleries(), undefined, undefined, { g1: eight(), g2: [] });
      batchRefusal = 'A galeria Represa comporta mais 5 fotos.';
      const user = userEvent.setup();
      await openSede(user);

      await menuOf(user, 'Sede, foto 1');
      await user.click(screen.getByRole('button', { name: 'Mover para…' }));
      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByRole('button', { name: /^Represa/ }));

      expect(await within(dialog).findByText('A galeria Represa comporta mais 5 fotos.')).toBeInTheDocument();
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      // o diálogo é modal: a grade atrás dele fica fora da árvore de acessibilidade, mas intacta
      expect(screen.getAllByRole('listitem', { name: /^Sede, foto/, hidden: true })).toHaveLength(8);
    });
  });

  describe('remover pelo "⋯"', () => {
    it('pede confirmação, grava o pedido com um id e devolve o foco ao envio', async () => {
      open([gallery('g1', 'Sede', 2)], undefined, undefined, { g1: [photo('p1', 'IMG_1.jpg'), photo('p2', 'IMG_2.jpg')] });
      const user = userEvent.setup();
      await menuOf(user, 'Sede, foto 2');
      await user.click(screen.getByRole('button', { name: 'Remover' }));
      const confirm = await screen.findByRole('dialog', { name: 'Remover Sede, foto 2?' });
      expect(confirm).toHaveAccessibleDescription('O arquivo será apagado, sem possibilidade de recuperação.');
      expect(batchWrites).toEqual([]);
      await user.click(within(confirm).getByRole('button', { name: 'Remover' }));

      await waitFor(() => expect(batchWrites).toEqual([{ kind: 'remove', body: { ids: ['p2'] } }]));
      await waitFor(() => expect(tileOf('p2')).toBeNull());
      await waitFor(() => expect(screen.getByRole('button', { name: 'Adicionar fotos' })).toHaveFocus());
    });

    it('Cancelar na confirmação não grava nada', async () => {
      open([gallery('g1', 'Sede', 1)], undefined, undefined, { g1: [photo('p1', 'IMG_1.jpg')] });
      const user = userEvent.setup();
      await menuOf(user, 'Sede, foto 1');
      await user.click(screen.getByRole('button', { name: 'Remover' }));
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancelar' }));
      expect(batchWrites).toEqual([]);
      expect(tile('Sede, foto 1')).toBeInTheDocument();
    });

    it('a recusa da API aparece na seção', async () => {
      open([gallery('g1', 'Sede', 1)], undefined, undefined, { g1: [photo('p1', 'IMG_1.jpg')] });
      batchRefusal = 'Não foi possível remover as fotos.';
      const user = userEvent.setup();
      await menuOf(user, 'Sede, foto 1');
      await user.click(screen.getByRole('button', { name: 'Remover' }));
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Remover' }));
      expect(await screen.findByText('Não foi possível remover as fotos.')).toBeInTheDocument();
      expect(tile('Sede, foto 1')).toBeInTheDocument();
    });
  });

  describe('modo "Selecionar"', () => {
    const select = async (user: ReturnType<typeof userEvent.setup>, ...filenames: string[]) => {
      for (const filename of filenames) await user.click(screen.getByRole('checkbox', { name: `Selecionar ${filename}` }));
    };

    it('o botão liga o modo: caixas nos ladrilhos, a alça some e a barra fixa conta as selecionadas', async () => {
      open(twoGalleries(), undefined, undefined, { g1: eight(), g2: [] });
      const user = userEvent.setup();
      await openSede(user);
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Selecionar' }));
      expect(screen.getAllByRole('checkbox')).toHaveLength(8);
      expect(screen.queryByRole('button', { name: /^Mover Sede, foto/ })).not.toBeInTheDocument();
      const bar = screen.getByRole('region', { name: 'Ações da seleção' });
      expect(within(bar).getByRole('status')).toHaveTextContent('Nenhuma selecionada');
      expect(within(bar).getByRole('button', { name: 'Mover para…' })).toBeDisabled();
      expect(within(bar).getByRole('button', { name: 'Remover' })).toBeDisabled();

      await select(user, ...eight().map((_, n) => `Sede, foto ${n + 1}`));
      expect(within(bar).getByRole('status')).toHaveTextContent('8 selecionadas');
      await select(user, 'Sede, foto 8');
      expect(within(bar).getByRole('status')).toHaveTextContent('7 selecionadas');
      await select(
        user,
        ...eight()
          .slice(0, 6)
          .map((_, n) => `Sede, foto ${n + 1}`),
      );
      expect(within(bar).getByRole('status')).toHaveTextContent('1 selecionada');
    });

    it('"Selecionar todas" marca a galeria inteira e "Limpar" desmarca, sem sair do modo', async () => {
      open(twoGalleries(), undefined, undefined, { g1: eight(), g2: [] });
      const user = userEvent.setup();
      await openSede(user);
      await user.click(screen.getByRole('button', { name: 'Selecionar' }));
      const bar = screen.getByRole('region', { name: 'Ações da seleção' });
      expect(within(bar).queryByRole('button', { name: 'Limpar' })).not.toBeInTheDocument();

      await user.click(within(bar).getByRole('button', { name: 'Selecionar todas' }));
      expect(within(bar).getByRole('status')).toHaveTextContent('8 selecionadas');
      expect(within(bar).queryByRole('button', { name: 'Selecionar todas' })).not.toBeInTheDocument();

      await user.click(within(bar).getByRole('button', { name: 'Limpar' }));
      expect(within(bar).getByRole('status')).toHaveTextContent('Nenhuma selecionada');
      expect(screen.getAllByRole('checkbox')).toHaveLength(8);
    });

    it('selecionar 8 fotos e mover: um pedido com os 8 ids, o modo termina e a grade esvazia', async () => {
      open(twoGalleries(), undefined, undefined, { g1: eight(), g2: [] });
      const user = userEvent.setup();
      await openSede(user);
      await user.click(screen.getByRole('button', { name: 'Selecionar' }));
      await select(user, ...eight().map((_, n) => `Sede, foto ${n + 1}`));

      await user.click(
        within(screen.getByRole('region', { name: 'Ações da seleção' })).getByRole('button', { name: 'Mover para…' }),
      );
      const dialog = await screen.findByRole('dialog', { name: 'Mover 8 fotos para…' });
      await user.click(within(dialog).getByRole('button', { name: /^Represa/ }));

      await waitFor(() => expect(batchWrites).toHaveLength(1));
      expect(batchWrites[0]).toEqual({ kind: 'move', body: { ids: eight().map((each) => each.id), galleryId: 'g2' } });
      await waitFor(() => expect(screen.queryByRole('region', { name: 'Ações da seleção' })).not.toBeInTheDocument());
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
      // a barra e o diálogo saíram da tela: o foco vai ao que sobrou (as fotos movidas deixam só o envio)
      await waitFor(() => expect(document.body).not.toHaveFocus());
    });

    it('a margem recusada mantém a seleção e o modo', async () => {
      open(twoGalleries(), undefined, undefined, { g1: eight(), g2: [] });
      batchRefusal = 'A galeria Represa comporta mais 5 fotos.';
      const user = userEvent.setup();
      await openSede(user);
      await user.click(screen.getByRole('button', { name: 'Selecionar' }));
      await select(user, 'Sede, foto 1', 'Sede, foto 2');
      await user.click(
        within(screen.getByRole('region', { name: 'Ações da seleção' })).getByRole('button', { name: 'Mover para…' }),
      );
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /^Represa/ }));

      expect(await screen.findByText('A galeria Represa comporta mais 5 fotos.')).toBeInTheDocument();
      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      // o diálogo fechou, e o modo e a seleção seguem
      expect(within(screen.getByRole('region', { name: 'Ações da seleção' })).getByRole('status')).toHaveTextContent(
        '2 selecionadas',
      );
    });

    it('remover em grupo pede confirmação com a contagem e grava um pedido com os ids', async () => {
      open(twoGalleries(), undefined, undefined, { g1: eight(), g2: [] });
      const user = userEvent.setup();
      await openSede(user);
      await user.click(screen.getByRole('button', { name: 'Selecionar' }));
      await select(user, 'Sede, foto 3', 'Sede, foto 4', 'Sede, foto 5');
      await user.click(within(screen.getByRole('region', { name: 'Ações da seleção' })).getByRole('button', { name: 'Remover' }));

      const confirm = await screen.findByRole('dialog', { name: 'Remover 3 fotos?' });
      expect(confirm).toHaveAccessibleDescription('Os 3 arquivos serão apagados, sem possibilidade de recuperação.');
      expect(batchWrites).toEqual([]);
      await user.click(within(confirm).getByRole('button', { name: 'Remover' }));

      await waitFor(() => expect(batchWrites).toEqual([{ kind: 'remove', body: { ids: ['p3', 'p4', 'p5'] } }]));
      await waitFor(() => expect(screen.getAllByRole('listitem', { name: /^Sede, foto/ })).toHaveLength(5));
      expect(screen.queryByRole('region', { name: 'Ações da seleção' })).not.toBeInTheDocument();
    });

    it('Esc sai do modo e limpa a seleção; Cancelar também', async () => {
      open(twoGalleries(), undefined, undefined, { g1: eight(), g2: [] });
      const user = userEvent.setup();
      await openSede(user);

      await user.click(screen.getByRole('button', { name: 'Selecionar' }));
      await select(user, 'Sede, foto 1');
      await user.keyboard('{Escape}');
      expect(screen.queryByRole('region', { name: 'Ações da seleção' })).not.toBeInTheDocument();
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Selecionar' })).toHaveFocus();

      await user.click(screen.getByRole('button', { name: 'Selecionar' }));
      expect(within(screen.getByRole('region', { name: 'Ações da seleção' })).getByRole('status')).toHaveTextContent(
        'Nenhuma selecionada',
      );
      await user.click(
        within(screen.getByRole('region', { name: 'Ações da seleção' })).getByRole('button', { name: 'Cancelar' }),
      );
      expect(screen.queryByRole('region', { name: 'Ações da seleção' })).not.toBeInTheDocument();
      expect(batchWrites).toEqual([]);
    });

    it('Esc com o diálogo de remover aberto fecha só o diálogo', async () => {
      open(twoGalleries(), undefined, undefined, { g1: eight(), g2: [] });
      const user = userEvent.setup();
      await openSede(user);
      await user.click(screen.getByRole('button', { name: 'Selecionar' }));
      await select(user, 'Sede, foto 1');
      await user.click(within(screen.getByRole('region', { name: 'Ações da seleção' })).getByRole('button', { name: 'Remover' }));
      await screen.findByRole('dialog');

      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(within(screen.getByRole('region', { name: 'Ações da seleção' })).getByRole('status')).toHaveTextContent(
        '1 selecionada',
      );
    });

    it('Esc com o "⋯" de um ladrilho aberto fecha só o menu', async () => {
      open(twoGalleries(), undefined, undefined, { g1: eight(), g2: [] });
      const user = userEvent.setup();
      await openSede(user);
      await user.click(screen.getByRole('button', { name: 'Selecionar' }));
      await menuOf(user, 'Sede, foto 1');
      expect(await screen.findByRole('button', { name: 'Editar legenda' })).toBeInTheDocument();
      await user.keyboard('{Escape}');
      expect(screen.getByRole('region', { name: 'Ações da seleção' })).toBeInTheDocument();
    });

    it('sem fazendas.editar, não há "Selecionar"', async () => {
      open(twoGalleries(), ['fazendas.ver'], undefined, { g1: eight(), g2: [] });
      const user = userEvent.setup();
      await openSede(user);
      expect(screen.queryByRole('button', { name: 'Selecionar' })).not.toBeInTheDocument();
    });

    it('sem fotos, não há "Selecionar"', async () => {
      open([gallery('g1', 'Sede', 0)], undefined, undefined, { g1: [] });
      await screen.findByRole('button', { name: 'Adicionar fotos' });
      expect(screen.queryByRole('button', { name: 'Selecionar' })).not.toBeInTheDocument();
    });
  });
});
