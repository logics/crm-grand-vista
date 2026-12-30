import { createContext, type HTMLAttributes, type KeyboardEvent, useContext, useLayoutEffect, useRef, useState } from 'react';
import { Icon } from '../components/icon.js';
import { cn } from './cn.js';
import { monthStart } from './date-range.js';
import { calendarCell, calendarCellMarked, calendarMonthCell, calendarTitle } from './styles.js';

// O atalho do `DatePicker` para uma data distante: o título do mês abre a lista
// de anos, o ano leva aos meses daquele ano e o mês volta aos dias. O
// react-day-picker só oferece dois `<select>` nativos (`captionLayout`), então o
// título é o `CaptionLabel` dele trocado, e as duas listas são daqui.
//
// Cada lista é uma grade com um item só na ordem do Tab: setas andam, Home/End
// vão às pontas da linha, PageUp/PageDown pulam na de anos, Enter e Espaço
// escolhem. Ao aparecer, rola até o item marcado e o foca.

/** A lista aberta: a de anos com `year` marcado, ou a dos meses de `year`. */
export type DateList = { screen: 'years' | 'months'; year: number };

const monthName = new Intl.DateTimeFormat('pt-BR', { month: 'long' });
const monthNames = Array.from({ length: 12 }, (_, month) => monthName.format(new Date(2000, month, 1)));

/** Abre a lista de anos a partir do título do mês, que o react-day-picker é quem desenha. */
export const OpenYearsContext = createContext<() => void>(() => {});

/** O `CaptionLabel` do calendário: o "outubro 2026", agora botão. A região viva do original fica. */
export function CalendarCaption({ children, ...props }: HTMLAttributes<HTMLSpanElement>) {
  const open = useContext(OpenYearsContext);
  return (
    <span {...props}>
      <button type="button" className={calendarTitle} aria-label={`${children}, escolher ano e mês`} onClick={open}>
        {children}
        <Icon name="chevron-down" size="sm" />
      </button>
    </span>
  );
}

type Cell = { text: string; name?: string; disabled?: boolean };

type CellGridProps = {
  label: string;
  cells: Cell[];
  columns: number;
  /** Posição do item marcado; fora da grade ou desabilitado, vale o habilitado mais próximo. */
  marked: number;
  /** Falso quando o item não é o que o campo mostra: recebe o foco, sem preenchimento nem `aria-selected`. */
  selected?: boolean;
  /** Quanto PageUp e PageDown pulam; sem isso, não agem. */
  page?: number;
  onPick: (position: number) => void;
  className?: string;
  cellClassName?: string;
};

