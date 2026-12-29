import { type FocusEvent, type KeyboardEvent, useRef, useState } from 'react';

// O que o `DateInput` e o `DateRangePicker` têm em comum: um campo que se
// digita, com o calendário num `Popover` ancorado nele. Digitar, clicar no
// campo ou a seta para baixo abrem; o foco fica no campo, e só a seta para
// baixo o leva ao calendário; Esc fecha e devolve o foco ao campo.

export type CalendarPopoverOptions = {
  defaultOpen: boolean;
  /** Foco saiu do campo e do calendário (o "tocado" do React Hook Form). */
  onBlur?: () => void;
  /** Descarta o que ficou sem confirmar: o texto volta a mostrar o valor. */
  discard: () => void;
  /** Leva o foco de volta ao campo, quando o calendário fecha. */
  focusField: () => void;
};

export function useCalendarPopover({ defaultOpen, onBlur, discard, focusField }: CalendarPopoverOptions) {
  const [open, setOpen] = useState(defaultOpen);
  const fieldRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const focusCalendarOnOpen = useRef(false);
  const interactedOutside = useRef(false);

  const close = () => {
    setOpen(false);
    discard();
  };

  const focusCalendar = () => {
    contentRef.current?.querySelector<HTMLButtonElement>('table button[tabindex="0"]')?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'ArrowDown') return;
    event.preventDefault();
    if (open) return focusCalendar();
    focusCalendarOnOpen.current = true;
    setOpen(true);
  };

  const onFieldBlur = (event: FocusEvent) => {
    const next = event.relatedTarget as Node | null;
    if (next && (fieldRef.current?.contains(next) || contentRef.current?.contains(next))) return;
    onBlur?.();
    if (!open) discard();
  };

  return {
    open,
    setOpen,
    close,
    fieldRef,
    onKeyDown,
    onFieldBlur,
    /** Para o `PopoverContent` do calendário. */
    contentProps: {
      ref: contentRef,
      // o calendário é um portal: o foco que sai de dentro dele não passa pela moldura
      onBlur: onFieldBlur,
      onOpenAutoFocus: (event: Event) => {
        event.preventDefault();
        if (focusCalendarOnOpen.current) focusCalendar();
        focusCalendarOnOpen.current = false;
      },
      // clique no próprio campo não fecha o que ele abriu
      onInteractOutside: (event: { target: EventTarget | null; preventDefault: () => void }) => {
        if (fieldRef.current?.contains(event.target as Node)) return event.preventDefault();
        interactedOutside.current = true;
      },
      onCloseAutoFocus: (event: Event) => {
        event.preventDefault();
        if (interactedOutside.current) interactedOutside.current = false;
        else if (!fieldRef.current?.contains(document.activeElement)) focusField();
      },
    },
  };
}
