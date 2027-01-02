// @vitest-environment jsdom
import '../support/dom.js';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import { DatePicker, type DatePickerProblem, Dialog, DialogContent, DialogTitle, Field } from '../../src/index.js';
import { classesWithoutCss } from '../support/classes.js';
import { compileStyles } from '../support/tailwind.js';

function Controlled({ initial = null }: { initial?: string | null }) {
  const [value, setValue] = useState<string | null>(initial);
  return (
    <>
      <DatePicker aria-label="Data" today="2026-10-20" value={value} onChange={setValue} />
      <output aria-label="valor">{JSON.stringify(value)}</output>
    </>
  );
}

const field = () => screen.getByRole('textbox', { name: 'Data' });
const value = () => screen.getByLabelText('valor').textContent;
// âncora no número: sem ela, "5 de outubro" também casa com "15 de outubro"
const day = (label: RegExp) => screen.getByRole('button', { name: new RegExp(`(?:^|\\D)${label.source}`) });

describe('DatePicker', () => {
  it('mostra o dia no formato dd/mm/aaaa', () => {
    render(<DatePicker aria-label="Data" defaultValue="2026-10-05" />);
    expect(field()).toHaveValue('05/10/2026');
    expect(field()).toHaveAttribute('placeholder', 'dd/mm/aaaa');
  });

  it('digitar só os dígitos entrega o dia em aaaa-mm-dd só quando completo', async () => {
    const user = userEvent.setup();
    render(<Controlled />);
    await user.type(field(), '0510202');
    expect(value()).toBe('null');
    await user.type(field(), '6');
    expect(field()).toHaveValue('05/10/2026');
    expect(value()).toBe('"2026-10-05"');
  });

  it('um clique no calendário escolhe o dia, fecha e devolve o foco ao campo', async () => {
    const user = userEvent.setup();
    render(<Controlled />);
    await user.click(field());
    expect(screen.getByRole('dialog', { name: 'Escolher data' })).toBeInTheDocument();
    expect(screen.getAllByRole('grid')).toHaveLength(1);
    await user.click(day(/9 de outubro de 2026/));
    expect(value()).toBe('"2026-10-09"');
    expect(field()).toHaveValue('09/10/2026');
    expect(field()).toHaveFocus();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('começa vazio: não preenche o campo com o dia de hoje', () => {
    const onChange = vi.fn();
    render(<DatePicker aria-label="Data" today="2026-10-20" onChange={onChange} />);
    expect(field()).toHaveValue('');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('com o campo vazio, abre no mês do `today` informado e o destaca', async () => {
    const user = userEvent.setup();
    render(<DatePicker aria-label="Data" today="2027-01-05" />);
    await user.click(field());
    expect(screen.getByRole('grid', { name: /janeiro.*2027/i })).toBeInTheDocument();
    expect(day(/5 de janeiro de 2027/)).toHaveAttribute('data-today');
  });

  it('segue o valor controlado quando o formulário o troca, inclusive o mês do calendário', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<DatePicker aria-label="Data" value="2026-10-05" />);
    rerender(<DatePicker aria-label="Data" value="2027-02-18" />);
    expect(field()).toHaveValue('18/02/2027');
    await user.click(field());
    expect(day(/18 de fevereiro de 2027/)).toHaveAttribute('data-selected-single');
    rerender(<DatePicker aria-label="Data" value="" />);
    expect(field()).toHaveValue('');
  });

  it('o calendário reaberto mostra o dia digitado', async () => {
    const user = userEvent.setup();
    render(<Controlled initial="2026-10-14" />);
    await user.click(field());
    await user.clear(field());
    await user.type(field(), '05102026');
    await user.click(field());
    expect(day(/5 de outubro de 2026/)).toHaveAttribute('data-selected-single');
    expect(day(/14 de outubro de 2026/)).not.toHaveAttribute('data-selected-single');
  });

  it('mês navegado sem escolher é descartado ao fechar', async () => {
    const user = userEvent.setup();
    render(<Controlled initial="2026-10-05" />);
    await user.click(field());
    await user.click(screen.getByRole('button', { name: 'Ir para o próximo mês' }));
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Abrir calendário' }));
    expect(screen.getByRole('grid', { name: /outubro.*2026/i })).toBeInTheDocument();
  });

  it('apagar o texto e o botão de limpar entregam null', async () => {
    const user = userEvent.setup();
    render(<Controlled initial="2026-10-05" />);
    await user.clear(field());
    expect(value()).toBe('null');
    await user.type(field(), '09102026');
    await user.click(screen.getByRole('button', { name: 'Limpar data' }));
    expect(value()).toBe('null');
    expect(field()).toHaveValue('');
    expect(field()).toHaveFocus();
    expect(screen.queryByRole('button', { name: 'Limpar data' })).not.toBeInTheDocument();
  });

  it('fora de min e max não se escolhe no calendário nem se digita; as pontas valem', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<DatePicker aria-label="Data" min="2026-10-10" max="2026-10-20" today="2026-10-15" onChange={onChange} />);
    await user.click(field());
    expect(day(/9 de outubro de 2026/)).toBeDisabled();
    expect(day(/21 de outubro de 2026/)).toBeDisabled();
    expect(day(/10 de outubro de 2026/)).toBeEnabled();
    await user.type(field(), '21102026');
    expect(onChange).not.toHaveBeenCalled();
    expect(field()).toHaveAttribute('aria-invalid', 'true');
    await user.clear(field());
    await user.type(field(), '20102026');
    expect(onChange).toHaveBeenCalledExactlyOnceWith('2026-10-20');
  });

  it('valor de fora que não serve aparece marcado como inválido', () => {
    const { rerender } = render(<DatePicker aria-label="Data" value="2026-10-25" max="2026-10-20" />);
    expect(field()).toHaveAttribute('aria-invalid', 'true');
    rerender(<DatePicker aria-label="Data" value="2026-02-30" />);
    expect(field()).toHaveAttribute('aria-invalid', 'true');
  });

  it('seta para baixo leva o foco ao calendário; Esc fecha e devolve o foco ao campo', async () => {
    const user = userEvent.setup();
    render(<Controlled initial="2026-10-14" />);
    field().focus();
    await user.keyboard('{ArrowDown}');
    expect(day(/14 de outubro de 2026/)).toHaveFocus();
    await user.keyboard('{ArrowRight}{Enter}');
    expect(value()).toBe('"2026-10-15"');
    expect(field()).toHaveFocus();
    await user.keyboard('{ArrowDown}{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(field()).toHaveFocus();
  });

  it('o onBlur só avisa quando o foco sai do campo e do calendário', async () => {
    const user = userEvent.setup();
    const onBlur = vi.fn();
    render(
      <>
        <DatePicker aria-label="Data" onBlur={onBlur} />
        <button type="button">fora</button>
      </>,
    );
    await user.click(field());
    await user.tab();
    expect(screen.getByRole('button', { name: 'Fechar calendário' })).toHaveFocus();
    expect(onBlur).not.toHaveBeenCalled();
    await user.tab();
    expect(screen.getByRole('button', { name: 'fora' })).toHaveFocus();
    expect(onBlur).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('o foco que sai de dentro do calendário também avisa o onBlur, e escolher o dia não', async () => {
    const user = userEvent.setup();
    const onBlur = vi.fn();
    render(
      <>
        <DatePicker aria-label="Data" defaultValue="2026-10-14" onBlur={onBlur} />
        <button type="button">fora</button>
      </>,
    );
    await user.click(field());
    await user.click(day(/9 de outubro de 2026/));
    expect(onBlur).not.toHaveBeenCalled();
    await user.keyboard('{ArrowDown}');
    await user.click(screen.getByRole('button', { name: 'Ir para o próximo mês' }));
    expect(onBlur).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'fora' }));
    expect(onBlur).toHaveBeenCalledOnce();
  });

  it.each(['31022027', '21012027', '3'])('Enter com "%s" no campo não envia o formulário e o texto fica', async (typed) => {
    const user = userEvent.setup();
    const onSubmit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <DatePicker aria-label="Data" defaultValue="2026-12-29" max="2027-01-20" />
        <button type="submit">Salvar</button>
      </form>,
    );
    await user.tripleClick(field());
    await user.keyboard(typed);
    const shown = (field() as HTMLInputElement).value;
    await user.keyboard('{Enter}{Enter}');
    expect(onSubmit).not.toHaveBeenCalled();
    expect(field()).toHaveValue(shown);
    expect(field()).toHaveAttribute('aria-invalid', 'true');
    await user.tripleClick(field());
    await user.keyboard('05012027{Enter}');
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it.each([
    ['min', { min: '2027-03-10' }, /março.*2027/i],
    ['max', { max: '2026-08-20' }, /agosto.*2026/i],
  ])('vazio e com `%s` longe de hoje, abre num mês com dia escolhível', async (_, limits, month) => {
    const user = userEvent.setup();
    render(<DatePicker aria-label="Data" today="2026-10-15" {...limits} />);
    await user.click(field());
    expect(screen.getByRole('grid', { name: month })).toBeInTheDocument();
  });

  it('desabilitado: não abre, não se digita e não se limpa', async () => {
    const user = userEvent.setup();
    render(<DatePicker aria-label="Data" disabled defaultValue="2026-10-05" />);
    await user.click(field());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(field()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Abrir calendário' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Limpar data' })).not.toBeInTheDocument();
  });

  it('o Field nomeia, descreve e marca o campo', () => {
    render(
      <Field label="Data da cotação" error="Informe a data." required>
        <DatePicker />
      </Field>,
    );
    const input = screen.getByRole('textbox', { name: /Data da cotação/ });
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAttribute('aria-required', 'true');
    expect(input).toHaveAccessibleDescription('Informe a data.');
  });

  it('no React Hook Form: erro leva o foco ao campo, e o dia vai no envio', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    function Form() {
      const { control, handleSubmit } = useForm<{ date: string | null }>({ defaultValues: { date: null } });
      return (
        <form onSubmit={handleSubmit(onSubmit)}>
          <Controller
            name="date"
            control={control}
            rules={{ required: 'Informe a data.' }}
            render={({ field: { value, ...rest }, fieldState }) => (
              <Field label="Data" error={fieldState.error?.message}>
                <DatePicker {...rest} value={value} />
              </Field>
            )}
          />
          <button type="submit">Salvar</button>
        </form>
      );
    }
    render(<Form />);
    await user.click(screen.getByRole('button', { name: 'Salvar' }));
    expect(screen.getByText('Informe a data.')).toBeInTheDocument();
    expect(field()).toHaveFocus();

    await user.type(field(), '05102026');
    await user.click(screen.getByRole('button', { name: 'Salvar' }));
    expect(onSubmit).toHaveBeenCalledOnce();
    expect(onSubmit.mock.calls[0]![0]).toEqual({ date: '2026-10-05' });
  });

  it('dentro de um diálogo: escolher o dia e o Esc mexem só no calendário', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(
      <Dialog open onOpenChange={onOpenChange}>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>Lançar cotação</DialogTitle>
          <Controlled initial="2026-10-05" />
        </DialogContent>
      </Dialog>,
    );
    await user.click(field());
    await user.click(day(/9 de outubro de 2026/));
    expect(value()).toBe('"2026-10-09"');
    await user.click(screen.getByRole('button', { name: 'Abrir calendário' }));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Escolher data' })).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Lançar cotação' })).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});

