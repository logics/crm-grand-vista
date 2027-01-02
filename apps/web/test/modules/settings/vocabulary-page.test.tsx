// @vitest-environment jsdom
import '../../support/dom.js';
import { screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { session, stubFakeApi } from '../../support/fake-api.js';
import { renderApp } from '../../support/render-app.js';

const LIST_PATH = '/e/grand-vista/settings/vocabularies/crops';

const page = (items: { id: string; name: string; active: boolean }[]) => ({
  items,
  total: items.length,
  page: 1,
  pageSize: 25,
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** A API falsa de sempre, mais a escrita de cultura que ela não conhece: o teste dá a resposta. */
function stubCrops(write: () => Response) {
  const api = stubFakeApi({
    session: session(),
    permissions: ['configuracoes.gerenciar'],
    records: { [LIST_PATH]: page([{ id: '1', name: 'Soja', active: true }]) },
  });
  const fallback = globalThis.fetch;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
      (init?.method ?? 'GET') === 'POST' ? write() : fallback(input, init),
    ),
  );
  return api;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('cadastro auxiliar de culturas', () => {
  it('lista as entradas e leva do menu de Configurações ao cadastro', async () => {
    stubFakeApi({
      session: session(),
      permissions: ['configuracoes.gerenciar'],
      records: { [LIST_PATH]: page([{ id: '1', name: 'Soja', active: true }]) },
    });
    renderApp('/e/grand-vista');

    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Configurações' }));
    // O menu abre no primeiro cadastro em ordem alfabética; as Culturas estão a um clique.
    expect(await screen.findByRole('heading', { name: 'Aptidões' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Culturas' }));

    expect(await screen.findByRole('heading', { name: 'Culturas' })).toBeInTheDocument();
    expect(await screen.findByText('Soja')).toBeInTheDocument();
  });

  it('esconde o menu Configurações de quem não tem a permissão', async () => {
    stubFakeApi({ session: session() });
    renderApp('/e/grand-vista');

    await screen.findByRole('navigation');
    expect(screen.queryByRole('button', { name: 'Configurações' })).not.toBeInTheDocument();
  });

  it('mostra o 409 no diálogo sem fechá-lo', async () => {
    stubCrops(() =>
      json({ error: { code: 'conflict', message: 'Já existe uma entrada inativa com esse nome; reative-a.' } }, 409),
    );
    renderApp(LIST_PATH);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Nova cultura' }));
    await user.type(await screen.findByRole('textbox', { name: /Nome/ }), 'Soja');
    await user.click(screen.getByRole('button', { name: 'Salvar' }));

    expect(await screen.findByText('Já existe uma entrada inativa com esse nome; reative-a.')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('fecha o diálogo quando a criação passa', async () => {
    stubCrops(() => json({ id: '2', name: 'Milho', active: true }, 201));
    renderApp(LIST_PATH);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Nova cultura' }));
    await user.type(await screen.findByRole('textbox', { name: /Nome/ }), 'Milho');
    await user.click(screen.getByRole('button', { name: 'Salvar' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});

describe('cadastro auxiliar de status comercial', () => {
  const STATUS_PATH = '/e/grand-vista/settings/vocabularies/commercial-statuses';

  it('mostra o significado na linha e o significado sem edição no diálogo de renomear', async () => {
    stubFakeApi({
      session: session(),
      permissions: ['configuracoes.gerenciar'],
      records: {
        [STATUS_PATH]: page([{ id: '1', name: 'À venda', active: true, systemMeaning: 'available' } as never]),
      },
    });
    renderApp(STATUS_PATH);

    expect(await screen.findByText('Disponível')).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Renomear À venda' }));
    expect(await screen.findByDisplayValue('Disponível')).toHaveAttribute('readonly');
  });

  it('oferece a reordenação por botões e a grava com PUT /order', async () => {
    const calls = stubFakeApi({
      session: session(),
      permissions: ['configuracoes.gerenciar'],
      records: {
        [STATUS_PATH]: page([
          { id: '11111111-1111-4111-8111-111111111111', name: 'À venda', active: true, systemMeaning: 'available' } as never,
          { id: '22222222-2222-4222-8222-222222222222', name: 'Vendida', active: true, systemMeaning: 'sold' } as never,
        ]),
      },
    });
    renderApp(STATUS_PATH);

    const user = userEvent.setup();
    expect(await screen.findByRole('button', { name: 'Mover À venda para cima' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Mover À venda para baixo' }));
    await waitFor(() => expect(calls.requests.some((request) => request.method === 'PUT')).toBe(true));
    const put = calls.requests.find((request) => request.method === 'PUT');
    expect(put?.path).toBe(`${STATUS_PATH}/order`);
    expect(JSON.parse(String(put?.init?.body))).toEqual({
      ids: ['22222222-2222-4222-8222-222222222222', '11111111-1111-4111-8111-111111111111'],
    });
  });

  it('exige o significado ao criar', async () => {
    stubFakeApi({
      session: session(),
      permissions: ['configuracoes.gerenciar'],
      records: { [STATUS_PATH]: page([]) },
    });
    renderApp(STATUS_PATH);

    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Novo status comercial' }));
    await user.type(await screen.findByLabelText(/Nome/), 'Reservada');
    await user.click(screen.getByRole('button', { name: 'Salvar' }));
    expect(await screen.findByText('Escolha o significado.')).toBeInTheDocument();
  });
});

describe('marcação de cultura negociada em saca', () => {
  /** A lista com culturas marcadas e uma desmarcada, guardando o corpo de cada escrita. */
  function stubMarking(reply?: () => Response) {
    const writes: { method: string; body: unknown }[] = [];
    stubFakeApi({
      session: session(),
      permissions: ['configuracoes.gerenciar'],
      records: {
        [LIST_PATH]: page([
          { id: '1', name: 'Soja', active: true, tradedInBags: true, bagWeightKg: '60.00' },
          { id: '2', name: 'Pecuária', active: true, tradedInBags: false, bagWeightKg: '60.00' },
          { id: '4', name: 'Arroz', active: true, tradedInBags: true, bagWeightKg: '49.50' },
        ] as never),
      },
    });
    const fallback = globalThis.fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const method = init?.method ?? 'GET';
        if (method !== 'POST' && method !== 'PATCH') return fallback(input, init);
        writes.push({ method, body: JSON.parse(String(init?.body)) });
        return (
          reply?.() ??
          json({ id: '3', name: 'Sorgo', active: true, tradedInBags: false, bagWeightKg: '60.00' }, method === 'POST' ? 201 : 200)
        );
      }),
    );
    return writes;
  }

  const bags = () => screen.getByRole('checkbox', { name: 'Negociada em saca' });
  const weight = () => screen.getByRole('textbox', { name: 'Peso da saca' });
  const noWeight = () => expect(screen.queryByRole('textbox', { name: 'Peso da saca' })).not.toBeInTheDocument();

  const openEdit = async (name: string) => {
    const writes = stubMarking();
    renderApp(LIST_PATH);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: `Editar ${name}` }));
    return { writes, user };
  };
  const save = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole('button', { name: 'Salvar' }));
  const retype = async (user: ReturnType<typeof userEvent.setup>, value: string) => {
    await user.clear(weight());
    if (value) await user.type(weight(), value);
  };

  it('mostra a coluna na tabela, com o peso das marcadas', async () => {
    stubMarking();
    renderApp(LIST_PATH);

    expect(await screen.findByRole('columnheader', { name: 'Negociada em saca' })).toBeInTheDocument();
    expect(screen.getByRole('row', { name: /Soja/ })).toHaveTextContent('Sim, 60 kg');
    expect(screen.getByRole('row', { name: /Arroz/ })).toHaveTextContent('Sim, 49,5 kg');
    expect(screen.getByRole('row', { name: /Pecuária/ })).toHaveTextContent('Não');
    expect(screen.getByRole('row', { name: /Pecuária/ })).not.toHaveTextContent('kg');
    expect(screen.queryByRole('columnheader', { name: 'Peso da saca' })).not.toBeInTheDocument();
  });

  it('a cultura nova nasce marcada no diálogo e grava o que ficar', async () => {
    const writes = stubMarking();
    renderApp(LIST_PATH);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Nova cultura' }));
    await user.type(await screen.findByRole('textbox', { name: /Nome/ }), 'Sorgo');
    expect(bags()).toBeChecked();
    await user.click(bags());
    await user.click(screen.getByRole('button', { name: 'Salvar' }));

    await waitFor(() => expect(writes).toEqual([{ method: 'POST', body: { name: 'Sorgo', tradedInBags: false } }]));
  });

  it('a edição abre com a marcação gravada e a envia no PATCH', async () => {
    const writes = stubMarking();
    renderApp(LIST_PATH);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Editar Pecuária' }));
    expect(bags()).not.toBeChecked();
    await user.click(bags());
    await user.click(screen.getByRole('button', { name: 'Salvar' }));

    await waitFor(() => expect(writes).toEqual([{ method: 'PATCH', body: { name: 'Pecuária', tradedInBags: true } }]));
  });

  // Quem só corrige o nome não pode desfazer a marcação que outra pessoa mudou com o diálogo aberto.
  it('sem tocar na caixa, o PATCH não leva a marcação', async () => {
    const writes = stubMarking();
    renderApp(LIST_PATH);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Editar Soja' }));
    await user.type(screen.getByRole('textbox', { name: /Nome/ }), ' safrinha');
    await user.click(screen.getByRole('button', { name: 'Salvar' }));

    await waitFor(() => expect(writes).toEqual([{ method: 'PATCH', body: { name: 'Soja safrinha' } }]));
  });

  it('a caixa diz para que serve a marcação', async () => {
    stubMarking();
    renderApp(LIST_PATH);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Nova cultura' }));

    expect(await screen.findByRole('checkbox', { name: 'Negociada em saca' })).toHaveAccessibleDescription(
      'Só as marcadas podem ser cultura de referência da fazenda.',
    );
  });

  it('a ação é "Editar", e o diálogo se anuncia com o nome e a marcação', async () => {
    stubMarking();
    renderApp(LIST_PATH);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Editar Soja' }));

    const dialog = await screen.findByRole('dialog', { name: 'Editar cultura' });
    expect(dialog).toHaveAccessibleDescription('Informe o nome, se a cultura é negociada em saca e o peso da saca.');
  });

  it('a cultura nova traz 60 kg no campo do peso, que some com a caixa desmarcada', async () => {
    const writes = stubMarking();
    renderApp(LIST_PATH);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Nova cultura' }));
    await user.type(await screen.findByRole('textbox', { name: /Nome/ }), 'Sorgo');
    expect(weight()).toHaveValue('60');
    expect(weight()).toHaveAccessibleDescription('Não muda enquanto houver fazenda avaliada ou cotação desta cultura.');
    expect(screen.getByRole('dialog')).toHaveTextContent('kg');
    await user.click(bags());
    noWeight();
    await user.click(bags());
    await save(user);

    await waitFor(() =>
      expect(writes).toEqual([{ method: 'POST', body: { name: 'Sorgo', tradedInBags: true, bagWeightKg: '60' } }]),
    );
  });

  it('a edição abre com o peso gravado e só o leva no PATCH se mudou', async () => {
    const { writes, user } = await openEdit('Arroz');
    expect(weight()).toHaveValue('49,5');

    // apagar e redigitar o mesmo número não é mudar o peso
    await retype(user, '49,50');
    await save(user);

    await waitFor(() => expect(writes).toEqual([{ method: 'PATCH', body: { name: 'Arroz' } }]));
  });

  it('o peso mudado vai no PATCH', async () => {
    const { writes, user } = await openEdit('Soja');

    await retype(user, '50,25');
    await save(user);

    await waitFor(() => expect(writes).toEqual([{ method: 'PATCH', body: { name: 'Soja', bagWeightKg: '50.25' } }]));
  });

  // Sem isso "50.5" gravaria 50, o último número legível, num campo que depois trava.
  it('o ponto digitado no peso é a vírgula decimal', async () => {
    const { writes, user } = await openEdit('Soja');

    await retype(user, '50.5');
    expect(weight()).toHaveValue('50,5');
    await save(user);

    await waitFor(() => expect(writes).toEqual([{ method: 'PATCH', body: { name: 'Soja', bagWeightKg: '50.5' } }]));
  });

  // Desmarcar não apaga o peso gravado: o campo escondido não vai no pedido, nem o impede.
  it.each(['45', '0', ''])('desmarcada com "%s" no campo, o PATCH não leva o peso', async (typed) => {
    const { writes, user } = await openEdit('Arroz');

    await retype(user, typed);
    await user.click(bags());
    noWeight();
    await save(user);

    await waitFor(() => expect(writes).toEqual([{ method: 'PATCH', body: { name: 'Arroz', tradedInBags: false } }]));
  });

  it('marcar de novo mostra o peso gravado', async () => {
    const { user } = await openEdit('Arroz');

    await retype(user, '45');
    await user.click(bags());
    await user.click(bags());

    expect(weight()).toHaveValue('49,5');
  });

  it.each([
    ['', 'Informe o peso da saca.'],
    ['0', 'O peso da saca deve ser maior que zero.'],
  ])('com "%s" no peso, o erro fica no campo e nada é enviado', async (typed, message) => {
    const { writes, user } = await openEdit('Soja');

    await retype(user, typed);
    await save(user);

    await waitFor(() => expect(weight()).toHaveAccessibleDescription(message));
    expect(weight()).toBeInvalid();
    expect(writes).toEqual([]);
  });

  // Sem o peso gravado na mensagem, quem só queria o nome não saberia como salvá-lo.
  it('a recusa da trava aparece no campo do peso, com o peso gravado e o diálogo aberto', async () => {
    const message = 'O peso da saca não pode mudar: há fazenda avaliada em sacas ou cotação desta cultura.';
    stubMarking(() => json({ error: { code: 'conflict', message } }, 409));
    renderApp(LIST_PATH);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Editar Arroz' }));
    await retype(user, '50');
    await save(user);

    await waitFor(() => expect(weight()).toHaveAccessibleDescription(`${message} Volte para 49,5\u00a0kg para salvar o resto.`));
    expect(weight()).toBeInvalid();
    expect(weight()).toHaveFocus();
    expect(screen.getByRole('textbox', { name: /Nome/ })).not.toBeInvalid();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  // O formulário ainda tem o último peso legível: sem a barreira, gravaria um número que ninguém digitou.
  const unreadable = ['50 kg', '49..5', '1.000', '50.555'];
  const invalid = 'Peso da saca inválido.';
  const submitBy = async (user: ReturnType<typeof userEvent.setup>, way: string) =>
    way === 'Enter' ? user.keyboard('{Enter}') : save(user);
  const pasteWeight = async (user: ReturnType<typeof userEvent.setup>, text: string) => {
    await user.clear(weight());
    await user.paste(text);
  };

  describe.each(['Salvar', 'Enter'])('texto que o peso não lê, enviado por %s', (way) => {
    it.each(unreadable)('na edição, "%s" fica no campo com o erro e nada é enviado', async (text) => {
      const { writes, user } = await openEdit('Soja');

      await pasteWeight(user, text);
      await submitBy(user, way);

      await waitFor(() => expect(weight()).toHaveAccessibleDescription(invalid));
      expect(weight()).toBeInvalid();
      expect(weight()).toHaveValue(text.replaceAll('.', ','));
      expect(writes).toEqual([]);
    });

    it.each(unreadable)('na criação, "%s" fica no campo com o erro e nada é enviado', async (text) => {
      const writes = stubMarking();
      renderApp(LIST_PATH);
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: 'Nova cultura' }));
      await user.type(await screen.findByRole('textbox', { name: /Nome/ }), 'Sorgo');

      await pasteWeight(user, text);
      await submitBy(user, way);

      await waitFor(() => expect(weight()).toHaveAccessibleDescription(invalid));
      expect(writes).toEqual([]);
    });
  });

  // Voltar ao número que já estava no formulário não dispara mudança: o erro sai pela leitura do texto.
  it('corrigido o texto, o erro sai e o envio passa', async () => {
    const { writes, user } = await openEdit('Soja');

    await retype(user, '60 kg');
    await save(user);
    await waitFor(() => expect(weight()).toHaveAccessibleDescription(invalid));
    await user.type(weight(), '{Backspace}{Backspace}{Backspace}');

    expect(weight()).not.toBeInvalid();
    await save(user);
    await waitFor(() => expect(writes).toEqual([{ method: 'PATCH', body: { name: 'Soja' } }]));
  });

  it('o texto ilegível some com a caixa desmarcada e não barra o envio', async () => {
    const { writes, user } = await openEdit('Arroz');

    await retype(user, '50 kg');
    await user.click(bags());
    await user.click(bags());
    expect(weight()).toHaveValue('49,5');
    await save(user);

    await waitFor(() => expect(writes).toEqual([{ method: 'PATCH', body: { name: 'Arroz' } }]));
  });
});

describe('cadastro auxiliar de praças', () => {
  const POSTS_PATH = '/e/grand-vista/settings/vocabularies/trading-posts';

  it('o diálogo orienta a incluir a UF no nome (P29)', async () => {
    stubFakeApi({ session: session(), permissions: ['configuracoes.gerenciar'], records: { [POSTS_PATH]: page([]) } });
    renderApp(POSTS_PATH);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Nova praça' }));

    expect(await screen.findByRole('textbox', { name: /Nome/ })).toHaveAccessibleDescription(
      'Inclua a UF, como em Sorriso — MT. Há nomes repetidos entre estados.',
    );
    expect(screen.queryByRole('checkbox', { name: 'Negociada em saca' })).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Peso da saca' })).not.toBeInTheDocument();
  });

  it('a ação é "Editar", e o diálogo se anuncia com o nome e os municípios', async () => {
    stubFakeApi({
      session: session(),
      permissions: ['configuracoes.gerenciar'],
      records: { [POSTS_PATH]: page([{ id: '1', name: 'Jataí — GO', active: true }]) },
    });
    renderApp(POSTS_PATH);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Editar Jataí — GO' }));

    const dialog = await screen.findByRole('dialog', { name: 'Editar praça' });
    expect(dialog).toHaveAccessibleDescription('Informe o nome e os municípios atendidos.');
  });

  it('a orientação de UF continua no campo quando o nome repete (P29)', async () => {
    stubFakeApi({ session: session(), permissions: ['configuracoes.gerenciar'], records: { [POSTS_PATH]: page([]) } });
    const fallback = globalThis.fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
        init?.method === 'POST'
          ? json({ error: { code: 'conflict', message: 'Já existe uma entrada com esse nome.' } }, 409)
          : fallback(input, init),
      ),
    );
    renderApp(POSTS_PATH);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Nova praça' }));
    const name = await screen.findByRole('textbox', { name: /Nome/ });
    await user.type(name, 'Bom Jesus — GO');
    await user.click(screen.getByRole('button', { name: 'Salvar' }));

    await waitFor(() => expect(name).toBeInvalid());
    expect(name).toHaveAccessibleDescription(
      'Já existe uma entrada com esse nome. Inclua a UF, como em Sorriso — MT. Há nomes repetidos entre estados.',
    );
  });
});
