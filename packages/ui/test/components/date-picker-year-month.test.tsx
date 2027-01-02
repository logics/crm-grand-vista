// @vitest-environment jsdom
import '../support/dom.js';
import { render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { type ComponentProps, useState } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { DatePicker, Dialog, DialogContent, DialogTitle } from '../../src/index.js';
import { classesWithoutCss } from '../support/classes.js';
import { compileStyles } from '../support/tailwind.js';

// Atalho do `DatePicker` para uma data distante: o título do mês abre a lista de
// anos, o ano leva aos meses e o mês volta aos dias.

function Controlled({
  initial = null,
  today = '2026-10-20',
  ...props
}: { initial?: string | null } & Omit<ComponentProps<typeof DatePicker>, 'value' | 'onChange'>) {
  const [value, setValue] = useState<string | null>(initial);
  return (
    <>
      <DatePicker {...props} aria-label="Data" today={today} value={value} onChange={setValue} />
      <output aria-label="valor">{JSON.stringify(value)}</output>
      <button type="button">fora</button>
    </>
  );
}

type User = ReturnType<typeof userEvent.setup>;

const field = () => screen.getByRole('textbox', { name: 'Data' });
const value = () => screen.getByLabelText('valor').textContent;
const title = () => screen.getByRole('button', { name: /escolher ano e mês/ });
const years = () => screen.getByRole('grid', { name: 'Anos' });
const months = (year: number) => screen.getByRole('grid', { name: `Meses de ${year}` });
const year = (n: number) => within(years()).getByRole('button', { name: String(n) });
const month = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name} de \\d`) });
const day = (label: RegExp) => screen.getByRole('button', { name: new RegExp(`(?:^|\\D)${label.source}`) });
const listedYears = () =>
  within(years())
    .getAllByRole('button')
    .map((button) => Number(button.textContent));
const tabbable = (grid: HTMLElement) =>
  within(grid)
    .getAllByRole('button')
    .filter((button) => button.tabIndex === 0);
const marked = (grid: HTMLElement) => within(grid).queryByRole('gridcell', { selected: true })?.textContent ?? null;
const backToDays = () => screen.getByRole('button', { name: 'Voltar aos dias' });
const calendar = () => document.querySelector('[data-slot="calendar"]')!.parentElement!;

const openYears = async (user: User) => {
  await user.click(field());
  await user.click(title());
};

describe('DatePicker: escolher ano e mês', () => {
  it('o título do mês é um botão que troca os dias pela lista de anos, com o ano mostrado marcado e focado', async () => {
    const user = userEvent.setup();
    render(<Controlled initial="2026-10-05" />);
    await user.click(field());
    expect(title()).toHaveAccessibleName('outubro 2026, escolher ano e mês');
    expect(title()).toHaveTextContent('outubro 2026');
    expect(title().querySelector('[data-slot="icon"]')).toBeInTheDocument();
    await user.click(title());
    expect(calendar()).toHaveClass('invisible');
    expect(marked(years())).toBe('2026');
    expect(year(2026)).toHaveFocus();
    expect(tabbable(years())).toEqual([year(2026)]);
  });

  it('a partir de hoje, chega a 15/03/1958 em quatro cliques; só o do dia muda o valor e fecha', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<DatePicker aria-label="Data" today="2026-10-20" onChange={onChange} />);
    await openYears(user);
    await user.click(year(1958));
    expect(month('outubro')).toHaveFocus();
    expect(screen.getByRole('dialog', { name: 'Escolher data' })).toBeInTheDocument();
    await user.click(month('março'));
    expect(screen.queryByRole('grid', { name: /Meses/ })).not.toBeInTheDocument();
    expect(screen.getByRole('grid', { name: /março 1958/ })).toBeInTheDocument();
    expect(calendar()).not.toHaveClass('invisible');
    expect(day(/1 de março de 1958/)).toHaveFocus();
    expect(onChange).not.toHaveBeenCalled();
    expect(field()).toHaveValue('');
    await user.click(day(/15 de março de 1958/));
    expect(onChange).toHaveBeenCalledExactlyOnceWith('1958-03-15');
    expect(field()).toHaveValue('15/03/1958');
    expect(field()).toHaveFocus();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('os meses são abreviados na tela e por extenso no nome acessível', async () => {
    const user = userEvent.setup();
    render(<Controlled />);
    await openYears(user);
    await user.click(year(1958));
    const cells = within(months(1958)).getAllByRole('button');
    expect(cells.map((cell) => cell.textContent)).toEqual('jan fev mar abr mai jun jul ago set out nov dez'.split(' '));
    expect(cells[2]).toHaveAccessibleName('março de 1958');
    expect(tabbable(months(1958))).toEqual([month('outubro')]);
  });

  it('só marca o mês no ano do mês mostrado; nos outros, ele apenas recebe o foco', async () => {
    const user = userEvent.setup();
    render(<Controlled />);
    await openYears(user);
    await user.click(year(1958));
    expect(month('outubro')).toHaveFocus();
    expect(marked(months(1958))).toBeNull();
    expect(month('outubro')).not.toHaveClass('bg-brand-primary');
    await user.click(screen.getByRole('button', { name: '1958, voltar à lista de anos' }));
    await user.click(year(2026));
    expect(month('outubro')).toHaveFocus();
    expect(marked(months(2026))).toBe('out');
    expect(month('outubro')).toHaveClass('bg-brand-primary');
  });

  it('no toque, só os meses crescem para o alvo de 44 px', async () => {
    const user = userEvent.setup();
    render(<Controlled />);
    await openYears(user);
    expect(year(2026)).not.toHaveClass('pointer-coarse:h-hit-target');
    await user.click(year(2026));
    for (const cell of within(months(2026)).getAllByRole('button')) expect(cell).toHaveClass('pointer-coarse:h-hit-target');
  });

  it('o mês do dia escolhido volta com o foco nele', async () => {
    const user = userEvent.setup();
    render(<Controlled initial="2026-10-14" />);
    await openYears(user);
    await user.click(year(2026));
    await user.click(month('outubro'));
    expect(day(/14 de outubro de 2026/)).toHaveFocus();
  });

  it('o mês do calendário tem sempre seis semanas: o painel não muda de altura', async () => {
    const user = userEvent.setup();
    render(<Controlled initial="2026-02-10" />);
    await user.click(field());
    // cabeçalho dos dias da semana fica em `thead`, fora do `rowgroup` das semanas
    expect(document.querySelectorAll('tbody tr')).toHaveLength(6);
  });

  // o react-day-picker não desenha os dias depois do mês de `max`: a linha fica sem nada que lhe dê altura
  // (o jsdom não mede; a medida do painel é da conferência no navegador)
  it.each(['2026-10-15', '2026-02-10'])('com `max` no mês mostrado (%s), a semana sem dia guarda a altura', async (max) => {
    const user = userEvent.setup();
    render(<Controlled initial={max} max={max} />);
    await user.click(field());
    const weeks = [...document.querySelectorAll('tbody tr')];
    expect(weeks).toHaveLength(6);
    expect(weeks.filter((week) => !week.querySelector('button')).length).toBeGreaterThan(0);
    for (const week of weeks) expect(week).toHaveClass('min-h-control-height-sm');
  });

  it.each([
    ['sem `min` nem `max`: de 1900 a dez anos depois de hoje', {}, '2026-10-05', 1900, 2036],
    ['com o ano mostrado depois de hoje, dez anos depois dele', {}, '2040-05-02', 1900, 2050],
    ['com `min` e `max`, só os anos deles', { min: '1950-03-10', max: '2027-08-20' }, '2026-10-05', 1950, 2027],
    ['com `min` antes de 1900', { min: '1850-01-01' }, '2026-10-05', 1850, 2036],
    ['com `min` depois do horizonte', { min: '2050-01-01' }, null, 2050, 2060],
  ])('anos %s', async (_, limits, initial, first, last) => {
    const user = userEvent.setup();
    render(<Controlled initial={initial} {...limits} />);
    await openYears(user);
    const listed = listedYears();
    expect([listed[0], listed.at(-1), listed.length]).toEqual([first, last, last - first + 1]);
  });

  // o react-day-picker traz o mês para dentro dos limites: as listas partem do mesmo mês que os dias
  it.each([
    ['1850-04-02', undefined, 'janeiro 1900', 'janeiro'],
    ['2030-04-02', '2027-08-20', 'agosto 2027', 'agosto'],
  ])('com o valor de fora (%s), as listas partem do mês que os dias mostram', async (initial, max, shown, name) => {
    const user = userEvent.setup();
    render(<Controlled initial={initial} max={max} />);
    await openYears(user);
    const shownYear = Number(shown.split(' ')[1]);
    expect(screen.getByRole('grid', { name: new RegExp(shown) })).toBeInTheDocument();
    expect(year(shownYear)).toHaveFocus();
    await user.click(year(shownYear));
    expect(month(name)).toHaveFocus();
    expect(marked(months(shownYear))).toBe(name.slice(0, 3));
  });

  it('os meses fora de `min` e `max` ficam desabilitados e o marcado cai dentro', async () => {
    const user = userEvent.setup();
    render(<Controlled initial="2026-10-05" min="1950-03-10" max="2027-08-20" />);
    const enabled = () =>
      within(screen.getByRole('grid', { name: /Meses/ }))
        .getAllByRole('button')
        .filter((button) => !(button as HTMLButtonElement).disabled)
        .map((button) => button.textContent);
    await openYears(user);
    await user.click(year(1950));
    expect(enabled()).toEqual('mar abr mai jun jul ago set out nov dez'.split(' '));
    await user.click(screen.getByRole('button', { name: '1950, voltar à lista de anos' }));
    await user.click(year(2027));
    expect(enabled()).toEqual('jan fev mar abr mai jun jul ago'.split(' '));
    expect(marked(months(2027))).toBeNull();
    expect(month('agosto')).toHaveFocus();
    await user.click(month('agosto'));
    expect(day(/1 de agosto de 2027/)).toHaveFocus();
  });

  it('no mês do `min`, o foco vai ao primeiro dia que se pode escolher', async () => {
    const user = userEvent.setup();
    render(<Controlled initial="2026-10-05" min="1950-03-10" />);
    await openYears(user);
    await user.click(year(1950));
    await user.click(month('março'));
    expect(day(/10 de março de 1950/)).toHaveFocus();
  });

  it('dos meses volta-se aos anos, no ano escolhido; na lista de anos, "Voltar aos dias"', async () => {
    const user = userEvent.setup();
    render(<Controlled initial="2026-10-05" />);
    await openYears(user);
    await user.click(year(1958));
    await user.click(screen.getByRole('button', { name: '1958, voltar à lista de anos' }));
    expect(marked(years())).toBe('1958');
    expect(year(1958)).toHaveFocus();
    // o topo diz a ação, não um mês que discordaria do ano marcado
    expect(backToDays()).toHaveTextContent(/^Voltar aos dias$/);
    expect(screen.queryByText('outubro 2026', { selector: '[data-calendar-list] *' })).not.toBeInTheDocument();
    await user.click(backToDays());
    expect(screen.queryByRole('grid', { name: 'Anos' })).not.toBeInTheDocument();
    expect(day(/5 de outubro de 2026/)).toHaveFocus();
  });

  /** Do campo à lista de anos sem o mouse: seta para baixo, Shift+Tab até o título e Enter. */
  const openYearsByKeyboard = async (user: User) => {
    field().focus();
    await user.keyboard('{ArrowDown}');
    await user.tab({ shift: true });
    expect(title()).toHaveFocus();
    await user.keyboard('{Enter}');
  };

  it('só com o teclado, na grade de anos: setas e Home/End', async () => {
    const user = userEvent.setup();
    render(<Controlled initial="2026-10-05" />);
    await openYearsByKeyboard(user);
    expect(year(2026)).toHaveFocus();
    // 1900 abre a grade: cada linha tem quatro anos, e 2024 começa a linha de 2026
    await user.keyboard('{ArrowRight}');
    expect(year(2027)).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(year(2023)).toHaveFocus();
    await user.keyboard('{ArrowDown}{ArrowLeft}');
    expect(year(2026)).toHaveFocus();
    await user.keyboard('{Home}');
    expect(year(2024)).toHaveFocus();
    await user.keyboard('{End}');
    expect(year(2027)).toHaveFocus();
  });

  it('só com o teclado, na grade de anos: PageUp/PageDown e o fim da grade', async () => {
    const user = userEvent.setup();
    render(<Controlled initial="2026-10-05" />);
    await openYearsByKeyboard(user);
    await user.keyboard('{PageUp}');
    expect(year(2006)).toHaveFocus();
    await user.keyboard('{PageDown}');
    expect(year(2026)).toHaveFocus();
    await user.keyboard('{PageDown}');
    expect(year(2036)).toHaveFocus();
    // fim da grade: a seta não sai dela
    await user.keyboard('{ArrowRight}{ArrowDown}');
    expect(year(2036)).toHaveFocus();
    expect(tabbable(years())).toEqual([year(2036)]);
  });

  it('só com o teclado: título, ano, mês e dia', async () => {
    const user = userEvent.setup();
    render(<Controlled initial="2026-10-05" />);
    await openYearsByKeyboard(user);
    // Espaço escolhe o ano; Enter, o mês e o dia
    await user.keyboard('{PageUp}{ArrowDown}{ArrowDown}{ArrowRight}{ArrowRight}');
    expect(year(2016)).toHaveFocus();
    await user.keyboard(' ');
    expect(month('outubro')).toHaveFocus();
    expect(months(2016)).toBeInTheDocument();
    // três meses por linha
    await user.keyboard('{ArrowUp}{ArrowUp}');
    expect(month('abril')).toHaveFocus();
    await user.keyboard('{End}');
    expect(month('junho')).toHaveFocus();
    await user.keyboard('{Home}{ArrowLeft}');
    expect(month('março')).toHaveFocus();
    expect(tabbable(months(2016))).toEqual([month('março')]);
    await user.keyboard('{Enter}');
    expect(day(/1 de março de 2016/)).toHaveFocus();
    await user.keyboard('{ArrowRight}{Enter}');
    expect(value()).toBe('"2016-03-02"');
    expect(field()).toHaveFocus();
  });

  it('nos meses, a seta não entra no que está fora dos limites', async () => {
    const user = userEvent.setup();
    render(<Controlled initial="2026-05-05" min="2026-03-10" max="2026-08-20" />);
    await openYears(user);
    await user.keyboard('{Enter}');
    expect(month('maio')).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(month('maio')).toHaveFocus();
    await user.keyboard('{Home}');
    expect(month('abril')).toHaveFocus();
    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(month('março')).toHaveFocus();
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(month('junho')).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(month('junho')).toHaveFocus();
  });

  it.each(['anos', 'meses'])(
    'Esc na lista de %s fecha e devolve o foco ao campo; reabrir começa nos dias',
    async (screenName) => {
      const user = userEvent.setup();
      render(<Controlled initial="2026-10-05" />);
      await openYears(user);
      if (screenName === 'meses') await user.click(year(1958));
      await user.keyboard('{Escape}');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(field()).toHaveFocus();
      await user.click(screen.getByRole('button', { name: 'Abrir calendário' }));
      expect(screen.getByRole('grid', { name: /outubro 2026/ })).toBeInTheDocument();
      expect(screen.queryByRole('grid', { name: /Anos|Meses/ })).not.toBeInTheDocument();
      expect(calendar()).not.toHaveClass('invisible');
    },
  );

  it('dentro de um diálogo, Esc na lista fecha só o calendário', async () => {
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
    await openYears(user);
    expect(year(2026)).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Escolher data' })).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Lançar cotação' })).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(field()).toHaveFocus();
  });

  it('digitar no campo com a lista aberta volta aos dias do mês digitado', async () => {
    const user = userEvent.setup();
    render(<Controlled initial="2026-10-05" />);
    await openYears(user);
    await user.tripleClick(field());
    expect(years()).toBeInTheDocument();
    // um dia ainda incompleto já devolve os dias; a data completa fecha o calendário
    await user.keyboard('15');
    expect(screen.queryByRole('grid', { name: 'Anos' })).not.toBeInTheDocument();
    expect(screen.getByRole('grid', { name: /outubro 2026/ })).toBeInTheDocument();
    await user.keyboard('031958');
    await user.click(field());
    expect(screen.getByRole('grid', { name: /março 1958/ })).toBeInTheDocument();
    expect(value()).toBe('"1958-03-15"');
    expect(field()).toHaveFocus();
  });

  it('a seta para baixo no campo leva o foco ao item marcado da lista aberta', async () => {
    const user = userEvent.setup();
    render(<Controlled initial="2026-10-05" />);
    await openYears(user);
    await user.click(field());
    await user.keyboard('{ArrowDown}');
    expect(year(2026)).toHaveFocus();
  });

  it('trocar de tela não conta como sair do campo', async () => {
    const user = userEvent.setup();
    const onBlur = vi.fn();
    render(<Controlled onBlur={onBlur} />);
    await user.type(field(), '0910');
    await user.click(title());
    await user.click(year(1958));
    await user.click(screen.getByRole('button', { name: '1958, voltar à lista de anos' }));
    await user.click(year(1958));
    await user.click(month('março'));
    expect(onBlur).not.toHaveBeenCalled();
    expect(field()).toHaveValue('09/10');
    expect(field()).not.toHaveAttribute('aria-invalid', 'true');
    await user.click(screen.getByRole('button', { name: 'fora' }));
    expect(onBlur).toHaveBeenCalledOnce();
  });

  it('o mês escolhido pela lista é descartado ao fechar sem escolher o dia', async () => {
    const user = userEvent.setup();
    render(<Controlled initial="2026-10-05" />);
    await openYears(user);
    await user.click(year(1958));
    await user.click(month('março'));
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Abrir calendário' }));
    expect(screen.getByRole('grid', { name: /outubro 2026/ })).toBeInTheDocument();
  });
});

describe('DatePicker: ano e mês em qualquer fuso', () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ['America/Sao_Paulo', 180],
    ['Pacific/Pago_Pago', 660],
    ['Pacific/Kiritimati', -840],
  ])('%s: o dia escolhido pelas listas é o entregue', async (zone, minutes) => {
    vi.stubEnv('TZ', zone);
    expect(new Date('2027-01-01T12:00:00').getTimezoneOffset()).toBe(minutes);
    const user = userEvent.setup();
    render(<Controlled initial="2027-01-01" today="2027-01-01" min="1958-01-01" max="2027-01-01" />);
    await openYears(user);
    await user.click(year(1958));
    await user.click(month('janeiro'));
    await user.click(day(/1 de janeiro de 1958/));
    expect(value()).toBe('"1958-01-01"');
    expect(field()).toHaveValue('01/01/1958');
  });
});

describe('DatePicker: classes das listas', () => {
  let build: (candidates: string[]) => string;
  beforeAll(async () => {
    build = await compileStyles();
  });

  it('toda classe das listas de anos e de meses gera CSS', async () => {
    const user = userEvent.setup();
    render(<Controlled initial="2026-10-05" max="2027-08-20" />);
    await openYears(user);
    expect(classesWithoutCss(build)).toEqual([]);
    await user.click(year(2027));
    expect(classesWithoutCss(build)).toEqual([]);
  });
});