/** Campo controlado que conta o que o formulário recebe: o valor e o motivo da recusa. */
function Watched({ initial = null, ...props }: { initial?: string | null; min?: string; max?: string }) {
  const [value, setValue] = useState<string | null>(initial);
  const [problem, setProblem] = useState<DatePickerProblem | null>(null);
  return (
    <>
      <DatePicker {...props} aria-label="Data" today="2026-10-20" value={value} onChange={setValue} onInvalid={setProblem} />
      <output aria-label="valor">{JSON.stringify(value)}</output>
      <output aria-label="motivo">{problem ?? '—'}</output>
      <button type="button">fora</button>
    </>
  );
}

const problem = () => screen.getByLabelText('motivo').textContent;
const leave = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole('button', { name: 'fora' }));

/** Põe o cursor (ou a seleção) no campo sem clicar. */
const select = (start: number, end = start) => {
  const input = field() as HTMLInputElement;
  input.focus();
  input.setSelectionRange(start, end);
};
const caret = () => (field() as HTMLInputElement).selectionStart;

describe('DatePicker: o valor entregue é o que está à vista', () => {
  it.each([
    ['inexistente', '31022026', '31/02/2026', 'nonexistent'],
    ['fora dos limites', '21102026', '21/10/2026', 'out-of-range'],
  ])('data %s entrega null, fica no campo depois de sair e diz o motivo', async (_, typed, shown, reason) => {
    const user = userEvent.setup();
    render(<Watched initial="2026-10-05" max="2026-10-20" />);
    await user.tripleClick(field());
    await user.keyboard(typed);
    expect(value()).toBe('null');
    expect(problem()).toBe(reason);
    await user.keyboard('{Escape}');
    await leave(user);
    expect(field()).toHaveValue(shown);
    expect(field()).toHaveAttribute('aria-invalid', 'true');
    expect(value()).toBe('null');
  });

  it('data incompleta só é apontada ao sair do campo, e o motivo some quando completada', async () => {
    const user = userEvent.setup();
    render(<Watched initial="2026-10-05" />);
    await user.tripleClick(field());
    await user.keyboard('0910');
    expect(value()).toBe('null');
    expect(problem()).toBe('—');
    expect(field()).not.toHaveAttribute('aria-invalid', 'true');
    await leave(user);
    expect(field()).toHaveValue('09/10');
    expect(field()).toHaveAttribute('aria-invalid', 'true');
    expect(problem()).toBe('incomplete');
    // a volta ao campo seleciona o texto: para completar, o cursor vai ao fim
    await user.type(field(), '{End}2026');
    expect(value()).toBe('"2026-10-09"');
    expect(problem()).toBe('—');
    expect(field()).not.toHaveAttribute('aria-invalid', 'true');
  });

  // o formulário valida no `onBlur`, e o clique em salvar vem logo atrás: um efeito chegaria tarde
  it('ao sair do campo, o motivo chega no próprio evento, antes do `onBlur`', async () => {
    const user = userEvent.setup();
    const calls: string[] = [];
    render(
      <>
        <DatePicker aria-label="Data" onInvalid={(reason) => calls.push(`motivo:${reason}`)} onBlur={() => calls.push('saiu')} />
        <button type="button">fora</button>
      </>,
    );
    await user.type(field(), '0910');
    await user.keyboard('{Escape}');
    await leave(user);
    expect(calls).toEqual(['motivo:incomplete', 'saiu']);
  });

  it('o botão de limpar tira o texto recusado e o motivo', async () => {
    const user = userEvent.setup();
    render(<Watched />);
    await user.type(field(), '31022026');
    await user.click(screen.getByRole('button', { name: 'Limpar data' }));
    expect(field()).toHaveValue('');
    expect(problem()).toBe('—');
  });

  it('escolher no calendário substitui o texto recusado', async () => {
    const user = userEvent.setup();
    render(<Watched initial="2026-10-05" />);
    await user.tripleClick(field());
    await user.keyboard('31022026');
    await user.click(field());
    await user.click(day(/9 de outubro de 2026/));
    expect(field()).toHaveValue('09/10/2026');
    expect(value()).toBe('"2026-10-09"');
    expect(problem()).toBe('—');
  });

  it('clicar em salvar já encontra o motivo, e o formulário barra', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    function Form() {
      const [value, setValue] = useState<string | null>('2026-10-05');
      const [reason, setReason] = useState<DatePickerProblem | null>(null);
      return (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!reason) onSave(value);
          }}
        >
          <DatePicker aria-label="Data" value={value} onChange={setValue} onInvalid={setReason} />
          <button type="submit">Salvar</button>
        </form>
      );
    }
    render(<Form />);
    await user.tripleClick(field());
    await user.keyboard('0910');
    await user.click(screen.getByRole('button', { name: 'Salvar' }));
    expect(onSave).not.toHaveBeenCalled();
    expect(field()).toHaveValue('09/10');
    await user.type(field(), '{End}2026');
    await user.click(screen.getByRole('button', { name: 'Salvar' }));
    expect(onSave).toHaveBeenCalledExactlyOnceWith('2026-10-09');
  });

  it('mudar os limites só reavalia a marca e o motivo: nada é apagado nem entregue', () => {
    const onChange = vi.fn();
    const onInvalid = vi.fn();
    const at = (max: string) => (
      <DatePicker aria-label="Data" defaultValue="2026-10-15" max={max} onChange={onChange} onInvalid={onInvalid} />
    );
    const { rerender } = render(at('2026-10-20'));
    rerender(at('2026-10-10'));
    expect(onInvalid).toHaveBeenLastCalledWith('out-of-range');
    expect(field()).toHaveAttribute('aria-invalid', 'true');
    rerender(at('2026-10-20'));
    expect(onInvalid).toHaveBeenLastCalledWith(null);
    expect(field()).not.toHaveAttribute('aria-invalid', 'true');
    expect(field()).toHaveValue('15/10/2026');
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each([false, true])('limite que chega depois não apaga a data gravada (desabilitado: %s)', (disabled) => {
    const onChange = vi.fn();
    const at = (min?: string) => (
      <DatePicker aria-label="Data" value="2020-03-01" min={min} disabled={disabled} onChange={onChange} />
    );
    const { rerender } = render(at());
    rerender(at('2025-01-01'));
    expect(onChange).not.toHaveBeenCalled();
    expect(field()).toHaveValue('01/03/2020');
  });

  // o texto passou a servir, mas o valor segue `null`: a marca fica até a pessoa confirmar ou editar
  const loosened = async (user: ReturnType<typeof userEvent.setup>) => {
    const onChange = vi.fn();
    const onSubmit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
    function Form({ max }: { max: string }) {
      const [value, setValue] = useState<string | null>(null);
      const [reason, setReason] = useState<DatePickerProblem | null>(null);
      return (
        <form onSubmit={onSubmit}>
          <DatePicker
            aria-label="Data"
            max={max}
            value={value}
            onChange={(date) => {
              onChange(date);
              setValue(date);
            }}
            onInvalid={setReason}
          />
          <output aria-label="motivo">{reason ?? '—'}</output>
          <button type="submit">Salvar</button>
          <button type="button">fora</button>
        </form>
      );
    }
    const { rerender } = render(<Form max="2026-10-10" />);
    await user.type(field(), '15102026');
    await leave(user);
    rerender(<Form max="2026-10-20" />);
    return { onChange, onSubmit };
  };

  const expectPending = () => {
    expect(field()).toHaveValue('15/10/2026');
    expect(field()).toHaveAttribute('aria-invalid', 'true');
    expect(problem()).toBe('out-of-range');
  };

  const expectDelivered = (onChange: ReturnType<typeof vi.fn>) => {
    expect(onChange.mock.calls).toEqual([['2026-10-15']]);
    expect(field()).toHaveValue('15/10/2026');
    expect(field()).not.toHaveAttribute('aria-invalid', 'true');
    expect(problem()).toBe('—');
  };

  it('limite afrouxado: o motivo e a marca ficam e nada é entregue sem confirmação', async () => {
    const user = userEvent.setup();
    const { onChange } = await loosened(user);
    expectPending();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('limite afrouxado: focar e sair do campo entrega a data, sem apagar o texto', async () => {
    const user = userEvent.setup();
    const { onChange } = await loosened(user);
    await user.click(field());
    await user.keyboard('{Escape}');
    expectPending();
    await leave(user);
    expectDelivered(onChange);
  });

  it('limite afrouxado: sair do campo com o calendário aberto também entrega', async () => {
    const user = userEvent.setup();
    const { onChange } = await loosened(user);
    await user.click(field());
    await user.tab();
    await user.tab();
    await user.tab();
    expectDelivered(onChange);
  });

  it('limite afrouxado: o primeiro Enter entrega a data sem enviar; o segundo envia', async () => {
    const user = userEvent.setup();
    const { onChange, onSubmit } = await loosened(user);
    await user.click(field());
    await user.keyboard('{Enter}');
    expect(onSubmit).not.toHaveBeenCalled();
    expectDelivered(onChange);
    await user.keyboard('{Enter}');
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it('desabilitar tira o texto recusado e o motivo, que não voltam ao reabilitar', async () => {
    const user = userEvent.setup();
    const onInvalid = vi.fn();
    const at = (disabled: boolean) => <DatePicker aria-label="Data" disabled={disabled} onInvalid={onInvalid} />;
    const { rerender } = render(at(false));
    await user.type(field(), '31022026');
    rerender(at(true));
    expect(onInvalid).toHaveBeenLastCalledWith(null);
    expect(field()).toHaveValue('');
    expect(field()).not.toHaveAttribute('aria-invalid', 'true');
    rerender(at(false));
    expect(field()).toHaveValue('');
    expect(onInvalid).toHaveBeenLastCalledWith(null);
  });

  it('desabilitado, o valor de fora que não serve aparece sem motivo nem marca', () => {
    const onInvalid = vi.fn();
    const at = (disabled: boolean) => (
      <DatePicker aria-label="Data" value="2026-10-25" max="2026-10-20" disabled={disabled} onInvalid={onInvalid} />
    );
    const { rerender } = render(at(true));
    expect(onInvalid).not.toHaveBeenCalled();
    expect(field()).toHaveValue('25/10/2026');
    expect(field()).not.toHaveAttribute('aria-invalid', 'true');
    rerender(at(false));
    expect(onInvalid).toHaveBeenLastCalledWith('out-of-range');
  });

  it('o formulário que demora recebe de novo a data apagada e redigitada', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const at = (date: string | null) => <DatePicker aria-label="Data" value={date} onChange={onChange} />;
    const { rerender } = render(at('2026-10-05'));
    select(10);
    await user.keyboard('{Backspace}6');
    expect(onChange.mock.calls).toEqual([[null], ['2026-10-05']]);
    rerender(at(null));
    rerender(at('2026-10-05'));
    expect(field()).toHaveValue('05/10/2026');
  });

  // o `reset` não muda um valor que o texto recusado já tinha tornado `null`: trocar a `key` é o que limpa
  it('no React Hook Form, `reset` com `key` nova tira o texto recusado, o motivo e o bloqueio', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    function Form() {
      const { control, handleSubmit, reset } = useForm<{ date: string | null }>({ defaultValues: { date: null } });
      const [reason, setReason] = useState<DatePickerProblem | null>(null);
      const [round, setRound] = useState(0);
      return (
        <form onSubmit={handleSubmit(onSubmit)}>
          <Controller
            name="date"
            control={control}
            rules={{ validate: () => !reason || reason }}
            render={({ field: { value, ...rest } }) => (
              <DatePicker key={round} {...rest} aria-label="Data" value={value} onInvalid={setReason} />
            )}
          />
          <output aria-label="motivo">{reason ?? '—'}</output>
          <button type="submit">Salvar</button>
          <button
            type="button"
            onClick={() => {
              reset();
              setRound(round + 1);
            }}
          >
            Recomeçar
          </button>
        </form>
      );
    }
    render(<Form />);
    await user.type(field(), '31022026');
    await user.click(screen.getByRole('button', { name: 'Salvar' }));
    expect(onSubmit).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Recomeçar' }));
    expect(field()).toHaveValue('');
    expect(field()).not.toHaveAttribute('aria-invalid', 'true');
    expect(problem()).toBe('—');
    await user.click(screen.getByRole('button', { name: 'Salvar' }));
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it('valor de fora que não serve é apontado, mas não é apagado', () => {
    const onChange = vi.fn();
    const onInvalid = vi.fn();
    render(<DatePicker aria-label="Data" value="2026-10-25" max="2026-10-20" onChange={onChange} onInvalid={onInvalid} />);
    expect(onInvalid).toHaveBeenCalledExactlyOnceWith('out-of-range');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('o formulário que demora a devolver o valor não desfaz o que se digita', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { rerender } = render(<DatePicker aria-label="Data" value="2026-10-05" onChange={onChange} />);
    await user.tripleClick(field());
    await user.keyboard('09');
    expect(field()).toHaveValue('09');
    rerender(<DatePicker aria-label="Data" value={null} onChange={onChange} />);
    expect(field()).toHaveValue('09');
  });

  it('o formulário que recusa a escolha volta a ser mostrado ao sair do campo', async () => {
    const user = userEvent.setup();
    render(
      <>
        <DatePicker aria-label="Data" value="2026-10-05" />
        <button type="button">fora</button>
      </>,
    );
    await user.click(field());
    await user.click(day(/9 de outubro de 2026/));
    await leave(user);
    expect(field()).toHaveValue('05/10/2026');
  });

  it.each([
    ['outra data', '09/10/2026'],
    ['o campo apagado', ''],
  ])('Enter depois de o formulário recusar %s volta ao valor e não envia', async (_, typed) => {
    const user = userEvent.setup();
    const sent: FormDataEntryValue[] = [];
    render(
      <form
        onSubmit={(event) => {
          event.preventDefault();
          sent.push(new FormData(event.currentTarget).get('date')!);
        }}
      >
        <DatePicker aria-label="Data" name="date" value="2026-10-05" />
        <button type="submit">Salvar</button>
      </form>,
    );
    await user.clear(field());
    if (typed) await user.type(field(), typed);
    expect(field()).toHaveValue(typed);
    await user.keyboard('{Enter}');
    expect(sent).toEqual([]);
    expect(field()).toHaveValue('05/10/2026');
    await user.keyboard('{Enter}');
    expect(sent).toEqual(['2026-10-05']);
  });

  it('sem `min`, ano antes de 1900 não vale; com `min` anterior, vale', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<Watched />);
    await user.type(field(), '31121899');
    expect(value()).toBe('null');
    expect(problem()).toBe('out-of-range');
    await user.tripleClick(field());
    await user.keyboard('01011900');
    expect(value()).toBe('"1900-01-01"');
    unmount();
    render(<Watched min="1850-01-01" />);
    await user.type(field(), '31121899');
    expect(value()).toBe('"1899-12-31"');
  });

  it('volta a vazio quando o valor controlado passa a `undefined`', () => {
    const { rerender } = render(<DatePicker aria-label="Data" value="2026-10-05" />);
    rerender(<DatePicker aria-label="Data" value={undefined} />);
    expect(field()).toHaveValue('');
  });

  it('com `name`, o envio nativo leva o dia em aaaa-mm-dd', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <form>
        <DatePicker aria-label="Data" name="date" defaultValue="2026-10-05" />
      </form>,
    );
    const sent = () => new FormData(container.querySelector('form')!).getAll('date');
    expect(sent()).toEqual(['2026-10-05']);
    await user.tripleClick(field());
    await user.keyboard('3');
    expect(sent()).toEqual(['']);
  });
});

describe('DatePicker: digitar, editar e colar', () => {
  it.each([
    ['05102026', '05/10/2026', '"2026-10-05"'],
    ['05/10/2026', '05/10/2026', '"2026-10-05"'],
    ['05/102026', '05/10/2026', '"2026-10-05"'],
    ['5/1/2026', '5/1/2026', '"2026-01-05"'],
    ['5/10/2026', '5/10/2026', '"2026-10-05"'],
    ['05/', '05/', 'null'],
    ['05a.-10', '05/10', 'null'],
  ])('digitar "%s" mostra "%s"', async (typed, shown, delivered) => {
    const user = userEvent.setup();
    render(<Watched />);
    await user.type(field(), typed);
    expect(field()).toHaveValue(shown);
    expect(value()).toBe(delivered);
  });

  it.each([
    ['Enter', (user: ReturnType<typeof userEvent.setup>) => user.keyboard('{Enter}')],
    [
      'sair do campo',
      async (user: ReturnType<typeof userEvent.setup>) => {
        await user.keyboard('{Escape}');
        await leave(user);
      },
    ],
  ])('%s reescreve com zeros a data válida de um dígito', async (_, confirmIt) => {
    const user = userEvent.setup();
    render(<Watched />);
    await user.type(field(), '5/1/2026');
    await confirmIt(user);
    expect(field()).toHaveValue('05/01/2026');
    expect(value()).toBe('"2026-01-05"');
  });

  it('a barra não entra quando o dígito vai no meio do texto', async () => {
    const user = userEvent.setup();
    render(<Watched />);
    await user.type(field(), '05');
    select(0);
    await user.keyboard('1');
    expect(field()).toHaveValue('105');
    expect(caret()).toBe(1);
  });

  it('letra digitada no meio é ignorada, sem mover o cursor', async () => {
    const user = userEvent.setup();
    render(<Watched initial="2026-10-05" />);
    select(3);
    await user.keyboard('a');
    expect(field()).toHaveValue('05/10/2026');
    expect(caret()).toBe(3);
  });

  it('trocar um dígito do mês não move os outros trechos nem o cursor', async () => {
    const user = userEvent.setup();
    render(<Watched initial="2026-10-05" />);
    select(5);
    await user.keyboard('{Backspace}');
    expect(field()).toHaveValue('05/1/2026');
    expect(caret()).toBe(4);
    await user.keyboard('2');
    expect(field()).toHaveValue('05/12/2026');
    expect(value()).toBe('"2026-12-05"');
  });

  it('apagar o dia inteiro e digitar outro mantém mês e ano', async () => {
    const user = userEvent.setup();
    render(<Watched initial="2026-10-05" />);
    select(0, 2);
    await user.keyboard('{Backspace}');
    expect(field()).toHaveValue('/10/2026');
    expect(caret()).toBe(0);
    await user.keyboard('17');
    expect(field()).toHaveValue('17/10/2026');
    expect(value()).toBe('"2026-10-17"');
  });

  // o que se apaga ou troca fica como o navegador deixou: nenhum dígito muda de trecho
  it.each([
    ['trocar "05/10" por 1', 0, 5, '1', '1/2026', 1, 'null'],
    ['apagar "05/10/"', 0, 6, '{Backspace}', '2026', 0, 'null'],
    ['apagar uma barra', 3, 3, '{Backspace}', '0510/2026', 2, '"2026-10-05"'],
    ['Delete sobre a barra', 2, 2, '{Delete}', '0510/2026', 2, '"2026-10-05"'],
  ])('%s deixa o texto como o navegador fez', async (_, start, end, keys, shown, at, delivered) => {
    const user = userEvent.setup();
    render(<Watched initial="2026-10-05" />);
    select(start, end);
    await user.keyboard(keys);
    expect(field()).toHaveValue(shown);
    expect(caret()).toBe(at);
    expect(value()).toBe(delivered);
  });

  // o teclado numérico do celular não tem barra: os oito dígitos bastam
  it.each(['Enter', 'sair do campo'])('com uma barra apagada, %s entrega a data e devolve a barra', async (how) => {
    const user = userEvent.setup();
    render(<Watched initial="2026-10-05" />);
    select(3);
    await user.keyboard('{Backspace}');
    if (how === 'Enter') await user.keyboard('{Enter}');
    else {
      await user.keyboard('{Escape}');
      await leave(user);
    }
    expect(field()).toHaveValue('05/10/2026');
    expect(value()).toBe('"2026-10-05"');
    expect(problem()).toBe('—');
  });

  it('Backspace do fim até o começo tira um caractere por vez: a barra não volta', async () => {
    const user = userEvent.setup();
    render(<Watched initial="2026-10-05" />);
    select(10);
    for (const shown of ['05/10/202', '05/10/20', '05/10/2', '05/10/', '05/10', '05/1', '05/', '05', '0', '']) {
      await user.keyboard('{Backspace}');
      expect(field()).toHaveValue(shown);
    }
  });

  it.each([0, 6])('a data completa não recebe mais dígito (cursor em %i)', async (at) => {
    const user = userEvent.setup();
    render(<Watched initial="2026-10-05" />);
    select(at);
    await user.keyboard('2');
    expect(field()).toHaveValue('05/10/2026');
    expect(caret()).toBe(at);
    expect(value()).toBe('"2026-10-05"');
  });

  it.each([
    ['2012-10-05', '05/10/2012', '"2012-10-05"'],
    ['5/10/2026', '05/10/2026', '"2026-10-05"'],
    [' 05/10/2026\n', '05/10/2026', '"2026-10-05"'],
    ['05102026', '05/10/2026', '"2026-10-05"'],
    ['0510/2026', '05/10/2026', '"2026-10-05"'],
  ])('colar "%s" mostra %s', async (pasted, shown, delivered) => {
    const user = userEvent.setup();
    render(<Watched initial="2026-01-01" />);
    await user.click(field());
    await user.paste(pasted);
    expect(field()).toHaveValue(shown);
    expect(value()).toBe(delivered);
  });
});

describe('DatePicker: calendário e botões', () => {
  it('desabilitar com o calendário aberto o fecha, e ele não volta sozinho', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<DatePicker aria-label="Data" />);
    await user.click(field());
    rerender(<DatePicker aria-label="Data" disabled />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    rerender(<DatePicker aria-label="Data" />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('desabilitar com o calendário aberto descarta o mês navegado', async () => {
    const user = userEvent.setup();
    const at = (disabled: boolean) => <DatePicker aria-label="Data" defaultValue="2026-10-05" disabled={disabled} />;
    const { rerender } = render(at(false));
    await user.click(field());
    await user.click(screen.getByRole('button', { name: 'Ir para o próximo mês' }));
    rerender(at(true));
    rerender(at(false));
    await user.click(field());
    expect(screen.getByRole('grid', { name: /outubro.*2026/i })).toBeInTheDocument();
  });

  it('redigitar o mesmo dia descarta o mês navegado', async () => {
    const user = userEvent.setup();
    render(<Watched initial="2026-10-05" />);
    await user.click(field());
    await user.click(screen.getByRole('button', { name: 'Ir para o próximo mês' }));
    await user.tripleClick(field());
    await user.paste('05/10/2026');
    await user.click(field());
    expect(screen.getByRole('grid', { name: /outubro.*2026/i })).toBeInTheDocument();
  });

  it('abrir pelo botão com o teclado leva o foco ao dia; o botão passa a fechar', async () => {
    const user = userEvent.setup();
    render(<Watched initial="2026-10-14" />);
    screen.getByRole('button', { name: 'Abrir calendário' }).focus();
    await user.keyboard('{Enter}');
    expect(day(/14 de outubro de 2026/)).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Fechar calendário' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Abrir calendário' })).toBeInTheDocument();
  });

  it('abrir pelo botão com o mouse não tira o foco de onde está para o calendário', async () => {
    const user = userEvent.setup();
    render(<Watched initial="2026-10-14" />);
    await user.click(screen.getByRole('button', { name: 'Abrir calendário' }));
    expect(screen.getByRole('button', { name: 'Fechar calendário' })).toHaveFocus();
  });

  // com animação, o Radix mantém o calendário montado até ela acabar; o jsdom não anima, daí o estilo forjado
  it('reabrir pelo teclado durante a saída animada leva o foco ao dia, sem deixar pedido pendente', async () => {
    const user = userEvent.setup();
    const computed = window.getComputedStyle.bind(window);
    const forged = vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
      const style = computed(element, pseudo);
      const state = () => (element as HTMLElement).dataset.state;
      return new Proxy(style, {
        get: (target, key) => {
          if (key === 'animationName' && state()) return state() === 'closed' ? 'sair' : 'entrar';
          const found = Reflect.get(target, key) as unknown;
          return typeof found === 'function' ? found.bind(target) : found;
        },
      });
    });
    onTestFinished(() => forged.mockRestore());
    render(<Watched initial="2026-10-14" />);
    const calendar = () => screen.queryByRole('dialog', { name: 'Escolher data' });
    await user.click(field());
    await user.keyboard('{Escape}');
    expect(calendar()).toHaveAttribute('data-state', 'closed');
    await user.keyboard('{ArrowDown}');
    expect(day(/14 de outubro de 2026/)).toHaveFocus();
    await user.keyboard('{Escape}');
    fireEvent(calendar()!, Object.assign(new Event('animationend', { bubbles: true }), { animationName: 'sair' }));
    expect(calendar()).not.toBeInTheDocument();
    await user.click(field());
    expect(field()).toHaveFocus();
  });

  it('Enter com a data digitada fecha o calendário', async () => {
    const user = userEvent.setup();
    render(<Watched />);
    await user.type(field(), '05102026{Enter}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(value()).toBe('"2026-10-05"');
  });

  // o formulário leva o foco ao campo com erro no envio; o calendário que fecha depois não o puxa de volta
  it('Enter que envia não toma de volta o foco que o formulário levou a outro campo', async () => {
    const user = userEvent.setup();
    render(
      <form
        onSubmit={(event) => {
          event.preventDefault();
          screen.getByRole('textbox', { name: 'Fazenda' }).focus();
        }}
      >
        <DatePicker aria-label="Data" />
        <input aria-label="Fazenda" />
        <button type="submit">Salvar</button>
      </form>,
    );
    await user.type(field(), '05102026{Enter}');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.getByRole('textbox', { name: 'Fazenda' })).toHaveFocus();
  });

  it('clique na área vazia da moldura foca o campo, sem sair dele', async () => {
    const user = userEvent.setup();
    const onBlur = vi.fn();
    const onInvalid = vi.fn();
    const { container } = render(<DatePicker aria-label="Data" onBlur={onBlur} onInvalid={onInvalid} />);
    const frame = container.querySelector('[data-slot="date-picker"]')!;
    await user.click(frame);
    expect(field()).toHaveFocus();
    await user.keyboard('05/1');
    await user.click(frame);
    expect(field()).toHaveFocus();
    expect(onBlur).not.toHaveBeenCalled();
    expect(onInvalid).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Escolher data' })).toBeInTheDocument();
  });

  // no Safari o `<button>` não recebe foco no clique: sem segurar o foco, o campo o perderia para o nada
  it.each([false, true])('apertar um botão da moldura não tira o foco do campo (dentro de diálogo: %s)', async (inDialog) => {
    const user = userEvent.setup();
    const onBlur = vi.fn();
    const onInvalid = vi.fn();
    const input = <DatePicker aria-label="Data" onBlur={onBlur} onInvalid={onInvalid} />;
    render(
      inDialog ? (
        <Dialog open>
          <DialogContent aria-describedby={undefined}>
            <DialogTitle>Lançar cotação</DialogTitle>
            {input}
          </DialogContent>
        </Dialog>
      ) : (
        input
      ),
    );
    await user.click(field());
    await user.keyboard('05/1{Escape}');
    await user.click(screen.getByRole('button', { name: 'Abrir calendário' }));
    expect(field()).toHaveFocus();
    expect(screen.getByRole('dialog', { name: 'Escolher data' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Fechar calendário' }));
    expect(field()).toHaveFocus();
    expect(screen.queryByRole('dialog', { name: 'Escolher data' })).not.toBeInTheDocument();
    expect(onBlur).not.toHaveBeenCalled();
    expect(onInvalid).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Limpar data' }));
    expect(field()).toHaveValue('');
    expect(field()).toHaveFocus();
    expect(onBlur).not.toHaveBeenCalled();
  });

  it('a navegação do calendário para nos meses dos limites', async () => {
    const user = userEvent.setup();
    render(<DatePicker aria-label="Data" today="2026-10-15" min="2026-10-05" max="2026-10-20" />);
    await user.click(field());
    for (const name of ['Ir para o mês anterior', 'Ir para o próximo mês']) {
      expect(screen.getByRole('button', { name })).toHaveAttribute('aria-disabled', 'true');
    }
  });

  it('no tamanho lg os botões têm o alvo de toque, sem sobrepor um ao outro', () => {
    render(<DatePicker aria-label="Data" size="lg" defaultValue="2026-10-05" />);
    for (const name of ['Limpar data', 'Abrir calendário']) {
      expect(screen.getByRole('button', { name })).toHaveClass('size-control-height-lg');
    }
  });

  it('desabilitado, o glifo do botão não soma uma segunda transparência à da moldura', () => {
    render(<DatePicker aria-label="Data" disabled />);
    expect(screen.getByRole('button', { name: 'Abrir calendário' })).toHaveClass('disabled:opacity-100');
  });

  it('o calendário não passa da altura livre da janela: rola dentro', async () => {
    const user = userEvent.setup();
    render(<DatePicker aria-label="Data" />);
    await user.click(field());
    expect(screen.getByRole('dialog', { name: 'Escolher data' })).toHaveClass(
      'max-h-(--radix-popover-content-available-height)',
      'overflow-y-auto',
    );
  });

  // o diálogo trava a rolagem pelo `document`, e o calendário é um portal fora dele
  it('a roda e o arraste do dedo no calendário não chegam à trava de rolagem do diálogo', async () => {
    const user = userEvent.setup();
    render(<DatePicker aria-label="Data" />);
    await user.click(field());
    const reached = vi.fn();
    document.addEventListener('wheel', reached);
    document.addEventListener('touchmove', reached);
    const calendar = screen.getByRole('dialog', { name: 'Escolher data' });
    fireEvent.wheel(calendar, { deltaY: 100 });
    fireEvent.touchMove(calendar, { touches: [{ clientX: 0, clientY: 0 }] });
    document.removeEventListener('wheel', reached);
    document.removeEventListener('touchmove', reached);
    expect(reached).not.toHaveBeenCalled();
  });
});

describe('DatePicker aberto', () => {
  let build: (candidates: string[]) => string;
  beforeAll(async () => {
    build = await compileStyles();
  });

  it('toda classe do calendário aberto pelo usuário gera CSS', async () => {
    const user = userEvent.setup();
    render(<DatePicker aria-label="Data" defaultValue="2026-10-05" max="2026-10-20" />);
    await user.click(field());
    expect(classesWithoutCss(build)).toEqual([]);
  });
});

// O dia civil não tem fuso: o que se escolhe é o que se entrega, onde quer que o
// aparelho esteja. Os fusos vão de UTC−11 a UTC+14, mais os dias em que o
// horário de verão pula a meia-noite (o instante local 00:00 não existe).
describe('DatePicker em qualquer fuso do aparelho', () => {
  afterEach(() => vi.unstubAllEnvs());

  /** Troca o fuso do processo e confere que trocou: sem isso o teste passaria à toa. */
  const stubTimeZone = (zone: string, offsetOn: string, minutes: number) => {
    vi.stubEnv('TZ', zone);
    expect(new Date(`${offsetOn}T12:00:00`).getTimezoneOffset()).toBe(minutes);
  };

  it.each([
    ['UTC', 0],
    ['America/Sao_Paulo', 180],
    ['America/Rio_Branco', 300],
    ['Pacific/Pago_Pago', 660],
    ['Asia/Tokyo', -540],
    ['Pacific/Kiritimati', -840],
  ])('%s: mostra, destaca, clica e digita o mesmo dia', async (zone, minutes) => {
    stubTimeZone(zone, '2027-01-01', minutes);
    const user = userEvent.setup();
    render(<Controlled initial="2027-01-01" />);
    expect(field()).toHaveValue('01/01/2027');
    await user.click(field());
    expect(day(/1 de janeiro de 2027/)).toHaveAttribute('data-selected-single');
    await user.click(day(/31 de dezembro de 2026/));
    expect(value()).toBe('"2026-12-31"');
    expect(field()).toHaveValue('31/12/2026');
    await user.clear(field());
    await user.type(field(), '05012027');
    expect(value()).toBe('"2027-01-05"');
  });

  it.each([
    ['America/Sao_Paulo', '2018-11-04', /4 de novembro de 2018/, '04112018', 120],
    ['America/Santiago', '2026-09-06', /6 de setembro de 2026/, '06092026', 180],
    ['America/Havana', '2026-03-08', /8 de março de 2026/, '08032026', 240],
  ])('%s: o dia %s, sem meia-noite, se clica e se digita', async (zone, iso, label, typed, minutes) => {
    stubTimeZone(zone, iso, minutes);
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { unmount } = render(<DatePicker aria-label="Data" today={iso} onChange={onChange} />);
    await user.click(field());
    expect(day(label)).toHaveAttribute('data-today');
    await user.click(day(label));
    expect(onChange).toHaveBeenLastCalledWith(iso);
    unmount();

    render(<Controlled />);
    await user.type(field(), typed);
    expect(value()).toBe(JSON.stringify(iso));
  });
});

describe('DatePicker: entrar no campo preenchido', () => {
  const input = () => field() as HTMLInputElement;
  const selection = () => [input().selectionStart, input().selectionEnd];

  it('o primeiro clique seleciona o texto, e digitar troca a data', async () => {
    const user = userEvent.setup();
    render(<Controlled initial="2026-10-14" />);
    await user.click(field());
    expect(selection()).toEqual([0, 10]);
    await user.keyboard('05012027');
    expect(field()).toHaveValue('05/01/2027');
    expect(value()).toBe('"2027-01-05"');
  });

  it('entrar pelo teclado seleciona o texto', async () => {
    const user = userEvent.setup();
    render(<Controlled initial="2026-10-14" />);
    await user.tab();
    expect(field()).toHaveFocus();
    expect(selection()).toEqual([0, 10]);
  });

  it('o foco levado pelo formulário ou pela área vazia da moldura também seleciona', async () => {
    const user = userEvent.setup();
    const { container } = render(<Controlled initial="2026-10-14" />);
    input().setSelectionRange(10, 10);
    act(() => input().focus());
    expect(selection()).toEqual([0, 10]);
    act(() => input().blur());
    input().setSelectionRange(10, 10);
    await user.click(container.querySelector('[data-slot="date-picker"]')!);
    expect(selection()).toEqual([0, 10]);
  });

  it('com o campo já em foco, clicar de novo posiciona o cursor, para editar um pedaço', async () => {
    const user = userEvent.setup();
    render(<Controlled initial="2026-10-14" />);
    await user.click(field());
    await user.pointer({ target: field(), offset: 2, keys: '[MouseLeft]' });
    expect(selection()).toEqual([2, 2]);
    await user.keyboard('{Backspace}5');
    expect(field()).toHaveValue('15/10/2026');
    expect(value()).toBe('"2026-10-15"');
  });

  it('voltar à janela não refaz a seleção de quem editava um pedaço', async () => {
    const user = userEvent.setup();
    render(<Controlled initial="2026-10-14" />);
    await user.click(field());
    input().setSelectionRange(2, 2);
    // a janela perde e recupera o foco: o campo segue sendo o elemento ativo
    fireEvent.blur(field());
    fireEvent.focus(field());
    expect(selection()).toEqual([2, 2]);
  });
});

describe('DatePicker: o calendário sai quando a data fica completa', () => {
  const calendar = () => screen.queryByRole('dialog', { name: 'Escolher data' });

  it('data válida: fecha o calendário, e o foco continua no campo', async () => {
    const user = userEvent.setup();
    render(<Controlled />);
    await user.click(field());
    await user.keyboard('0501202');
    expect(calendar()).toBeInTheDocument();
    await user.keyboard('7');
    expect(calendar()).not.toBeInTheDocument();
    expect(field()).toHaveFocus();
    expect(value()).toBe('"2027-01-05"');
  });

  it.each([
    ['31022026', 'nonexistent'],
    ['05012028', 'out-of-range'],
  ])('data completa e recusada (%s) também fecha, para a mensagem aparecer', async (typed, reason) => {
    const user = userEvent.setup();
    const onInvalid = vi.fn();
    render(<DatePicker aria-label="Data" max="2027-12-31" onInvalid={onInvalid} />);
    await user.click(field());
    await user.keyboard(typed);
    expect(calendar()).not.toBeInTheDocument();
    expect(field()).toHaveFocus();
    expect(field()).toHaveAttribute('aria-invalid', 'true');
    expect(onInvalid).toHaveBeenLastCalledWith(reason);
  });

  it('colar uma data completa fecha o calendário', async () => {
    const user = userEvent.setup();
    render(<Controlled />);
    await user.click(field());
    await user.paste('2027-01-05');
    expect(calendar()).not.toBeInTheDocument();
    expect(field()).toHaveFocus();
  });

  it('continuar digitando não reabre o calendário', async () => {
    const user = userEvent.setup();
    render(<Controlled />);
    await user.type(field(), '05012027');
    await user.keyboard('{Backspace}{Backspace}');
    expect(field()).toHaveValue('05/01/20');
    expect(calendar()).not.toBeInTheDocument();
    await user.keyboard('26');
    expect(value()).toBe('"2026-01-05"');
    expect(calendar()).not.toBeInTheDocument();
  });

  it.each([
    ['selecionando tudo', '{Control>}a{/Control}{Delete}'],
    ['dígito a dígito', '{Backspace>10/}'],
  ])('apagar a data inteira pelo teclado (%s) traz o calendário de volta', async (_how, erase) => {
    const user = userEvent.setup();
    render(<Controlled />);
    await user.type(field(), '05012027');
    await user.keyboard(erase);
    expect(field()).toHaveValue('');
    expect(calendar()).toBeInTheDocument();
    expect(field()).toHaveFocus();
    await user.keyboard('0601202');
    expect(calendar()).toBeInTheDocument();
    await user.keyboard('7');
    expect(calendar()).not.toBeInTheDocument();
  });

  it.each([
    ['no campo', () => field()],
    ['no botão do calendário', () => screen.getByRole('button', { name: 'Abrir calendário' })],
  ])('clicar %s reabre, e o calendário volta a acompanhar a digitação', async (_where, target) => {
    const user = userEvent.setup();
    render(<Controlled />);
    await user.type(field(), '05012027');
    await user.click(target());
    expect(calendar()).toBeInTheDocument();
    expect(field()).toHaveFocus();
    // um trecho apagado: o calendário aberto pela pessoa fica
    act(() => (field() as HTMLInputElement).setSelectionRange(10, 10));
    await user.keyboard('{Backspace}');
    expect(calendar()).toBeInTheDocument();
    await user.keyboard('6');
    expect(calendar()).not.toBeInTheDocument();
  });

  it('a seta para baixo também reabre', async () => {
    const user = userEvent.setup();
    render(<Controlled />);
    await user.type(field(), '05012027{ArrowDown}');
    expect(day(/5 de janeiro de 2027/)).toHaveFocus();
  });

  it('quem sai e volta começa de novo: digitar abre o calendário', async () => {
    const user = userEvent.setup();
    render(
      <>
        <DatePicker aria-label="Data" />
        <button type="button">fora</button>
      </>,
    );
    await user.type(field(), '05012027');
    await user.tab();
    await user.tab();
    await user.tab();
    expect(screen.getByRole('button', { name: 'fora' })).toHaveFocus();
    await user.tab({ shift: true });
    await user.tab({ shift: true });
    await user.tab({ shift: true });
    expect(field()).toHaveFocus();
    expect(calendar()).not.toBeInTheDocument();
    await user.keyboard('0');
    expect(calendar()).toBeInTheDocument();
  });

  it('"Limpar data" começa de novo: digitar abre o calendário', async () => {
    const user = userEvent.setup();
    render(<Controlled />);
    await user.type(field(), '05012027');
    await user.click(screen.getByRole('button', { name: 'Limpar data' }));
    expect(field()).toHaveValue('');
    expect(field()).toHaveFocus();
    await user.keyboard('0');
    expect(calendar()).toBeInTheDocument();
  });

  it('dentro de um diálogo, só o calendário fecha', async () => {
    const user = userEvent.setup();
    render(
      <Dialog open>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>Lançar cotação</DialogTitle>
          <Controlled />
        </DialogContent>
      </Dialog>,
    );
    await user.click(field());
    await user.keyboard('05012027');
    expect(calendar()).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Lançar cotação' })).toBeInTheDocument();
    expect(field()).toHaveFocus();
  });
});
