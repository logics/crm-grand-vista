import { type Matcher, dateMatchModifiers } from 'react-day-picker';
import { type ComponentProps, type Ref, useImperativeHandle, useRef, useState } from 'react';
import { useCalendarPopover } from '../lib/calendar-popover.js';
import { cn } from '../lib/cn.js';
import { formatDisplayDate, maskDateInput, parseDisplayDate, parseIsoDate, toIsoDate } from '../lib/date-range.js';
import { useFieldControl } from '../lib/field-control.js';
import { type FieldSize, fieldFrameSurface, fieldSize, frameInput } from '../lib/styles.js';
import { Calendar } from '../primitives/calendar.js';
import { Popover, PopoverAnchor, PopoverContent } from '../primitives/popover.js';
import { IconButton } from './icon-button.js';

// Campo de uma data só (Calendar + Popover), a mesma base do `DateRangePicker`:
// digita-se com a máscara dd/mm/aaaa ou escolhe-se no calendário.
//
// O valor é o dia civil em `aaaa-mm-dd`, sem hora nem fuso, ou `null` no vazio:
// o dia escolhido é o dia entregue, em qualquer fuso do aparelho. O campo não
// decide o que é "hoje": começa vazio, e quem usa informa o valor inicial.
//
// O valor só muda com uma data completa, real e dentro de `min`/`max`, ou
// quando o campo é esvaziado; digitação que não chega a isso não o altera, e o
// texto volta ao valor quando o foco sai. Valor de fora que não serve aparece
// marcado como inválido.

export type DateInputProps = Pick<
  ComponentProps<'input'>,
  'id' | 'name' | 'aria-label' | 'aria-labelledby' | 'aria-describedby' | 'aria-invalid' | 'aria-required'
> & {
  /** O `<input>`, para o formulário levar o foco ao campo com erro. */
  ref?: Ref<HTMLInputElement>;
  /** Dia em `aaaa-mm-dd`; `null` (ou `""`) é vazio. Com ele, o campo é controlado. */
  value?: string | null;
  defaultValue?: string | null;
  /** Recebe o dia em `aaaa-mm-dd`, ou `null` quando o campo fica vazio. */
  onChange?: (date: string | null) => void;
  /** Foco saiu do campo e do calendário (o "tocado" do React Hook Form). */
  onBlur?: () => void;
  /** Primeiro e último dia que se pode escolher, em `aaaa-mm-dd`, inclusive. */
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

export function DateInput({
  ref,
  value: valueProp,
  defaultValue = null,
  onChange,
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
  const value = valueProp === undefined ? inner : emptyToNull(valueProp);
  const [text, setText] = useState(() => textOf(value));
  /** Mês mostrado, quando o usuário o navegou ou o valor o moveu. */
  const [shownMonth, setMonth] = useState<Date>();
  const [synced, setSynced] = useState(value);

  const inputRef = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => inputRef.current!, []);
  const focusInput = () => inputRef.current?.focus();
  const { open, setOpen, close, fieldRef, onKeyDown, onFieldBlur, contentProps } = useCalendarPopover({
    defaultOpen,
    onBlur,
    discard: () => {
      setText(textOf(value));
      setMonth(undefined);
    },
    focusField: focusInput,
  });

  // o valor mudou (calendário, digitação ou o formulário o trocou): o texto e o mês o seguem
  if (synced !== value) {
    setSynced(value);
    setText(textOf(value));
    setMonth(undefined);
  }

  const today = parseIsoDate(todayProp);
  const selected = parseIsoDate(value ?? undefined);
  const first = parseIsoDate(min);
  const last = parseIsoDate(max);
  const outOfBounds: Matcher[] = [...(first ? [{ before: first }] : []), ...(last ? [{ after: last }] : [])];

  const allowed = (iso: string) => {
    const date = parseIsoDate(iso);
    return Boolean(date) && !dateMatchModifiers(date!, outOfBounds);
  };

  const commit = (date: string | null) => {
    if (date !== value) {
      setInner(date);
      onChange?.(date);
    }
    setText(textOf(date));
  };

  const type = (raw: string) => {
    const next = maskDateInput(raw, text);
    setText(next);
    setOpen(true);
    if (!next) return commit(null);
    const date = parseDisplayDate(next);
    if (date && allowed(date)) commit(date);
  };

  const typed = parseDisplayDate(text);
  const unusable = text.length === 10 && (!typed || !allowed(typed));

  return (
    <Popover open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
      <PopoverAnchor asChild>
        <div
          ref={fieldRef}
          data-slot="date-input"
          onClick={() => !disabled && setOpen(true)}
          onBlur={onFieldBlur}
          className={cn(fieldFrameSurface, fieldSize[size], 'flex items-center gap-4 rounded-input pl-5 pr-2', className)}
        >
          <input
            {...control}
            ref={inputRef}
            data-slot="date-input-control"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            placeholder={placeholder}
            aria-invalid={unusable || control['aria-invalid']}
            disabled={disabled}
            value={text}
            onChange={(event) => type(event.target.value)}
            onKeyDown={onKeyDown}
            className={frameInput}
          />
          {text !== '' && !disabled && (
            <IconButton
              icon="x"
              label="Limpar data"
              size="sm"
              onClick={(event) => {
                event.stopPropagation();
                commit(null);
                focusInput();
              }}
            />
          )}
          <IconButton
            icon="calendar"
            label="Abrir calendário"
            size="sm"
            disabled={disabled}
            aria-haspopup="dialog"
            aria-expanded={open}
            onClick={(event) => {
              event.stopPropagation();
              if (open) close();
              else setOpen(true);
            }}
          />
        </div>
      </PopoverAnchor>
      <PopoverContent {...contentProps} align="start" aria-label="Escolher data" className="w-auto p-0">
        <Calendar
          mode="single"
          selected={selected}
          // sem `onSelect` o react-day-picker trata `selected` só como valor inicial; a regra de escolha é `onDayClick`
          onSelect={() => {}}
          onDayClick={(day, modifiers) => {
            if (modifiers.disabled) return;
            commit(toIsoDate(day));
            setOpen(false);
          }}
          month={shownMonth ?? selected ?? today}
          onMonthChange={setMonth}
          disabled={outOfBounds}
          today={today}
        />
      </PopoverContent>
    </Popover>
  );
}
