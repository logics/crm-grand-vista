// @vitest-environment jsdom
import '../../support/dom.js';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { session, stubFakeApi } from '../../support/fake-api.js';
import { renderApp } from '../../support/render-app.js';

const PAGE = '/e/grand-vista/quotes';
const LIST_PATH = '/e/grand-vista/quotes';
const CROPS_PATH = '/e/grand-vista/settings/vocabularies/crops/options';
const POSTS_PATH = '/e/grand-vista/settings/vocabularies/trading-posts/options';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const SOJA = { id: id(1), name: 'Soja', active: true, tradedInBags: true, bagWeightKg: '60.00' };
const ARROZ = { id: id(2), name: 'Arroz', active: true, tradedInBags: true, bagWeightKg: '50.00' };
const RIO_VERDE = { id: id(11), name: 'Rio Verde — GO', active: true };
const SORRISO = { id: id(12), name: 'Sorriso — MT', active: true };
const ANAPOLIS = { id: id(13), name: 'Anápolis — GO', active: true };

const quote = (n: number, overrides: Record<string, unknown> = {}) => ({
  id: id(100 + n),
  crop: { id: SOJA.id, name: SOJA.name, bagWeightKg: SOJA.bagWeightKg },
  tradingPost: { id: RIO_VERDE.id, name: RIO_VERDE.name },
  quoteDate: '2027-01-04',
  pricePerBag: '121.50',
  createdAt: '2027-01-04T12:00:00.000Z',
  updatedAt: '2027-01-04T12:00:00.000Z',
  ...overrides,
});

const page = <T,>(items: T[]) => ({ items, total: items.length, page: 1, pageSize: 25 });

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

interface StubOptions {
  permissions?: 'configuracoes.gerenciar'[];
  quotes?: unknown[];
  /** A resposta de cada `POST`, na ordem. */
  writes?: (() => Response | Promise<Response>)[];
  records?: Record<string, unknown>;
}

/** A API falsa de sempre, mais o lançamento, que ela não conhece: o teste dá as respostas. */
function stubQuotes({ permissions = ['configuracoes.gerenciar'], quotes = [], writes = [], records = {} }: StubOptions = {}) {
  const api = stubFakeApi({
    session: session(),
    permissions,
    records: {
      [LIST_PATH]: page(quotes),
      [CROPS_PATH]: { items: [SOJA, ARROZ] },
      [POSTS_PATH]: { items: [RIO_VERDE, SORRISO] },
      ...records,
    },
  });
  const sent: unknown[] = [];
  const fallback = globalThis.fetch;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') !== 'POST') return fallback(input, init);
      sent.push(JSON.parse(String(init?.body)));
      return writes[sent.length - 1]?.() ?? json(quote(9), 201);
    }),
  );
  return { api, sent };
}

type User = ReturnType<typeof userEvent.setup>;

const pick = async (user: User, field: RegExp, option: string) => {
  const dialog = screen.getByRole('dialog', { name: 'Lançar cotação' });
  await user.click(within(dialog).getByRole('combobox', { name: field }));
  await user.click(await screen.findByRole('option', { name: option }));
};

const openDialog = async (user: User) => {
  await user.click((await screen.findAllByRole('button', { name: 'Lançar cotação' }))[0]!);
  return screen.findByRole('dialog', { name: 'Lançar cotação' });
};

/** Um lançamento que fica no ar até o teste responder. */
function heldWrite() {
  let respond!: (response: Response) => void;
  const response = new Promise<Response>((resolve) => {
    respond = resolve;
  });
  return { write: () => response, respond };
}

const fill = async (user: User) => {
  const dialog = await openDialog(user);
  await pick(user, /^Cultura/, 'Soja');
  await pick(user, /^Praça/, 'Sorriso — MT');
  await user.type(price(), '12000');
  return dialog;
};

const today = () => screen.getByRole('textbox', { name: /^Data/ });
const price = () => screen.getByRole('textbox', { name: /^Preço da saca/ });

