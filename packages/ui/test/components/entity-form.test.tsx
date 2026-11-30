// @vitest-environment jsdom
import '../support/dom.js';
import { render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  EntityForm,
  type EntityFormProps,
  type EntityFormSection,
  FormSubmitError,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../src/index.js';

const farmSchema = z.object({
  name: z.string().min(1),
  state: z.string().min(1, 'Escolha um estado'),
  area: z.coerce.number().positive(),
  notes: z.string().optional(),
});

type FarmInput = z.input<typeof farmSchema>;

const defaultValues: FarmInput = { name: '', state: '', area: '', notes: '' };
const filled: FarmInput = { name: 'Fazenda Três Barras', state: 'mg', area: '1240', notes: '' };

const sections: EntityFormSection<FarmInput>[] = [
  {
    title: 'Identificação',
    description: 'Como a fazenda aparece nas listas.',
    fields: [
      { name: 'name', label: 'Nome da fazenda', render: (field) => <Input {...field} /> },
      {
        name: 'state',
        label: 'Estado',
        render: ({ ref, value, onChange, onBlur }) => (
          <Select value={String(value)} onValueChange={onChange}>
            <SelectTrigger ref={ref} onBlur={onBlur}>
              <SelectValue placeholder="Selecione" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="mg">Minas Gerais</SelectItem>
            </SelectContent>
          </Select>
        ),
      },
    ],
  },
  {
    title: 'Área',
    fields: [
      {
        name: 'area',
        label: 'Área total',
        hint: 'Em hectares',
        render: (field) => <Input {...field} value={String(field.value)} suffix="ha" />,
      },
      { name: 'notes', label: 'Observações', colSpan: 2, render: (field) => <Input {...field} /> },
    ],
  },
];

describe('EntityForm: seções ancoradas', () => {
  const anchoredSections = sections.map((section, index) => ({ ...section, id: index === 0 ? 'identificacao' : 'area' }));

  it('dá o id à seção e um índice de âncoras no topo', () => {
    render(
      <EntityForm schema={farmSchema} defaultValues={filled} sections={anchoredSections} onSubmit={vi.fn()} onCancel={vi.fn()} />,
    );
    const nav = screen.getByRole('navigation', { name: 'Seções do formulário' });
    expect(
      within(nav)
        .getAllByRole('link')
        .map((link) => [link.textContent, link.getAttribute('href')]),
    ).toEqual([
      ['Identificação', '#identificacao'],
      ['Área', '#area'],
    ]);
    expect(document.getElementById('area')).toBe(screen.getByRole('region', { name: 'Área' }));
  });

  it('sem âncoras, sem índice', () => {
    render(<EntityForm schema={farmSchema} defaultValues={filled} sections={sections} onSubmit={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  });
});

describe('EntityForm: âncora de seção (focusSection)', () => {
  const anchoredSections = sections.map((section, index) => ({ ...section, id: index === 0 ? 'identificacao' : 'area' }));
  const collapsedSections = anchoredSections.map((section, index) => ({ ...section, collapsed: index === 1 }));

  function renderAnchored(props: Partial<EntityFormProps<typeof farmSchema>> = {}, list = anchoredSections) {
    const element = (extra: Partial<EntityFormProps<typeof farmSchema>>) => (
      <EntityForm
        schema={farmSchema}
        defaultValues={filled}
        sections={list}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
        {...props}
        {...extra}
      />
    );
    const view = render(element({}));
    return { ...view, element };
  }

  afterEach(() => {
    vi.restoreAllMocks();
    window.history.replaceState(null, '', '/');
  });

  it('rola até a seção e foca o primeiro campo dela', () => {
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');
    renderAnchored({ focusSection: 'area' });
    expect(screen.getByLabelText(/Área total/)).toHaveFocus();
    // o foco é repetido no render logo após o commit; todas as rolagens vão ao mesmo card
    expect(scroll).toHaveBeenCalled();
    expect(new Set(scroll.mock.contexts)).toEqual(new Set([document.getElementById('area')]));
  });

  it('abre a seção recolhida e foca o primeiro campo dela', () => {
    renderAnchored({ focusSection: 'area' }, collapsedSections);
    expect(screen.getByRole('button', { name: 'Recolher' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByLabelText(/Área total/)).toHaveFocus();
  });

  it('id inexistente: sem erro, sem foco e sem rolagem', () => {
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');
    renderAnchored({ focusSection: 'nao-existe' });
    expect(document.body).toHaveFocus();
    expect(scroll).not.toHaveBeenCalled();
  });

  it('um re-render não devolve o foco à seção', async () => {
    const user = userEvent.setup();
    const { rerender, element } = renderAnchored({ focusSection: 'area' });
    await user.type(screen.getByRole('textbox', { name: /Nome da fazenda/ }), 'x');
    rerender(element({}));
    expect(screen.getByRole('textbox', { name: /Nome da fazenda/ })).toHaveFocus();
  });

  it('o clique na âncora do índice abre a seção e foca o primeiro campo', async () => {
    const user = userEvent.setup();
    renderAnchored({}, collapsedSections);
    await user.click(screen.getByRole('link', { name: 'Área' }));
    expect(screen.getByRole('button', { name: 'Recolher' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByLabelText(/Área total/)).toHaveFocus();
  });

  it('o clique no índice cancela a navegação nativa (que roubaria o foco), grava o hash e foca o campo', async () => {
    const user = userEvent.setup();
    // estado que o data router grava em cada entrada
    const routerState = { usr: null, key: 'k1', idx: 3 };
    window.history.replaceState(routerState, '');
    const pushState = vi.spyOn(window.history, 'pushState');
    renderAnchored({}, collapsedSections);
    const prevented: boolean[] = [];
    const record = (event: Event) => prevented.push(event.defaultPrevented);
    // o document ouve depois do React (que escuta na raiz): vê o estado final do evento
    document.addEventListener('click', record);
    try {
      await user.click(screen.getByRole('link', { name: 'Área' }));
    } finally {
      document.removeEventListener('click', record);
    }
    expect(prevented).toEqual([true]);
    // preserva o estado do router (`usr`, `key`, `idx`), senão o `useBlocker` não reconhece a entrada
    expect(pushState).toHaveBeenCalledWith(routerState, '', '#area');
    expect(window.location.hash).toBe('#area');
    expect(screen.getByLabelText(/Área total/)).toHaveFocus();
  });

  it('primeiro campo desabilitado: o foco vai ao próximo controle habilitado do corpo', async () => {
    const user = userEvent.setup();
    const disabledFirst: typeof anchoredSections = [
      anchoredSections[0]!,
      {
        id: 'area',
        title: 'Área',
        fields: [
          { name: 'area' as const, label: 'Área total', render: () => <Input disabled /> },
          { name: 'notes' as const, label: 'Outro', render: () => <input aria-label="Outro habilitado" /> },
        ],
      },
    ];
    renderAnchored({}, disabledFirst);
    await user.click(screen.getByRole('link', { name: 'Área' }));
    expect(screen.getByRole('textbox', { name: 'Outro habilitado' })).toHaveFocus();
  });

  it('seção recolhida cujo campo não liga o rótulo: foca o controle do corpo, não o botão do cabeçalho', async () => {
    const user = userEvent.setup();
    const unlabeled = [
      anchoredSections[0]!,
      {
        id: 'area',
        title: 'Área',
        collapsed: true,
        fields: [{ name: 'area' as const, label: 'Área total', render: () => <input aria-label="Área sem id" /> }],
      },
    ];
    renderAnchored({}, unlabeled);
    await user.click(screen.getByRole('link', { name: 'Área' }));
    expect(screen.getByRole('textbox', { name: 'Área sem id' })).toHaveFocus();
  });
});

function renderForm(props: Partial<EntityFormProps<typeof farmSchema>> = {}) {
  const onSubmit = props.onSubmit ?? vi.fn();
  const onCancel = props.onCancel ?? vi.fn();
  render(
    <EntityForm
      aria-label="Cadastro de fazenda"
      schema={farmSchema}
      defaultValues={defaultValues}
      sections={sections}
      {...props}
      onSubmit={onSubmit}
      onCancel={onCancel}
    />,
  );
  return { onSubmit, onCancel, user: userEvent.setup() };
}

const save = () => screen.getByRole('button', { name: 'Salvar' });

describe('EntityForm', () => {
  it('cada seção é uma região com título, e cada campo é nomeado pelo rótulo e descrito pela dica', () => {
    renderForm();
    const identification = screen.getByRole('region', { name: 'Identificação' });
    expect(within(identification).getByRole('textbox', { name: 'Nome da fazenda' })).toBeInTheDocument();
    expect(within(identification).getByText('Como a fazenda aparece nas listas.')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Área total' })).toHaveAccessibleDescription('Em hectares');
  });

  it('obrigatório vem do schema: o opcional não é marcado', () => {
    renderForm();
    expect(screen.getByRole('textbox', { name: 'Nome da fazenda' })).toHaveAttribute('aria-required', 'true');
    expect(screen.getByRole('combobox', { name: 'Estado' })).toHaveAttribute('aria-required', 'true');
    expect(screen.getByRole('textbox', { name: 'Observações' })).not.toHaveAttribute('aria-required');
  });

  it('valida pelo schema: marca cada campo inválido com a mensagem em pt-BR e não envia', async () => {
    const { onSubmit, user } = renderForm();
    await user.click(save());

    const name = screen.getByRole('textbox', { name: 'Nome da fazenda' });
    expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(name).toHaveAccessibleDescription('Campo obrigatório');
    // a mensagem declarada no schema vence a padrão
    expect(screen.getByRole('combobox', { name: 'Estado' })).toHaveAccessibleDescription('Escolha um estado');
    expect(screen.getByRole('textbox', { name: 'Área total' })).toHaveAccessibleDescription('Campo obrigatório');
    expect(screen.getByRole('textbox', { name: 'Observações' })).not.toHaveAttribute('aria-invalid');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('erro que não é de campo vazio sai na mensagem do zod em pt-BR', async () => {
    const { user } = renderForm();
    await user.type(screen.getByRole('textbox', { name: 'Área total' }), '-3');
    await user.click(save());
    expect(screen.getByRole('textbox', { name: 'Área total' })).toHaveAccessibleDescription(
      'Pequeno demais: esperava que o número fosse > 0',
    );
  });

  it('o foco vai para o primeiro campo inválido', async () => {
    const { user } = renderForm();
    await user.type(screen.getByRole('textbox', { name: 'Nome da fazenda' }), 'Fazenda Três Barras');
    await user.click(save());
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Estado' })).toHaveFocus());
  });

  it('corrigido o campo, o erro some e envia os valores convertidos pelo schema', async () => {
    const { onSubmit, user } = renderForm({
      defaultValues: { name: 'Fazenda Três Barras', state: 'mg', area: '', notes: '' },
    });
    await user.click(save());
    const area = screen.getByRole('textbox', { name: 'Área total' });
    await user.type(area, '1240');
    expect(area).not.toHaveAttribute('aria-invalid');
    await user.click(save());
    expect(onSubmit).toHaveBeenCalledWith({ name: 'Fazenda Três Barras', state: 'mg', area: 1240, notes: '' });
  });

  it('enquanto envia, "Salvar" fica desabilitado; ao terminar, volta', async () => {
    let finish!: () => void;
    const onSubmit = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const { user } = renderForm({
      onSubmit,
      defaultValues: { name: 'Fazenda Três Barras', state: 'mg', area: '1240', notes: '' },
    });
    await user.click(save());
    expect(save()).toBeDisabled();
    expect(screen.getByRole('form', { name: 'Cadastro de fazenda' })).toHaveAttribute('aria-busy', 'true');
    finish();
    await waitFor(() => expect(save()).toBeEnabled());
  });

  it('erro do servidor aparece no topo e marca os campos que ele apontar, focando o primeiro', async () => {
    const onSubmit = vi
      .fn()
      .mockRejectedValue(new FormSubmitError('Já existe uma fazenda com esse nome.', { name: 'Nome em uso nesta empresa' }));
    const { user } = renderForm({
      onSubmit,
      defaultValues: { name: 'Fazenda Três Barras', state: 'mg', area: '1240', notes: '' },
    });
    await user.click(save());

    expect(await screen.findByRole('alert')).toHaveTextContent('Já existe uma fazenda com esse nome.');
    const name = screen.getByRole('textbox', { name: 'Nome da fazenda' });
    expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(name).toHaveAccessibleDescription('Nome em uso nesta empresa');
    expect(name).toHaveFocus();
    expect(save()).toBeEnabled();
  });

  it('rejeição qualquer vira uma mensagem genérica em pt-BR, sem vazar o texto técnico', async () => {
    const onSubmit = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    const { user } = renderForm({
      onSubmit,
      defaultValues: { name: 'Fazenda Três Barras', state: 'mg', area: '1240', notes: '' },
    });
    await user.click(save());
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Não foi possível salvar. Tente de novo.');
    expect(alert).not.toHaveTextContent('Failed to fetch');
  });

  it('o erro geral some ao enviar de novo', async () => {
    const onSubmit = vi
      .fn()
      .mockRejectedValueOnce(new FormSubmitError('Sem conexão com o servidor.'))
      .mockResolvedValue(undefined);
    const { user } = renderForm({
      onSubmit,
      defaultValues: { name: 'Fazenda Três Barras', state: 'mg', area: '1240', notes: '' },
    });
    await user.click(save());
    await screen.findByRole('alert');
    await user.click(save());
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('sem campo apontado, o foco vai para o erro geral', async () => {
    const onSubmit = vi.fn().mockRejectedValue(new FormSubmitError('Sem conexão com o servidor.'));
    const { user } = renderForm({ onSubmit, defaultValues: filled });
    await user.click(save());
    await waitFor(() => expect(screen.getByRole('alert')).toHaveFocus());
  });

  it('erro do servidor para campo fora do formulário entra no erro geral', async () => {
    const onSubmit = vi
      .fn()
      .mockRejectedValue(new FormSubmitError('Corrija os dados.', { name: 'Nome em uso', tenant: 'Empresa inativa' }));
    const { user } = renderForm({ onSubmit, defaultValues: filled });
    await user.click(save());
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Corrija os dados.');
    expect(alert).toHaveTextContent('Empresa inativa');
    expect(alert).not.toHaveTextContent('Nome em uso');
  });

  it('depois de salvar, o formulário fica limpo: cancelar sai sem aviso', async () => {
    const { onCancel, user } = renderForm();
    await user.type(screen.getByRole('textbox', { name: 'Nome da fazenda' }), 'Fazenda');
    await user.click(screen.getByRole('combobox', { name: 'Estado' }));
    await user.click(screen.getByRole('option', { name: 'Minas Gerais' }));
    await user.type(screen.getByRole('textbox', { name: 'Área total' }), '1240');
    await user.click(save());
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onCancel).toHaveBeenCalledOnce();
    expect(screen.getByRole('textbox', { name: 'Nome da fazenda' })).toHaveValue('Fazenda');
  });

  it('cancelar com o formulário limpo sai direto', async () => {
    const { onCancel, user } = renderForm();
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(onCancel).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('cancelar com alterações pede confirmação: continuar editando mantém, descartar sai', async () => {
    const { onCancel, user } = renderForm();
    await user.type(screen.getByRole('textbox', { name: 'Nome da fazenda' }), 'Fazenda');
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));

    const dialog = screen.getByRole('dialog', { name: 'Descartar alterações?' });
    await user.click(within(dialog).getByRole('button', { name: 'Continuar editando' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onCancel).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox', { name: 'Nome da fazenda' })).toHaveValue('Fazenda');

    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Descartar' }));
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it('o aviso de saída fecha com Escape, sem descartar', async () => {
    const { onCancel, user } = renderForm();
    await user.type(screen.getByRole('textbox', { name: 'Nome da fazenda' }), 'Fazenda');
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('envia pelo teclado, com Enter num campo', async () => {
    const { onSubmit, user } = renderForm({
      defaultValues: { name: 'Fazenda Três Barras', state: 'mg', area: '1240', notes: '' },
    });
    await user.type(screen.getByRole('textbox', { name: 'Observações' }), 'Sede reformada{Enter}');
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it('o rótulo do envio é configurável, começando pelo verbo', () => {
    renderForm({ submitLabel: 'Cadastrar fazenda' });
    expect(screen.getByRole('button', { name: 'Cadastrar fazenda' })).toHaveAttribute('type', 'submit');
  });

  describe('seção recolhida', () => {
    const collapsible = sections.map((section, index) => ({ ...section, id: `s${index}`, collapsed: index === 1 }));

    it('nasce recolhida, abre no clique e a barra de ações fica fixa', async () => {
      const user = userEvent.setup();
      render(
        <EntityForm
          schema={farmSchema}
          defaultValues={defaultValues}
          sections={collapsible}
          onSubmit={vi.fn()}
          onCancel={vi.fn()}
        />,
      );
      const toggle = screen.getAllByRole('button', { name: 'Preencher' })[0]!;
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await user.click(toggle);
      expect(screen.getByRole('button', { name: 'Recolher' })).toHaveAttribute('aria-expanded', 'true');
      const dock = screen.getByRole('button', { name: 'Cancelar' }).closest('[data-slot=entity-form-actions]');
      expect(dock).toHaveClass('sticky');
      expect(dock).not.toHaveClass('-mx-1');
    });

    it('abre sozinha quando um campo dela tem erro', async () => {
      const user = userEvent.setup();
      render(
        <EntityForm
          schema={farmSchema}
          defaultValues={defaultValues}
          sections={collapsible}
          onSubmit={vi.fn()}
          onCancel={vi.fn()}
        />,
      );
      await user.click(screen.getByRole('button', { name: 'Salvar' }));
      await waitFor(() => expect(screen.getByRole('button', { name: 'Recolher' })).toBeInTheDocument());
    });

    it('avisa na barra de ações quando há alterações não salvas', async () => {
      const user = userEvent.setup();
      render(
        <EntityForm
          schema={farmSchema}
          defaultValues={defaultValues}
          sections={sections}
          onSubmit={vi.fn()}
          onCancel={vi.fn()}
        />,
      );
      expect(screen.queryByText('Alterações não salvas')).not.toBeInTheDocument();
      await user.type(screen.getByRole('textbox', { name: /Nome da fazenda/ }), 'Três Barras');
      expect(await screen.findByText('Alterações não salvas')).toBeInTheDocument();
    });
  });
});
