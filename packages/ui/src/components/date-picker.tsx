import type { Matcher } from 'react-day-picker';
import {
  type ChangeEvent,
  type ClipboardEvent,
  type ComponentProps,
  type KeyboardEvent,
  type Ref,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';
import { useCalendarPopover } from '../lib/calendar-popover.js';
import { cn } from '../lib/cn.js';
import {
  currentDay,
  formatDisplayDate,
  fullDateText,
  isSelectableDay,
  monthStart,
  parseDisplayDate,
  parseIsoDate,
  toIsoDate,
} from '../lib/date-range.js';
import { useFieldControl } from '../lib/field-control.js';
import {
  calendarPanel,
  type FieldSize,
  fieldFrameSurface,
  fieldSize,
  frameAction,
  frameInput,
  frameWithActions,
} from '../lib/styles.js';
import { CalendarCaption, type DateList, OpenYearsContext, YearMonthList } from '../lib/year-month-list.js';
import { Calendar } from '../primitives/calendar.js';
import { Popover, PopoverAnchor, PopoverContent } from '../primitives/popover.js';
import { IconButton } from './icon-button.js';

// Campo de uma data só (Calendar + Popover), sobre a base do `DateRangePicker`:
// digita-se, cola-se (em aaaa-mm-dd, d/m/aaaa ou ddmmaaaa) ou escolhe-se no
// calendário. Digitar abre o calendário; a data completa, válida ou não, o fecha,
// e só clicar no campo ou no botão (ou a seta para baixo) o traz de volta.
// Entrar no campo preenchido seleciona o texto.
//
// A digitação é simples, sem máscara que redistribua dígitos: só dígitos e
// barras, até 10 caracteres. A barra entra sozinha quando se digita um dígito no
// fim de `dd` ou de `dd/mm`; qualquer outra edição fica como o navegador fez.
// `d/m/aaaa` vale, e ao confirmar (Enter ou sair do campo) é reescrito com zeros.
// Oito dígitos com barra faltando ou fora do lugar também valem, lidos como
// `ddmmaaaa`: o teclado numérico do celular não tem barra.
//
// O valor é o dia civil em `aaaa-mm-dd`, sem hora nem fuso, ou `null`: o dia
// escolhido é o dia entregue, em qualquer fuso do aparelho. O campo não decide o
// que é "hoje": começa vazio, e quem usa informa o valor inicial.
//
// O campo nunca entrega um dia diferente do que está à vista: enquanto o texto
// não é uma data real dentro dos limites, o valor é `null`. O texto recusado
// fica no campo, marcado, também depois de sair dele, e `onInvalid` diz o motivo
// para o formulário mostrar a mensagem no `Field` e barrar o envio. Sem `min`,
// o primeiro dia é 01/01/1900. Valor de fora que não serve aparece marcado e é
// apontado, mas não é apagado; mudar `min` ou `max` só refaz a marca e o motivo,
// e o texto recusado que passa a servir fica marcado até ser confirmado ou
// editado. Desabilitado não informa motivo nem guarda texto recusado.
//
// Para uma data distante, o título do mês abre no mesmo painel a lista de anos,
// o ano leva aos meses e o mês volta aos dias (`year-month-list.tsx`). Só o dia
// muda o valor.
//
// O texto recusado não está no valor: o `reset` de um formulário em que o valor
// já era `null` não o alcança. Para limpar o campo, troque a `key` dele.

/** Por que o texto do campo não virou um dia. */
export type DatePickerProblem = 'incomplete' | 'nonexistent' | 'out-of-range';

export type DatePickerProps = Pick<
  ComponentProps<'input'>,
  'id' | 'name' | 'aria-label' | 'aria-labelledby' | 'aria-describedby' | 'aria-invalid' | 'aria-required'
> & {
  /** O `<input>`, para o formulário levar o foco ao campo com erro. */
  ref?: Ref<HTMLInputElement>;
  /** Dia em `aaaa-mm-dd`; `null` (ou `""`) é vazio. Com ele, o campo é controlado. */
  value?: string | null;
  defaultValue?: string | null;
  /** Recebe o dia em `aaaa-mm-dd`, ou `null` quando o campo não tem um dia que sirva. */
  onChange?: (date: string | null) => void;
  /**
   * Recebe o motivo quando o texto do campo é recusado, e `null` quando deixa de
   * ser. A data incompleta só é apontada ao sair do campo ou no Enter.
   */
  onInvalid?: (problem: DatePickerProblem | null) => void;
  /** Foco saiu do campo e do calendário (o "tocado" do React Hook Form). */
  onBlur?: () => void;
  /** Primeiro e último dia que se pode escolher, em `aaaa-mm-dd`, inclusive. Sem `min`, 01/01/1900. */
  min?: string;
  max?: string;
  /**
   * O "hoje" do destaque do calendário e o mês aberto com o campo vazio, em
   * `aaaa-mm-dd`; não preenche o valor. Sem ele, o dia do aparelho.
   */
  today?: string;
  placeholder?: string;
  /** sm 32 · md 40 · lg 48 (lg nos formulários do mobile). */
  size?: FieldSize;
  disabled?: boolean;
  /** Abre já na montagem (vitrine do Storybook). */
  defaultOpen?: boolean;
  /** Vai para a moldura, que é quem ocupa o layout. */
  className?: string;
};

const emptyToNull = (value: string | null) => (value === '' ? null : value);
const textOf = (value: string | null) => formatDisplayDate(value ?? undefined);
const firstDay = new Date(1900, 0, 1);
const calendarComponents = { CaptionLabel: CalendarCaption };
// a semana sem dia nenhum (depois do mês de `max`, o react-day-picker não desenha) guarda a altura:
// sem isto o painel encolhe no mês do limite
const calendarClassNames = { week: 'mt-2 flex min-h-control-height-sm' };
// os dias do próprio mês: os vizinhos, que completam as semanas, ficam de fora
const monthDay = 'td:not([data-outside]) > button';

/** O dia que o texto diz, se ele serve; senão, o motivo. */
function readText(text: string, outOfBounds: Matcher[]): { date: string | null; problem: DatePickerProblem | null } {
  const refused = (problem: DatePickerProblem) => ({ date: null, problem });
  if (!text) return { date: null, problem: null };
  const full = fullDateText(text);
  if (!full) return refused('incomplete');
  const date = parseDisplayDate(full);
  if (!date) return refused('nonexistent');
  return isSelectableDay(date, outOfBounds) ? { date, problem: null } : refused('out-of-range');
}

export function DatePicker({
  ref,
  name,
  value: valueProp,
  defaultValue = null,
  onChange,
  onInvalid,
  onBlur,
  min,
  max,
  today: todayProp,
  placeholder = 'dd/mm/aaaa',
  size = 'md',
  disabled = false,
  defaultOpen = false,
  className,
  ...fieldProps
}: DatePickerProps) {
  const control = useFieldControl(fieldProps);
  const [inner, setInner] = useState(() => emptyToNull(defaultValue));
  // uma vez controlado, `undefined` é vazio (o `reset` do formulário), não a volta ao estado interno
  const [controlled, setControlled] = useState(valueProp !== undefined);
  if (!controlled && valueProp !== undefined) setControlled(true);
  const value = controlled || valueProp !== undefined ? emptyToNull(valueProp ?? null) : inner;
  const [text, setText] = useState(() => textOf(value));
  /** Mês mostrado, quando o usuário o navegou ou o texto está sendo editado. */
  const [shownMonth, setMonth] = useState<Date>();
  /** Falso enquanto se digita: a data incompleta ainda não é erro. */
  const [settled, setSettled] = useState(true);
  /** A lista de anos ou de meses, no lugar dos dias; `null` mostra os dias. */
  const [list, setList] = useState<DateList | null>(null);
  const [synced, setSynced] = useState(value);
  /** O último valor que o campo entregou ou recebeu de fora. */
  const [delivered, setDelivered] = useState(value);

  // o valor veio de fora (o formulário o trocou): o texto e o mês o seguem. O eco
  // do que o próprio campo entregou não mexe no texto, mesmo que chegue depois.
  if (synced !== value) {
    setSynced(value);
    if (value !== delivered) {
      setDelivered(value);
      setText(textOf(value));
      setMonth(undefined);
      setSettled(true);
    }
  }
  // desabilitado não guarda texto recusado nem por confirmar: ninguém o corrigiria
  if (disabled && text !== textOf(value)) {
    setDelivered(value);
    setText(textOf(value));
    setSettled(true);
  }

  const today = useMemo(() => parseIsoDate(todayProp) ?? currentDay(), [todayProp]);
  const selected = parseIsoDate(value ?? undefined);
  const first = parseIsoDate(min) ?? firstDay;
  const last = parseIsoDate(max);
  const outOfBounds: Matcher[] = [{ before: first }, ...(last ? [{ after: last }] : [])];

  const { date: shownDate, problem } = readText(text, outOfBounds);
  // texto que serve sem nada entregue: um `min`/`max` novo passou a aceitá-lo (só eles
  // desfazem uma recusa sem edição), e a marca fica até a pessoa confirmar ou editar
  const pending = shownDate !== null && delivered === null;
  const refusal = pending ? 'out-of-range' : problem === 'incomplete' && !settled ? null : problem;
  const reported = disabled ? null : refusal;
  const lastReported = useRef<DatePickerProblem | null>(null);
  const report = (next: DatePickerProblem | null) => {
    if (next === lastReported.current) return;
    lastReported.current = next;
    onInvalid?.(next);
  };
  const latestReport = useRef(report);
  useEffect(() => {
    latestReport.current = report;
    report(reported);
  });
  // o campo que sai da tela (também na troca de `key`) não deixa o formulário barrado pelo motivo dele
  useEffect(() => () => latestReport.current(null), []);

  // a data digitada ficou completa e o calendário saiu: continuar digitando não o traz de volta. Vale até
  // o calendário ser reaberto, o campo ser limpo (pelo botão ou apagando tudo) ou o foco sair
  const [dismissed, setDismissed] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => inputRef.current!, []);
  const focusInput = () => inputRef.current?.focus();
  // quem entra no campo encontra o texto selecionado, e digitar troca a data; com o campo já em foco, o
  // clique posiciona o cursor. No clique de entrada a seleção fica para o `click`, depois de o navegador
  // pôr o cursor; arrastar para selecionar um pedaço vale
  const pointerEntry = useRef(false);
  // a janela que sai deixa o campo como elemento ativo: a volta não é uma entrada
  const keptFocus = useRef(false);
  const selectText = (input: HTMLInputElement) => input.setSelectionRange(0, input.value.length);
  // o texto recusado ou por confirmar fica; o que serve e o formulário não aceitou volta ao valor
  const discard = () => {
    setMonth(undefined);
    if (problem || pending) return;
    setText(textOf(value));
    setDelivered(value);
  };
  const { open, setOpen, close, toggle, fieldRef, onKeyDown, onFieldBlur, onFrameMouseDown, contentProps } = useCalendarPopover({
    defaultOpen,
    disabled,
    onBlur: () => {
      setDismissed(false);
      confirmText();
      onBlur?.();
    },
    discard,
    focusField: focusInput,
  });

  // o calendário reabre sempre nos dias. A lista só sai na abertura: tirá-la no fechamento trocaria a
  // tela durante a animação de saída e levaria o foco dela para o `body`
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) {
      setList(null);
      setDismissed(false);
    }
  }
  const panelRef = useRef<HTMLDivElement>(null);
  // como o react-day-picker, o mês mostrado fica dentro de `min`/`max` (vazio ou com valor de fora, é o do
  // limite): as listas partem do mesmo mês que os dias
  const wanted = shownMonth ?? selected ?? today;
  const month = wanted < first ? first : last && wanted > last ? last : wanted;
  // sem `max`, dez anos além de hoje ou do ano mostrado (o ano vai até 9999, que é o que `aaaa` escreve)
  const lastYear = last
    ? last.getFullYear()
    : Math.min(9999, Math.max(today.getFullYear(), month.getFullYear(), first.getFullYear()) + 10);

  /** Volta aos dias, no mês pedido, com o foco no dia escolhido ou no primeiro que se pode escolher. */
  const showDays = (next?: Date) => {
    flushSync(() => {
      if (next) setMonth(next);
      setList(null);
    });
    const panel = panelRef.current;
    const day =
      panel?.querySelector<HTMLButtonElement>(`${monthDay}[data-selected-single]:not(:disabled)`) ??
      panel?.querySelector<HTMLButtonElement>(`${monthDay}:not(:disabled)`);
    day?.focus();
  };

  // comparado com o último entregue: o `value` de um formulário que demora pode estar atrasado
  const deliver = (date: string | null) => {
    if (date === delivered) return;
    setDelivered(date);
    setInner(date);
    onChange?.(date);
  };

  /** Escolha no calendário e botão de limpar: texto e valor de uma vez. */
  const commit = (date: string | null) => {
    setText(textOf(date));
    setMonth(undefined);
    setList(null);
    setSettled(true);
    setDismissed(false);
    deliver(date);
  };

  /** Enter ou saída do campo: o texto que serve é reescrito com zeros e, se esperava confirmação, entregue. */
  const confirmText = () => {
    setSettled(true);
    if (shownDate) {
      setText(textOf(shownDate));
      deliver(shownDate);
    }
    // no próprio evento: o clique em salvar vem logo atrás, antes de um efeito chegar ao formulário
    report(disabled ? null : problem);
  };

  const type = (next: string) => {
    const { date, problem: nextProblem } = readText(next, outOfBounds);
    setText(next);
    // completa, sirva ou não: o calendário sai, e a recusa fica à vista. O foco segue no campo
    if (next !== '' && nextProblem !== 'incomplete') {
      setOpen(false);
      setDismissed(true);
    } else if (next === '' || !dismissed) {
      // apagada a data inteira, começa outra: o calendário volta e a acompanha
      setDismissed(false);
      setOpen(true);
    }
    setList(null);
    setSettled(false);
    // sem um dia que sirva, o calendário fica no mês em que estava
    setMonth(date ? undefined : (shownMonth ?? selected));
    deliver(date);
  };

  const onTyped = (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    const caret = input.selectionStart ?? input.value.length;
    let next = input.value.replace(/[^\d/]/g, '');
    if (next !== input.value) {
      // o que não é dígito nem barra sai sem tirar o cursor do lugar
      const position = input.value.slice(0, caret).replace(/[^\d/]/g, '').length;
      input.value = next;
      input.setSelectionRange(position, position);
    } else if (/^\d{2}(\/\d{2})?$/.test(text) && next.slice(0, -1) === text && /\d$/.test(next) && caret === next.length) {
      // um dígito digitado no fim de `dd` ou `dd/mm`: a barra entra antes dele
      next = `${text}/${next.slice(-1)}`;
    }
    if (next !== text) type(next);
  };

  const onPaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const pasted = fullDateText(event.clipboardData.getData('text'));
    if (pasted === undefined) return;
    event.preventDefault();
    type(pasted);
  };

  const onInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return onKeyDown(event);
    // o formulário ficou com outro valor, recusando o que se digitou: o texto volta a mostrá-lo
    const turnedDown = !problem && !pending && shownDate !== value;
    // o texto que não é o valor não vai no envio: o formulário nem chega a ser enviado
    if (problem || pending || turnedDown) event.preventDefault();
    confirmText();
    if (turnedDown) discard();
    setOpen(false);
    setMonth(undefined);
  };

  // no lg (formulário no celular) o botão cresce inteiro: estender só a área de toque sobreporia os dois
  const buttonClass = cn(frameAction, size === 'lg' && 'size-control-height-lg');

  return (
    <Popover open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
      <PopoverAnchor asChild>
        <div
          ref={fieldRef}
          data-slot="date-picker"
          onClick={() => !disabled && setOpen(true)}
          onMouseDown={onFrameMouseDown}
          onBlur={onFieldBlur}
          className={cn(fieldFrameSurface, fieldSize[size], frameWithActions, className)}
        >
          <input
            {...control}
            ref={inputRef}
            data-slot="date-picker-control"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            maxLength={10}
            placeholder={placeholder}
            aria-invalid={reported !== null || control['aria-invalid']}
            disabled={disabled}
            value={text}
            onChange={onTyped}
            onPaste={onPaste}
            onKeyDown={onInputKeyDown}
            onMouseDown={(event) => {
              pointerEntry.current = document.activeElement !== event.currentTarget;
            }}
            onFocus={(event) => {
              if (!pointerEntry.current && !keptFocus.current) selectText(event.currentTarget);
            }}
            onClick={(event) => {
              const input = event.currentTarget;
              if (pointerEntry.current && input.selectionStart === input.selectionEnd) selectText(input);
              pointerEntry.current = false;
            }}
            onBlur={(event) => {
              keptFocus.current = document.activeElement === event.currentTarget;
              pointerEntry.current = false;
            }}
            className={frameInput}
          />
          {text !== '' && !disabled && (
            <IconButton
              icon="x"
              label="Limpar data"
              size="sm"
              className={buttonClass}
              onClick={(event) => {
                event.stopPropagation();
                commit(null);
                focusInput();
              }}
            />
          )}
          <IconButton
            icon="calendar"
            label={open ? 'Fechar calendário' : 'Abrir calendário'}
            size="sm"
            className={buttonClass}
            disabled={disabled}
            aria-haspopup="dialog"
            aria-expanded={open}
            onClick={(event) => {
              event.stopPropagation();
              toggle(event);
            }}
          />
          {name !== undefined && <input type="hidden" name={name} value={value ?? ''} disabled={disabled} />}
        </div>
      </PopoverAnchor>
      <PopoverContent {...contentProps} align="start" aria-label="Escolher data" className={cn(calendarPanel, 'w-auto p-0')}>
        {/* os dias seguem no lugar, invisíveis, sob a lista: é a medida deles que o painel mantém */}
        <div ref={panelRef} className="grid">
          <div className={cn('col-start-1 row-start-1', list && 'invisible')}>
            <OpenYearsContext value={() => setList({ screen: 'years', year: month.getFullYear() })}>
              <Calendar
                mode="single"
                selected={selected}
                // sem `onSelect` o react-day-picker trata `selected` só como valor inicial; a regra de escolha é `onDayClick`
                onSelect={() => {}}
                onDayClick={(day, modifiers) => {
                  if (modifiers.disabled || disabled) return;
                  commit(toIsoDate(day));
                  setOpen(false);
                }}
                month={month}
                onMonthChange={setMonth}
                startMonth={first}
                endMonth={last}
                disabled={outOfBounds}
                today={today}
                // seis semanas em todo mês: o painel não muda de altura ao trocar de mês ou de tela
                fixedWeeks
                components={calendarComponents}
                classNames={calendarClassNames}
              />
            </OpenYearsContext>
          </div>
          {list && (
            <YearMonthList
              // não conta na altura do painel e, em janela baixa, não passa do que está à vista
              className="sticky top-0 col-start-1 row-start-1 max-h-(--radix-popover-content-available-height) [contain:size]"
              list={list}
              shown={month}
              lastYear={lastYear}
              first={first}
              last={last}
              onList={setList}
              onMonth={(next) => showDays(monthStart(list.year, next))}
              onDays={() => showDays()}
            />
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