function CellGrid({ label, cells, columns, marked, selected = true, page, onPick, className, cellClassName }: CellGridProps) {
  // os habilitados são um trecho contínuo, entre `min` e `max`
  const lowest = cells.findIndex((cell) => !cell.disabled);
  const highest = cells.findLastIndex((cell) => !cell.disabled);
  const within = (position: number) => Math.min(Math.max(position, lowest), highest);
  const chosen = within(marked);
  const [active, setActive] = useState(chosen);
  const current = within(active);
  const gridRef = useRef<HTMLDivElement>(null);
  const buttons = () => gridRef.current!.querySelectorAll('button');

  // aparece já na altura do item marcado, sem rolar a janela junto
  useLayoutEffect(() => {
    const grid = gridRef.current!;
    const button = grid.querySelector<HTMLButtonElement>('button[tabindex="0"]');
    if (!button) return;
    grid.scrollTop = button.offsetTop - (grid.clientHeight - button.offsetHeight) / 2;
    button.focus({ preventScroll: true });
  }, []);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const rowStart = current - (current % columns);
    // a seta que sairia da grade, ou dos limites, não anda
    const step = (next: number) => (next < lowest || next > highest ? current : next);
    const next = {
      ArrowLeft: () => step(current - 1),
      ArrowRight: () => step(current + 1),
      ArrowUp: () => step(current - columns),
      ArrowDown: () => step(current + columns),
      Home: () => within(rowStart),
      End: () => within(rowStart + columns - 1),
      PageUp: page ? () => within(current - page) : undefined,
      PageDown: page ? () => within(current + page) : undefined,
    }[event.key];
    if (!next) return;
    event.preventDefault();
    buttons()[next()]?.focus();
  };

  const rows = Array.from({ length: Math.ceil(cells.length / columns) }, (_, row) => row * columns);

  return (
    <div
      ref={gridRef}
      role="grid"
      aria-label={label}
      onKeyDown={onKeyDown}
      // `relative` faz o `offsetTop` do botão contar a partir daqui; o respiro é do anel de foco
      className={cn('relative flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2', className)}
    >
      {rows.map((start) => (
        <div key={start} role="row" className={cn('grid gap-2', columns === 3 ? 'grid-cols-3' : 'grid-cols-4')}>
          {cells.slice(start, start + columns).map((cell, column) => {
            const position = start + column;
            const filled = selected && position === chosen;
            return (
              <div key={cell.text} role="gridcell" aria-selected={filled}>
                <button
                  type="button"
                  aria-label={cell.name}
                  disabled={cell.disabled}
                  tabIndex={position === current ? 0 : -1}
                  onFocus={() => setActive(position)}
                  onClick={() => onPick(position)}
                  className={cn(calendarCell, cellClassName, filled && calendarCellMarked)}
                >
                  {cell.text}
                </button>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

export type YearMonthListProps = {
  list: DateList;
  /** Mês que os dias mostram. */
  shown: Date;
  lastYear: number;
  /** Primeiro e último dia que se pode escolher: os meses fora deles ficam desabilitados. */
  first: Date;
  last?: Date;
  onList: (list: DateList) => void;
  /** Mês escolhido (0 a 11) no ano da lista. */
  onMonth: (month: number) => void;
  /** Volta aos dias sem trocar de mês. */
  onDays: () => void;
  className?: string;
};

const monthNumber = (date: Date) => date.getFullYear() * 12 + date.getMonth();

export function YearMonthList({ list, shown, lastYear, first, last, onList, onMonth, onDays, className }: YearMonthListProps) {
  const { screen, year } = list;
  const firstYear = first.getFullYear();
  return (
    <div data-calendar-list className={cn('flex flex-col gap-5 p-6', className)}>
      <div className="flex h-control-height-sm shrink-0 items-center justify-center">
        {screen === 'years' ? (
          // diz a ação: um mês aqui discordaria do ano marcado na grade
          <button type="button" className={cn(calendarTitle, 'normal-case')} onClick={onDays}>
            Voltar aos dias
            <Icon name="chevron-up" size="sm" />
          </button>
        ) : (
          <button
            type="button"
            className={calendarTitle}
            aria-label={`${year}, voltar à lista de anos`}
            onClick={() => onList({ screen: 'years', year })}
          >
            <Icon name="chevron-left" size="sm" />
            {year}
          </button>
        )}
      </div>
      {screen === 'years' ? (
        <CellGrid
          key="years"
          label="Anos"
          columns={4}
          page={20}
          cells={Array.from({ length: Math.max(1, lastYear - firstYear + 1) }, (_, i) => ({ text: String(firstYear + i) }))}
          marked={year - firstYear}
          onPick={(position) => onList({ screen: 'months', year: firstYear + position })}
        />
      ) : (
        <CellGrid
          key="months"
          label={`Meses de ${year}`}
          columns={3}
          // quatro linhas repartem a altura que os dias ocupavam
          className="justify-around"
          cells={monthNames.map((name, month) => {
            const number = monthNumber(monthStart(year, month));
            return {
              text: name.slice(0, 3),
              name: `${name} de ${year}`,
              disabled: number < monthNumber(first) || (last !== undefined && number > monthNumber(last)),
            };
          })}
          marked={shown.getMonth()}
          selected={year === shown.getFullYear()}
          cellClassName={calendarMonthCell}
          onPick={onMonth}
        />
      )}
    </div>
  );
}
