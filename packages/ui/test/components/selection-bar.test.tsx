// @vitest-environment jsdom
import '../support/dom.js';
import { render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Button, SelectionBar } from '../../src/index.js';

describe('SelectionBar', () => {
  it('é uma região com o resumo anunciado e as ações dentro', () => {
    render(
      <SelectionBar summary="8 selecionadas">
        <Button>Mover para…</Button>
        <Button>Cancelar</Button>
      </SelectionBar>,
    );
    const region = screen.getByRole('region', { name: 'Ações da seleção' });
    expect(within(region).getByRole('status')).toHaveTextContent('8 selecionadas');
    expect(within(region).getByRole('button', { name: 'Mover para…' })).toBeInTheDocument();
    expect(within(region).getByRole('button', { name: 'Cancelar' })).toBeInTheDocument();
  });

  it('é fixa na janela (`fixed`), não `sticky`: o cartão da seção tem `overflow-hidden` e a prenderia ao próprio fim', () => {
    render(<SelectionBar summary="1 selecionada">{null}</SelectionBar>);
    const region = screen.getByRole('region', { name: 'Ações da seleção' });
    expect(region).toHaveClass('fixed');
    expect(region).not.toHaveClass('sticky');
  });

  it('"Selecionar todas" e "Limpar" ficam ao lado do resumo, só quando há handler', async () => {
    const onSelectAll = vi.fn();
    const onClear = vi.fn();
    const { rerender } = render(
      <SelectionBar summary="Nenhuma selecionada" onSelectAll={onSelectAll}>
        {null}
      </SelectionBar>,
    );
    expect(screen.queryByRole('button', { name: 'Limpar' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Selecionar todas' }));
    expect(onSelectAll).toHaveBeenCalledOnce();

    rerender(
      <SelectionBar summary="2 selecionadas" onSelectAll={onSelectAll} onClear={onClear} selectAllLabel="Selecionar todos">
        {null}
      </SelectionBar>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Limpar' }));
    expect(onClear).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'Selecionar todos' })).toBeInTheDocument();
  });

  it('o foco passa de um ao outro quando o acionado some: tudo selecionado só oferece limpar', async () => {
    function Bar() {
      const [count, setCount] = useState(0);
      const total = 3;
      return (
        <SelectionBar
          summary={`${count} de ${total}`}
          onSelectAll={count < total ? () => setCount(total) : undefined}
          onClear={count > 0 ? () => setCount(0) : undefined}
        >
          {null}
        </SelectionBar>
      );
    }
    render(<Bar />);
    screen.getByRole('button', { name: 'Selecionar todas' }).focus();
    await userEvent.keyboard('{Enter}');
    expect(screen.queryByRole('button', { name: 'Selecionar todas' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Limpar' })).toHaveFocus();

    await userEvent.keyboard('{Enter}');
    expect(screen.getByRole('button', { name: 'Selecionar todas' })).toHaveFocus();
  });
});
