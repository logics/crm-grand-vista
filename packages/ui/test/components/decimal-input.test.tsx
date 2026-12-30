// @vitest-environment jsdom
import '../support/dom.js';
import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { DecimalInput } from '../../src/index.js';

describe('DecimalInput', () => {
  it('mostra o sufixo e entrega o decimal canônico, arredondado em `scale` casas', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<DecimalInput aria-label="Sacas" suffix="sacas" scale={2} onChange={onChange} />);
    const input = screen.getByRole('textbox', { name: 'Sacas' });
    expect(screen.getByText('sacas')).toBeInTheDocument();
    await user.type(input, '7.000,129');
    expect(onChange).toHaveBeenLastCalledWith('7000.13');
    await user.tab();
    expect(input).toHaveValue('7.000,13');
  });

  it('valor do banco aparece em pt-BR, só com as casas que tem', () => {
    render(<DecimalInput aria-label="Sacas" value="7000.5000" />);
    expect(screen.getByRole('textbox', { name: 'Sacas' })).toHaveValue('7.000,5');
  });

  it('com `dotAsDecimal`, o ponto digitado vira a vírgula decimal', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<DecimalInput aria-label="Peso" scale={2} dotAsDecimal onChange={onChange} />);
    const input = screen.getByRole('textbox', { name: 'Peso' });
    await user.type(input, '49.5');
    expect(input).toHaveValue('49,5');
    expect(onChange).toHaveBeenLastCalledWith('49.5');
  });

  it('com `dotAsDecimal`, o milhar não leva ponto, que a próxima tecla leria como decimal', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<DecimalInput aria-label="Peso" scale={2} dotAsDecimal defaultValue="1200" onChange={onChange} />);
    const input = screen.getByRole('textbox', { name: 'Peso' });
    expect(input).toHaveValue('1200');
    await user.type(input, '{Backspace}');
    expect(onChange).toHaveBeenLastCalledWith('120');
  });

  // Quem usa precisa barrar o envio: o valor entregue continua sendo o último legível.
  it.each(['50 kg', '49..5', '1.000', '50.555'])('com `dotAsDecimal`, "%s" é ilegível e fica no campo', async (typed) => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const onUnreadableChange = vi.fn();
    render(<DecimalInput aria-label="Peso" scale={2} dotAsDecimal onChange={onChange} onUnreadableChange={onUnreadableChange} />);
    const input = screen.getByRole('textbox', { name: 'Peso' });
    await user.click(input);
    await user.paste(typed);
    await user.tab();
    expect(input).toHaveValue(typed.replaceAll('.', ','));
    expect(input).toBeInvalid();
    expect(onUnreadableChange.mock.calls).toEqual([[true]]);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('com `dotAsDecimal`, o texto corrigido volta a valer', async () => {
    const user = userEvent.setup();
    const onUnreadableChange = vi.fn();
    render(<DecimalInput aria-label="Peso" scale={2} dotAsDecimal onUnreadableChange={onUnreadableChange} />);
    const input = screen.getByRole('textbox', { name: 'Peso' });
    await user.type(input, '50,555{Backspace}');
    expect(input).not.toBeInvalid();
    expect(onUnreadableChange.mock.calls).toEqual([[true], [false]]);
  });

  it('sem `dotAsDecimal`, as casas a mais arredondam e o texto ilegível sai com o foco', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<DecimalInput aria-label="Sacas" scale={2} onChange={onChange} />);
    const input = screen.getByRole('textbox', { name: 'Sacas' });
    await user.type(input, '50,555');
    expect(onChange).toHaveBeenLastCalledWith('50.56');
    await user.type(input, ' kg');
    await user.tab();
    expect(input).toHaveValue('50,56');
    expect(input).not.toBeInvalid();
  });

  it('campo limpo entrega null', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<DecimalInput aria-label="Sacas" defaultValue="10" onChange={onChange} />);
    await user.clear(screen.getByRole('textbox', { name: 'Sacas' }));
    expect(onChange).toHaveBeenLastCalledWith(null);
  });
});
