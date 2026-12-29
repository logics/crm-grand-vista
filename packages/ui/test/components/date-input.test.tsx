// @vitest-environment jsdom
import '../support/dom.js';
import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { DateInput, Dialog, DialogContent, DialogTitle, Field } from '../../src/index.js';
import { classesWithoutCss } from '../support/classes.js';
import { compileStyles } from '../support/tailwind.js';

function Controlled({ initial = null }: { initial?: string | null }) {
  const [value, setValue] = useState<string | null>(initial);
  return (
    <>
      <DateInput aria-label="Data" today="2026-10-20" value={value} onChange={setValue} />
      <output aria-label="valor">{JSON.stringify(value)}</output>
    </>
  );
}

const field = () => screen.getByRole('textbox', { name: 'Data' });
const value = () => screen.getByLabelText('valor').textContent;
// âncora no número: sem ela, "5 de outubro" também casa com "15 de outubro"
const day = (label: RegExp) => screen.getByRole('button', { name: new RegExp(`(?:^|\\D)${label.source}`) });

describe('DateInput', () => {
  it('mostra o dia no formato dd/mm/aaaa', () => {
    render(<DateInput aria-label="Data" defaultValue="2026-10-05" />);
    expect(field()).toHaveValue('05/10/2026');
    expect(field()).toHaveAttribute('placeholder', 'dd/mm/aaaa');
  });

  it('digitar com máscara entrega o dia em aaaa-mm-dd só quando completo', async () => {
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

  it('digitação inexistente não altera o valor, marca o campo e volta ao sair', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <>
        <DateInput aria-label="Data" defaultValue="2026-10-05" onChange={onChange} />
        <button type="button">fora</button>
      </>,
    );
    await user.clear(field());
    onChange.mockClear();
    await user.type(field(), '31022026');
    expect(onChange).not.toHaveBeenCalled();
    expect(field()).toHaveAttribute('aria-invalid', 'true');
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'fora' }));
    expect(field()).toHaveValue('');
    expect(field()).not.toHaveAttribute('aria-invalid', 'true');
  });

  it('começa vazio: não preenche o campo com o dia de hoje', () => {
    const onChange = vi.fn();
    render(<DateInput aria-label="Data" today="2026-10-20" onChange={onChange} />);
    expect(field()).toHaveValue('');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('com o campo vazio, abre no mês do `today` informado e o destaca', async () => {
    const user = userEvent.setup();
    render(<DateInput aria-label="Data" today="2027-01-05" />);
    await user.click(field());
    expect(screen.getByRole('grid', { name: /janeiro.*2027/i })).toBeInTheDocument();
    expect(day(/5 de janeiro de 2027/)).toHaveAttribute('data-today');
  });

  it('segue o valor controlado quando o formulário o troca, inclusive o mês do calendário', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<DateInput aria-label="Data" value="2026-10-05" />);
    rerender(<DateInput aria-label="Data" value="2027-02-18" />);
    expect(field()).toHaveValue('18/02/2027');
    await user.click(field());
    expect(day(/18 de fevereiro de 2027/)).toHaveAttribute('data-selected-single');
    rerender(<DateInput aria-label="Data" value="" />);
    expect(field()).toHaveValue('');
  });

  it('digitar com o calendário aberto move a seleção junto', async () => {
    const user = userEvent.setup();
    render(<Controlled initial="2026-10-14" />);
    await user.click(field());
    await user.clear(field());
    await user.type(field(), '05102026');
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
    render(<DateInput aria-label="Data" min="2026-10-10" max="2026-10-20" today="2026-10-15" onChange={onChange} />);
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
    const { rerender } = render(<DateInput aria-label="Data" value="2026-10-25" max="2026-10-20" />);
    expect(field()).toHaveAttribute('aria-invalid', 'true');
    rerender(<DateInput aria-label="Data" value="2026-02-30" />);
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
        <DateInput aria-label="Data" onBlur={onBlur} />
        <button type="button">fora</button>
      </>,
    );
    await user.click(field());
    await user.tab();
    expect(screen.getByRole('button', { name: 'Abrir calendário' })).toHaveFocus();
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
        <DateInput aria-label="Data" defaultValue="2026-10-14" onBlur={onBlur} />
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

  it.each(['31022027', '21012027', '3'])(
    'Enter com "%s" no campo não envia o formulário: o texto volta ao valor à vista',
    async (typed) => {
      const user = userEvent.setup();
      const onSubmit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
      render(
        <form onSubmit={onSubmit}>
          <DateInput aria-label="Data" defaultValue="2026-12-29" max="2027-01-20" />
          <button type="submit">Salvar</button>
        </form>,
      );
      await user.clear(field());
      // apagar esvazia o valor; o que se testa é o texto por cima de um dia válido
      await user.type(field(), '29122026');
      await user.tripleClick(field());
      await user.keyboard(typed);
      await user.keyboard('{Enter}');
      expect(onSubmit).not.toHaveBeenCalled();
      expect(field()).toHaveValue('29/12/2026');
      await user.keyboard('{Enter}');
      expect(onSubmit).toHaveBeenCalledOnce();
    },
  );

  it.each([
    ['min', { min: '2027-03-10' }, /março.*2027/i],
    ['max', { max: '2026-08-20' }, /agosto.*2026/i],
  ])('vazio e com `%s` longe de hoje, abre num mês com dia escolhível', async (_, limits, month) => {
    const user = userEvent.setup();
    render(<DateInput aria-label="Data" today="2026-10-15" {...limits} />);
    await user.click(field());
    expect(screen.getByRole('grid', { name: month })).toBeInTheDocument();
  });

  it('desabilitado: não abre, não se digita e não se limpa', async () => {
    const user = userEvent.setup();
    render(<DateInput aria-label="Data" disabled defaultValue="2026-10-05" />);
    await user.click(field());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(field()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Abrir calendário' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Limpar data' })).not.toBeInTheDocument();
  });

  it('o Field nomeia, descreve e marca o campo', () => {
    render(
      <Field label="Data da cotação" error="Informe a data." required>
        <DateInput />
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
                <DateInput {...rest} value={value} />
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

describe('DateInput aberto', () => {
  let build: (candidates: string[]) => string;
  beforeAll(async () => {
    build = await compileStyles();
  });

  it('toda classe do calendário aberto pelo usuário gera CSS', async () => {
    const user = userEvent.setup();
    render(<DateInput aria-label="Data" defaultValue="2026-10-05" max="2026-10-20" />);
    await user.click(field());
    expect(classesWithoutCss(build)).toEqual([]);
  });
});

// O dia civil não tem fuso: o que se escolhe é o que se entrega, onde quer que o
// aparelho esteja. Os fusos vão de UTC−11 a UTC+14, mais os dias em que o
// horário de verão pula a meia-noite (o instante local 00:00 não existe).
describe('DateInput em qualquer fuso do aparelho', () => {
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
    const { unmount } = render(<DateInput aria-label="Data" today={iso} onChange={onChange} />);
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
