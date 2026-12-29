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
import { useCalendarPopover } from '../lib/calendar-popover.js';
import { cn } from '../lib/cn.js';
import {
  currentDay,
  formatDisplayDate,
  isSelectableDay,
  maskDateInput,
  parseDisplayDate,
  parseIsoDate,
  pastedDateText,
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
import { Calendar } from '../primitives/calendar.js';
import { Popover, PopoverAnchor, PopoverContent } from '../primitives/popover.js';
import { IconButton } from './icon-button.js';

// Campo de uma data só (Calendar + Popover), a mesma base do `DateRangePicker`:
// digita-se com a máscara dd/mm/aaaa, cola-se (também em aaaa-mm-dd ou
// d/m/aaaa) ou escolhe-se no calendário.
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
// apontado, mas não é apagado; mudar `min` ou `max` só refaz a marca e o motivo.
//
// O texto recusado não está no valor: o `reset` de um formulário em que o valor
// já era `null` não o alcança. Para limpar o campo, troque a `key` dele.

/** Por que o texto do campo não virou um dia. */
export type DateInputProblem = 'incomplete' | 'nonexistent' | 'out-of-range';

export type DateInputProps = Pick<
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
  onInvalid?: (problem: DateInputProblem | null) => void;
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

function problemOf(text: string, outOfBounds: Matcher[]): DateInputProblem | null {
  if (!text) return null;
  if (!/^\d{2}\/\d{2}\/\d{4}$/.test(text)) return 'incomplete';
  const date = parseDisplayDate(text);
  if (!date) return 'nonexistent';
  return isSelectableDay(date, outOfBounds) ? null : 'out-of-range';
}

/** O dia do texto, se ele serve; `null` enquanto não serve. */
const usableDate = (text: string, outOfBounds: Matcher[]) =>
  problemOf(text, outOfBounds) ? null : (parseDisplayDate(text) ?? null);

/** Onde o cursor fica quando a máscara reescreve o que se editou no meio do texto. */
function caretAfterMask(raw: string, caret: number, previous: string, next: string, forward: boolean): number {
  // recusado: o cursor volta para antes do que se tentou pôr; a barra apagada com Delete, ele atravessa
  if (next === previous) return forward ? caret + 1 : caret - Math.max(0, raw.length - previous.length);
  const digits = raw.slice(0, caret).replace(/\D/g, '').length;
  let position = 0;
  for (let seen = 0; seen < digits && position < next.length; position++) {
    if (/\d/.test(next[position]!)) seen++;
  }
  return position;
}

export function DateInput({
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
}: DateInputProps) {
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

  const today = useMemo(() => parseIsoDate(todayProp) ?? currentDay(), [todayProp]);
  const selected = parseIsoDate(value ?? undefined);
  const first = parseIsoDate(min) ?? firstDay;
  const last = parseIsoDate(max);
  const outOfBounds: Matcher[] = [{ before: first }, ...(last ? [{ after: last }] : [])];
  // vazio, abre no mês de hoje, trazido para dentro dos limites: um mês sem dia escolhível não serve
  const emptyMonth = today < first ? first : last && today > last ? last : today;

  const problem = problemOf(text, outOfBounds);
  const reported = problem === 'incomplete' && !settled ? null : problem;
  const lastReported = useRef<DateInputProblem | null>(null);
  const report = (next: DateInputProblem | null) => {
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

  const inputRef = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => inputRef.current!, []);
  const focusInput = () => inputRef.current?.focus();
  // o texto recusado fica; o que serve e o formulário não aceitou volta ao valor
  const discard = () => {
    setMonth(undefined);
    if (problem) return;
    setText(textOf(value));
    setDelivered(value);
  };
  const { open, setOpen, close, toggle, fieldRef, onKeyDown, onFieldBlur, contentProps } = useCalendarPopover({
    defaultOpen,
    disabled,
    onBlur: () => {
      setSettled(true);
      // no próprio evento: o clique em salvar vem logo atrás, antes de um efeito chegar ao formulário
      report(problem);
      onBlur?.();
    },
    discard,
    focusField: focusInput,
  });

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
    setSettled(true);
    deliver(date);
  };

  const type = (next: string) => {
    const date = usableDate(next, outOfBounds);
    setText(next);
    setOpen(true);
    setSettled(false);
    // sem um dia que sirva, o calendário fica no mês em que estava
    setMonth(date ? undefined : (shownMonth ?? selected));
    deliver(date);
  };

  const onTyped = (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    const raw = input.value;
    const caret = input.selectionStart ?? raw.length;
    const next = maskDateInput(raw, text);
    if (next !== raw && caret < raw.length) {
      // reescrever o campo jogaria o cursor para o fim; aqui ele é reposto antes da renderização
      const forward = (event.nativeEvent as InputEvent).inputType === 'deleteContentForward';
      const position = caretAfterMask(raw, caret, text, next, forward);
      input.value = next;
      input.setSelectionRange(position, position);
    }
    if (next !== text) type(next);
  };

  const onPaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const pasted = pastedDateText(event.clipboardData.getData('text'));
    if (pasted === undefined) return;
    event.preventDefault();
    type(pasted);
  };

  const onInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return onKeyDown(event);
    // o texto recusado não vai no envio: o formulário nem chega a ser enviado
    if (problem) event.preventDefault();
    setSettled(true);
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
          data-slot="date-input"
          onClick={() => !disabled && setOpen(true)}
          onBlur={onFieldBlur}
          className={cn(fieldFrameSurface, fieldSize[size], frameWithActions, className)}
        >
          <input
            {...control}
            ref={inputRef}
            data-slot="date-input-control"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            placeholder={placeholder}
            aria-invalid={reported !== null || control['aria-invalid']}
            disabled={disabled}
            value={text}
            onChange={onTyped}
            onPaste={onPaste}
            onKeyDown={onInputKeyDown}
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
          month={shownMonth ?? selected ?? emptyMonth}
          onMonthChange={setMonth}
          startMonth={first}
          endMonth={last}
          disabled={outOfBounds}
          today={today}
        />
      </PopoverContent>
    </Popover>
  );
}