/** O relógio num instante, no fuso pedido; só `Date` é falso, os temporizadores seguem. */
const at = (instant: string, timeZone = 'America/Sao_Paulo') => {
  vi.stubEnv('TZ', timeZone);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(instant));
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('Cotações: menu e lista', () => {
  it('aparece no menu de quem não tem permissão nenhuma, sem o botão de lançar', async () => {
    stubQuotes({ permissions: [], quotes: [quote(1)] });
    renderApp('/e/grand-vista');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Cotações' }));

    expect(await screen.findByRole('heading', { name: 'Cotações' })).toBeInTheDocument();
    expect(await screen.findByRole('cell', { name: 'Soja' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Lançar cotação' })).not.toBeInTheDocument();
  });

  it('mostra data, cultura, praça e o preço com o peso da saca da cultura', async () => {
    const arroz = quote(2, {
      crop: { id: ARROZ.id, name: 'Arroz', bagWeightKg: '50.00' },
      tradingPost: { id: SORRISO.id, name: SORRISO.name },
      quoteDate: '2026-12-31',
      pricePerBag: '1080.00',
    });
    stubQuotes({ quotes: [quote(1), arroz] });
    renderApp(PAGE);

    const rows = await screen.findAllByRole('row');
    expect(
      rows.slice(1).map((row) =>
        within(row)
          .getAllByRole('cell')
          .map((cell) => cell.textContent),
      ),
    ).toEqual([
      ['04/01/2027', 'Soja', 'Rio Verde — GO', 'R$ 121,50saca de 60 kg'],
      ['31/12/2026', 'Arroz', 'Sorriso — MT', 'R$ 1.080,00saca de 50 kg'],
    ]);
  });

  it('a coluna do preço, cabeçalho e célula, é alinhada à direita', async () => {
    stubQuotes({ quotes: [quote(1)] });
    renderApp(PAGE);

    expect(await screen.findByRole('cell', { name: /R\$\s121,50/ })).toHaveClass('text-right');
    expect(screen.getByRole('columnheader', { name: /Preço da saca/ })).toHaveClass('text-right');
  });

  it('sem cotação, diz isso e oferece lançar a quem pode', async () => {
    stubQuotes();
    renderApp(PAGE);

    expect(await screen.findByText('Nenhuma cotação lançada')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Lançar cotação' })).toHaveLength(2);
  });

  it('sem cotação e sem permissão, não há botão', async () => {
    stubQuotes({ permissions: [] });
    renderApp(PAGE);

    expect(await screen.findByText('Nenhuma cotação lançada')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Lançar cotação' })).not.toBeInTheDocument();
  });

  it('a busca e os filtros da URL vão à API', async () => {
    const { api } = stubQuotes();
    renderApp(`${PAGE}?q=rio&cropId=${SOJA.id}&tradingPostId=${RIO_VERDE.id}&dateFrom=2026-12-01&dateTo=2026-12-31`);

    expect(await screen.findByText('Nenhum resultado')).toBeInTheDocument();
    const { search } = api.requests.find((request) => request.path === LIST_PATH)!;
    expect(Object.fromEntries(new URLSearchParams(search))).toMatchObject({
      q: 'rio',
      cropId: SOJA.id,
      tradingPostId: RIO_VERDE.id,
      dateFrom: '2026-12-01',
      dateTo: '2026-12-31',
    });
    expect(screen.getByRole('searchbox', { name: 'Buscar praça ou cultura' })).toHaveValue('rio');
    // os nomes escolhidos chegam aos filtros pela hidratação
    expect((await screen.findAllByText('Rio Verde — GO')).length).toBeGreaterThan(0);
    expect(screen.getByRole('textbox', { name: 'Data inicial' })).toHaveValue('01/12/2026');
  });
});

describe('Cotações: filtro de período', () => {
  /** O período da última leitura da lista. */
  const lastPeriod = (api: ReturnType<typeof stubQuotes>['api']) => {
    const { search } = api.requests.filter((request) => request.path === LIST_PATH).at(-1)!;
    const params = new URLSearchParams(search);
    return [params.get('dateFrom'), params.get('dateTo')];
  };

  it.each([
    ['Últimos 7 dias', '2027-01-26', '2027-02-01'],
    ['Este mês', '2027-02-01', '2027-02-28'],
  ])('"%s" conta do dia de Brasília, ainda que o aparelho esteja na véspera', async (preset, from, to) => {
    at('2027-02-01T02:00:00Z', 'America/Rio_Branco');
    const { api } = stubQuotes();
    renderApp(PAGE);
    const user = userEvent.setup();
    const start = await screen.findByRole('textbox', { name: 'Data inicial' });

    // a tela ficou aberta na virada: Brasília já em 01/02, o Acre ainda em 31/01
    vi.setSystemTime(new Date('2027-02-01T03:30:00Z'));
    await user.click(start);
    await user.click(await screen.findByRole('button', { name: preset }));

    await waitFor(() => expect(lastPeriod(api)).toEqual([from, to]));
  });

  it('não aplica data anterior a 1900 e marca o campo', async () => {
    const { api } = stubQuotes();
    renderApp(PAGE);
    const user = userEvent.setup();
    const start = await screen.findByRole('textbox', { name: 'Data inicial' });

    await user.type(start, '31121899');
    await user.type(screen.getByRole('textbox', { name: 'Data final' }), '31122026');

    expect(start).toHaveAttribute('aria-invalid', 'true');
    expect(lastPeriod(api)).toEqual([null, null]);
  });

  it('data anterior a 1900 na URL é ignorada, sem falha de carga', async () => {
    const { api } = stubQuotes({ quotes: [quote(1)] });
    renderApp(`${PAGE}?dateFrom=0000-01-01&dateTo=2026-12-31`);

    expect(await screen.findByRole('cell', { name: 'Soja' })).toBeInTheDocument();
    expect(lastPeriod(api)).toEqual([null, '2026-12-31']);
  });
});

describe('Cotações: lançamento', () => {
  it('sugere o dia de Brasília, ainda que o aparelho esteja na véspera (Acre, 22h30)', async () => {
    at('2027-01-05T03:30:00Z', 'America/Rio_Branco');
    expect(new Date().getHours()).toBe(22);
    stubQuotes();
    renderApp(PAGE);

    await openDialog(userEvent.setup());

    expect(today()).toHaveValue('05/01/2027');
  });

  it('oferece só as culturas negociadas em saca e escreve o peso junto do preço', async () => {
    const { api } = stubQuotes();
    renderApp(PAGE);
    const user = userEvent.setup();
    await openDialog(user);

    await pick(user, /^Cultura/, 'Arroz');

    expect(screen.getByRole('textbox', { name: /Preço da saca de 50 kg/ })).toBeInTheDocument();
    const request = api.requests.find((item) => item.path === CROPS_PATH)!;
    expect(new URLSearchParams(request.search).get('tradedInBags')).toBe('true');
  });

  it('não envia sem cultura, praça e preço, e diz o que falta', async () => {
    const { sent } = stubQuotes();
    renderApp(PAGE);
    const user = userEvent.setup();
    const dialog = await openDialog(user);

    await user.clear(today());
    await user.click(within(dialog).getByRole('button', { name: 'Salvar' }));

    expect(await screen.findByText('Escolha a cultura.')).toBeInTheDocument();
    expect(screen.getByText('Escolha a praça.')).toBeInTheDocument();
    expect(screen.getByText('Informe a data da cotação.')).toBeInTheDocument();
    expect(screen.getByText('Informe o preço da saca.')).toBeInTheDocument();
    expect(sent).toHaveLength(0);
  });

  it.each([
    ['31/02/2027', 'Essa data não existe.'],
    ['12/0', 'Data incompleta. Use dd/mm/aaaa.'],
    ['06/01/2027', 'Informe uma data de 1900 até hoje.'],
  ])('não envia a data %s, e diz por quê', async (typed, message) => {
    at('2027-01-05T12:00:00Z');
    const { sent } = stubQuotes();
    renderApp(PAGE);
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    await pick(user, /^Cultura/, 'Soja');
    await pick(user, /^Praça/, 'Sorriso — MT');
    await user.type(price(), '12000');

    await user.click(today());
    await user.keyboard(typed);
    await user.click(within(dialog).getByRole('button', { name: 'Salvar' }));

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(sent).toHaveLength(0);
  });

  it('salva e fecha, relendo a lista', async () => {
    at('2027-01-05T12:00:00Z');
    const { api, sent } = stubQuotes();
    renderApp(PAGE);
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    await pick(user, /^Cultura/, 'Soja');
    await pick(user, /^Praça/, 'Sorriso — MT');
    await user.type(price(), '12000');
    const reads = () => api.requests.filter((item) => item.path === LIST_PATH).length;
    const before = reads();

    await user.click(within(dialog).getByRole('button', { name: 'Salvar' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(sent).toEqual([{ cropId: SOJA.id, tradingPostId: SORRISO.id, quoteDate: '2027-01-05', pricePerBag: '120' }]);
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
  });

  it('"Salvar e lançar outra" mantém praça e data, limpa cultura e preço e leva o foco à cultura', async () => {
    at('2027-01-05T12:00:00Z');
    const { sent } = stubQuotes();
    renderApp(PAGE);
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    await pick(user, /^Cultura/, 'Soja');
    await pick(user, /^Praça/, 'Sorriso — MT');
    await user.click(today());
    await user.keyboard('04/01/2027');
    await user.type(price(), '12000');

    await user.click(within(dialog).getByRole('button', { name: 'Salvar e lançar outra' }));

    await waitFor(() =>
      expect(within(dialog).getByRole('status')).toHaveTextContent(
        'Cotação lançada: Soja em Sorriso — MT, 04/01/2027, R$ 120,00.',
      ),
    );
    expect(within(dialog).getByRole('combobox', { name: /^Praça/ })).toHaveTextContent('Sorriso — MT');
    expect(today()).toHaveValue('04/01/2027');
    const crop = within(dialog).getByRole('combobox', { name: /^Cultura/ });
    expect(crop).toHaveTextContent('Escolha uma opção');
    expect(price()).toHaveValue('');
    await waitFor(() => expect(crop).toHaveFocus());
    expect(screen.queryByText('Escolha a cultura.')).not.toBeInTheDocument();

    await pick(user, /^Cultura/, 'Arroz');
    await user.type(price(), '9000');
    await user.click(within(dialog).getByRole('button', { name: 'Salvar' }));

    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toEqual({ cropId: ARROZ.id, tradingPostId: SORRISO.id, quoteDate: '2027-01-04', pricePerBag: '90' });
  });

  it('enquanto envia, os campos não mudam, e o que se vê é o que foi enviado', async () => {
    const held = heldWrite();
    stubQuotes({ writes: [held.write] });
    renderApp(PAGE);
    const user = userEvent.setup();
    const dialog = await fill(user);

    await user.click(within(dialog).getByRole('button', { name: 'Salvar e lançar outra' }));

    const crop = within(dialog).getByRole('combobox', { name: /^Cultura/ });
    expect(crop).toBeDisabled();
    expect(within(dialog).getByRole('combobox', { name: /^Praça/ })).toBeDisabled();
    expect(today()).toBeDisabled();
    expect(price()).toBeDisabled();

    held.respond(json(quote(9), 201));

    await waitFor(() => expect(crop).toHaveFocus());
    expect(price()).toBeEnabled();
  });

  it('cancelado no meio do envio, a resposta atrasada não fecha o diálogo reaberto', async () => {
    const held = heldWrite();
    const { api } = stubQuotes({ writes: [held.write] });
    renderApp(PAGE);
    const user = userEvent.setup();
    const first = await fill(user);
    await user.click(within(first).getByRole('button', { name: 'Salvar' }));
    await user.click(within(first).getByRole('button', { name: 'Cancelar' }));
    await openDialog(user);
    const reads = () => api.requests.filter((item) => item.path === LIST_PATH).length;
    const before = reads();

    held.respond(json(quote(9), 201));

    // o lançamento valeu: a lista é relida
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
    expect(screen.getByRole('dialog', { name: 'Lançar cotação' })).toBeInTheDocument();
  });

  it('reaberto antes de a animação de saída acabar, começa do zero e a resposta atrasada não o fecha', async () => {
    // o jsdom não anima: com um nome de animação por estado, o Radix mantém o conteúdo montado na saída
    const computed = window.getComputedStyle.bind(window);
    const animated = vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
      const style = computed(element, pseudo);
      if ((element as HTMLElement).dataset.slot !== 'dialog-content') return style;
      // o Radix guarda o objeto e o relê a cada mudança: o nome tem de acompanhar o estado
      const name = () => ((element as HTMLElement).dataset.state === 'closed' ? 'pop-out' : 'pop-in');
      return new Proxy(style, { get: (target, key) => (key === 'animationName' ? name() : Reflect.get(target, key)) });
    });
    const held = heldWrite();
    const { api } = stubQuotes({ writes: [held.write] });
    renderApp(PAGE);
    const user = userEvent.setup();
    const first = await fill(user);
    await user.click(within(first).getByRole('button', { name: 'Salvar' }));
    await user.click(within(first).getByRole('button', { name: 'Cancelar' }));
    // ainda na árvore, saindo
    expect(first).toBeInTheDocument();
    expect(first).toHaveAttribute('data-state', 'closed');
    // a página segue fora da árvore de acessibilidade e sob a cortina: o botão é acionado direto
    fireEvent.click(screen.getAllByRole('button', { name: 'Lançar cotação', hidden: true })[0]!);
    const again = screen.getByRole('dialog', { name: 'Lançar cotação' });
    expect(again).toBe(first);
    expect(price()).toHaveValue('');
    expect(price()).toBeEnabled();
    const reads = () => api.requests.filter((item) => item.path === LIST_PATH).length;
    const before = reads();

    held.respond(json(quote(9), 201));

    await waitFor(() => expect(reads()).toBeGreaterThan(before));
    expect(again).toHaveAttribute('data-state', 'open');
    animated.mockRestore();
  });

  it('com o diálogo aberto na virada do dia em Brasília, aceita o dia novo', async () => {
    at('2027-01-06T02:59:00Z');
    const { sent } = stubQuotes();
    renderApp(PAGE);
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    expect(today()).toHaveValue('05/01/2027');

    vi.setSystemTime(new Date('2027-01-06T03:01:00Z'));
    await pick(user, /^Cultura/, 'Soja');
    await pick(user, /^Praça/, 'Sorriso — MT');
    await user.type(price(), '12000');
    await user.click(today());
    await user.keyboard('06/01/2027');
    await user.click(within(dialog).getByRole('button', { name: 'Salvar' }));

    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ quoteDate: '2027-01-06' });
  });

  it('recusa data anterior a 1900, sem enviar', async () => {
    const { sent } = stubQuotes();
    renderApp(PAGE);
    const user = userEvent.setup();
    const dialog = await fill(user);

    await user.click(today());
    await user.keyboard('31121899');
    await user.click(within(dialog).getByRole('button', { name: 'Salvar' }));

    await waitFor(() => expect(today()).toHaveAccessibleDescription('Informe uma data de 1900 até hoje.'));
    expect(sent).toHaveLength(0);
  });

  it('na repetição, mostra o preço já lançado e continua aberto; mudar a chave tira o aviso', async () => {
    const taken = () =>
      json(
        {
          error: {
            code: 'conflict',
            message: 'Já existe cotação desta cultura nesta praça e data.',
            existing: { id: id(100), pricePerBag: '118.00' },
          },
        },
        409,
      );
    stubQuotes({ writes: [taken] });
    renderApp(PAGE);
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    await pick(user, /^Cultura/, 'Soja');
    await pick(user, /^Praça/, 'Sorriso — MT');
    await user.type(price(), '12000');

    await user.click(within(dialog).getByRole('button', { name: 'Salvar' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Já existe cotação desta cultura nesta praça e data. Preço lançado: R$ 118,00 (saca de 60 kg).',
    );
    expect(price()).toHaveValue('120,00');

    await pick(user, /^Praça/, 'Rio Verde — GO');

    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('a recusa da API aparece no campo que a causou', async () => {
    stubQuotes({
      writes: [
        () =>
          json({ error: { code: 'validation_error', message: 'A praça escolhida está inativa.', field: 'tradingPostId' } }, 400),
      ],
    });
    renderApp(PAGE);
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    await pick(user, /^Cultura/, 'Soja');
    await pick(user, /^Praça/, 'Sorriso — MT');
    await user.type(price(), '12000');

    await user.click(within(dialog).getByRole('button', { name: 'Salvar' }));

    const post = within(dialog).getByRole('combobox', { name: /^Praça/ });
    await waitFor(() => expect(post).toHaveAccessibleDescription('A praça escolhida está inativa.'));
  });

  it('falha do servidor avisa e não perde o preenchido', async () => {
    stubQuotes({ writes: [() => json({ error: { code: 'internal', message: 'Erro interno.' } }, 500)] });
    renderApp(PAGE);
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    await pick(user, /^Cultura/, 'Soja');
    await pick(user, /^Praça/, 'Sorriso — MT');
    await user.type(price(), '12000');

    await user.click(within(dialog).getByRole('button', { name: 'Salvar' }));

    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent('Não foi possível salvar. Tente de novo.');
    // os campos ficaram desabilitados no envio: o foco vai ao aviso, e não se perde
    expect(alert).toHaveFocus();
    expect(price()).toHaveValue('120,00');
  });
});

describe('Cotações: seletor de praça com muitas praças', () => {
  /** Primeira página e a seguinte; com termo, a busca do servidor. */
  function stubPosts(url: () => string) {
    return () => {
      const params = new URLSearchParams(url());
      if (params.get('ids')) return json({ items: [SORRISO] });
      if (params.get('q')) return json({ items: [SORRISO] });
      if (params.get('cursor')) return json({ items: [SORRISO] });
      // duas entradas: com uma só, o destaque cai na última e o seletor já pede a seguinte
      return json({ items: [RIO_VERDE, ANAPOLIS], nextCursor: '30' });
    };
  }

  const postRequests = (requests: { path: string; search?: string }[]) =>
    requests.filter((item) => item.path === POSTS_PATH).map((item) => Object.fromEntries(new URLSearchParams(item.search)));

  it.each([
    ['no lançamento', true],
    ['no filtro', false],
  ])('%s, abrir pede a primeira página, rolar pede a seguinte e digitar busca no servidor', async (_case, inDialog) => {
    let latest = '';
    const { api } = stubQuotes({
      quotes: [quote(1)],
      records: { [POSTS_PATH]: stubPosts(() => latest) },
    });
    const track = globalThis.fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(input instanceof Request ? input.url : input);
        if (url.pathname === POSTS_PATH) latest = url.search;
        return track(input, init);
      }),
    );
    renderApp(PAGE);
    const user = userEvent.setup();
    await screen.findByRole('cell', { name: 'Soja' });
    if (inDialog) await openDialog(user);
    const scope = inDialog ? within(screen.getByRole('dialog')) : screen;
    expect(postRequests(api.requests)).toEqual([]);

    await user.click(scope.getByRole('combobox', { name: /^Praça/ }));
    await screen.findByRole('option', { name: 'Rio Verde — GO' });
    expect(postRequests(api.requests)).toHaveLength(1);
    expect(postRequests(api.requests)[0]).not.toHaveProperty('cursor');

    const list = screen.getByRole('listbox');
    Object.defineProperties(list, {
      scrollHeight: { configurable: true, value: 400 },
      clientHeight: { configurable: true, value: 200 },
      scrollTop: { configurable: true, value: 200 },
    });
    fireEvent.scroll(list);
    await screen.findByRole('option', { name: 'Sorriso — MT' });
    expect(postRequests(api.requests).at(-1)).toMatchObject({ cursor: '30' });

    await user.keyboard('sor');
    await waitFor(() => expect(postRequests(api.requests).at(-1)).toMatchObject({ q: 'sor' }));
  });

  it('ao recarregar, o filtro mostra o nome da praça escolhida, mesmo fora da primeira página', async () => {
    const { api } = stubQuotes({ records: { [POSTS_PATH]: { items: [SORRISO] } } });
    renderApp(`${PAGE}?tradingPostId=${SORRISO.id}`);

    expect((await screen.findAllByText('Sorriso — MT')).length).toBeGreaterThan(0);
    expect(postRequests(api.requests)).toEqual([{ ids: SORRISO.id }]);
  });
});
