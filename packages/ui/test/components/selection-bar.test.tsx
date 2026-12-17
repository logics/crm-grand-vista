// @vitest-environment jsdom
import '../support/dom.js';
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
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
});
