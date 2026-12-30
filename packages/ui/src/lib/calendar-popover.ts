import { type FocusEvent, type KeyboardEvent, type MouseEvent, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

// O que o `DatePicker` e o `DateRangePicker` têm em comum: um campo que se
// digita, com o calendário num `Popover` ancorado nele. Digitar, clicar no
// campo ou a seta para baixo abrem; o foco fica no campo, e só a seta para
// baixo o leva ao calendário; Esc fecha e devolve o foco ao campo. O botão do
// calendário, acionado pelo teclado, abre já no dia. Desabilitado, não há
// calendário aberto.

export type CalendarPopoverOptions = {
  defaultOpen: boolean;
  disabled?: boolean;
  /** Foco saiu do campo e do calendário (o "tocado" do React Hook Form). */
  onBlur?: () => void;
  /** Descarta o que ficou sem confirmar: o texto volta a mostrar o valor. */
  discard: () => void;
  /** Leva o foco de volta ao campo, quando o calendário fecha. */
  focusField: () => void;
};

export function useCalendarPopover({ defaultOpen, disabled, onBlur, discard, focusField }: CalendarPopoverOptions) {
  const [wantsOpen, setOpen] = useState(defaultOpen);
  const open = wantsOpen && !disabled;
  const fieldRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const focusCalendarOnOpen = useRef(false);
  const interactedOutside = useRef(false);

  const close = () => {
    setOpen(false);
    discard();
  };
  // desabilitar fecha de vez: reabilitar não traz o calendário de volta
  if (disabled && wantsOpen) close();
  // fechado, nenhum pedido de foco no calendário fica para a próxima abertura
  useEffect(() => {
    if (!open) focusCalendarOnOpen.current = false;
  }, [open]);

  const focusCalendar = () => {
    const panel = contentRef.current;
    // com a lista de anos ou de meses aberta (`DatePicker`), os dias ficam invisíveis embaixo dela
    const target =
      panel?.querySelector<HTMLButtonElement>('[data-calendar-list] [role="grid"] button[tabindex="0"]') ??
      panel?.querySelector<HTMLButtonElement>('table button[tabindex="0"]');
    target?.focus();
  };

  const openOnCalendar = () => {
    // ainda montado (na animação de saída), o `onOpenAutoFocus` não vem: o dia é focado já
    const mounted = contentRef.current !== null;
    if (!mounted) focusCalendarOnOpen.current = true;
    // `flushSync`: o que a abertura troca no painel (a lista volta aos dias) sai antes de o foco entrar
    flushSync(() => setOpen(true));
    if (mounted) focusCalendar();
  };

  /** Clique no botão do calendário: fecha o aberto; `detail` 0 é o Enter ou o Espaço. */
  const toggle = (event: { detail: number }) => {
    if (open) close();
    else if (event.detail === 0) openOnCalendar();
    else setOpen(true);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'ArrowDown') return;
    event.preventDefault();
    if (open) focusCalendar();
    else openOnCalendar();
  };

  // a moldura não é focável, e no Safari o `<button>` também não recebe foco no clique: sem isto, apertar
  // o botão do mouse na área vazia ou num botão dela tiraria o foco do campo, como se saísse dele
  const onFrameMouseDown = (event: MouseEvent) => {
    const target = event.target as Element;
    if (disabled || target.closest('input')) return;
    const active = document.activeElement;
    if (target.closest('button')) {
      // quem vem de fora segue o navegador: focar o campo aqui abriria o teclado do celular sobre o calendário
      if (fieldRef.current?.contains(active) || contentRef.current?.contains(active)) event.preventDefault();
      return;
    }
    event.preventDefault();
    if (!(active instanceof HTMLInputElement && fieldRef.current?.contains(active))) focusField();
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
    toggle,
    fieldRef,
    onKeyDown,
    onFieldBlur,
    onFrameMouseDown,
    /** Para o `PopoverContent` do calendário. */
    contentProps: {
      ref: contentRef,
      // dentro de um diálogo, a trava de rolagem (no `document`) barraria a rolagem do calendário, que é portal
      onWheel: (event: { stopPropagation: () => void }) => event.stopPropagation(),
      onTouchMove: (event: { stopPropagation: () => void }) => event.stopPropagation(),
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
        // só devolve o foco que se perdeu com o calendário: quem o levou a outro lugar (o formulário
        // apontando um erro no envio) fica com ele
        const active = document.activeElement;
        if (interactedOutside.current) interactedOutside.current = false;
        else if (active === document.body || contentRef.current?.contains(active)) focusField();
      },
    },
  };
}
