import type { Meta, StoryObj } from '@storybook/react-vite';
import { fn } from 'storybook/test';
import { Button, SelectionBar } from '../src/index.js';
import { constrained } from './support/layout.js';

const meta = {
  title: 'Dados/SelectionBar',
  component: SelectionBar,
  args: { summary: '8 selecionadas', children: null },
  decorators: [constrained('xl')],
} satisfies Meta<typeof SelectionBar>;

export default meta;
type Story = StoryObj<typeof meta>;

/**
 * O resumo à esquerda, com "Selecionar todas · Limpar", e as ações da seleção à direita, com a ação que
 * não se desfaz em `danger`.
 */
export const Padrao: Story = {
  name: 'Padrão',
  args: { onSelectAll: fn(), onClear: fn() },
  render: (args) => (
    <SelectionBar {...args}>
      <Button variant="secondary" icon="arrow-right" onClick={fn()}>
        Mover para…
      </Button>
      <Button variant="danger" icon="trash-2" onClick={fn()}>
        Remover
      </Button>
      <Button variant="ghost" onClick={fn()}>
        Cancelar
      </Button>
    </SelectionBar>
  ),
};

/** Sem nada marcado, as ações da seleção ficam desabilitadas, não há "Limpar" e só o "Cancelar" age. */
export const SemSelecao: Story = {
  name: 'Sem seleção',
  args: { summary: 'Nenhuma selecionada', children: null, onSelectAll: fn() },
  render: (args) => (
    <SelectionBar {...args}>
      <Button variant="secondary" icon="arrow-right" disabled>
        Mover para…
      </Button>
      <Button variant="danger" icon="trash-2" disabled>
        Remover
      </Button>
      <Button variant="ghost" onClick={fn()}>
        Cancelar
      </Button>
    </SelectionBar>
  ),
};
